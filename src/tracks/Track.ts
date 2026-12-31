import { undefinedIfDamaged } from "../Pin2151ExplorerError.js";
import type { NoteEvent, RecordingEvent } from "../player/events.js";
import { commandTypes } from "../rom/RomContext.js";
import type { MusicEditor } from "../music/MusicEditor.js";
import type { Command, RomContext } from "../rom/RomContext.js";
import type { SoundKind } from "../sounds/RomSound.js";
import type { Sounds } from "../sounds/Sounds.js";
import { writeWav } from "../sounds/wav.js";
import { SAMPLE_RATE, toSeconds } from "../time.js";
import { UseFinder } from "./findUses.js";
import { followTrack } from "./followTrack.js";
import type { Playback, TimeRange } from "./followTrack.js";
import type { InstructionReader } from "./instructions.js";
import { renderChunks, renderTrack } from "./renderTrack.js";
import type { ReadRecording } from "./renderTrack.js";
import type { CatalogEntry, TrackKind } from "./TrackCatalog.js";
import { describeTrack } from "./trackText.js";

/** A note on the YM2151. Times are in seconds from the start of the track. */
export interface TrackNote {
  readonly time: number;
  /** Until it is let go, or the next note on the channel. It can be heard fading after that. */
  readonly duration: number;
  /** 0 to 7. */
  readonly channel: number;
  /** In semitones, where 60 is C4 (middle C) and 69 is A4, 440 Hz. Can have decimals. */
  readonly pitch: number;
  /** The number of the instrument in `rom.instruments`, if the track has chosen one. */
  readonly instrument: number | undefined;
  /** How loud it is when it starts, from 0 to 127. */
  readonly volume: number;
  /** True for a note that continues from the one before without a new attack. */
  readonly isTied: boolean;
}

/** A place where a track plays a sampled sound or speech. */
export interface TrackSound {
  /** In seconds from the start of the track. */
  readonly time: number;
  readonly kind: SoundKind;
  /** The index in `rom.sounds`. */
  readonly sound: number;
  readonly address: number;
  /** In seconds, until it ends or something stops it. */
  readonly duration: number;
  /** How loud it is when it starts, from 0 to 255. Speech is always 255. */
  readonly volume: number;
  /** The tick that it was meant for. See `track.tickDuration`. */
  readonly tick: number;
}

/** A number that the track writes to a register of the YM2151. */
export interface TrackWrite {
  /** In seconds from the start of the track. */
  readonly time: number;
  /** 0 to 255. */
  readonly register: number;
  /** 0 to 255. */
  readonly value: number;
  /** The tick that it was meant for. See `track.tickDuration`. */
  readonly tick: number;
}

/** The part of a track that repeats until something stops it. In seconds. */
export interface TrackLoop {
  readonly startTime: number;
  readonly endTime: number;
  /** The same in ticks. See `track.tickDuration`. */
  readonly startTick: number;
  readonly endTick: number;
}

/** The music that a track starts when it is done. */
export interface NextTrack {
  readonly number: number;
  /** In seconds from the start of the track. */
  readonly time: number;
}

export interface TrackAudioOptions {
  /** How many times to play the part that repeats. 1 if it isn't given. */
  readonly loops?: number;
}

export interface TrackWavOptions extends TrackAudioOptions {
  /** True to mark the last time through the loop, for programs that can repeat it. */
  readonly loopPoints?: boolean;
}

const MAX_LOOPS = 10;
const FULL_VOLUME = 0xff;

/** A piece of music, an effect or some speech, which the game asks for by its number. */
export class Track {
  /** The number that the game asks for it with. `formatTrackNumber()` gives it as text. */
  public readonly number: number;
  public readonly kind: TrackKind;
  /** True for music that waits for a good place in the music that is played before it starts. */
  public readonly isDeferred: boolean;
  private knownPlayback: Playback | undefined;
  /** The revision of the ROM that the playback was made for. */
  private revision = -1;

  /** @internal */
  constructor(
    private readonly entry: CatalogEntry,
    private readonly ctx: RomContext,
    private readonly reader: InstructionReader,
    private readonly soundList: Sounds,
    private readonly editor: MusicEditor,
  ) {
    this.number = entry.number;
    this.kind = entry.kind;
    this.isDeferred = entry.command.type === commandTypes.waitingMusic;
  }

  /** The numbers of the instruments that it uses, in `rom.instruments`. */
  public get instruments(): readonly number[] {
    return new UseFinder(this.ctx, this.reader).find(this.entry.command).instruments;
  }

  /** True after `rom.tracks.edit()`, until `revert()`. */
  public get isEdited(): boolean {
    const music = findMusic(this.ctx, this.entry.command);
    return music !== undefined && this.editor.isEdited(music);
  }

  /**
   * About how many bytes new music can take: what the old music has for itself, and the empty space
   * that music can use. 0 for effects and speech, which can't be replaced.
   */
  public get room(): number {
    const music = findMusic(this.ctx, this.entry.command);
    return music === undefined ? 0 : this.editor.roomFor(music);
  }

  /** The length in seconds, with the intro and one time through the loop. */
  public get duration(): number {
    return toSeconds(this.playback.end);
  }

  /** The part that repeats, or undefined if the track ends. What comes before is the intro. */
  public get loop(): TrackLoop | undefined {
    const { loop, loopTicks } = this.playback;
    if (!loop || !loopTicks) return undefined;
    return {
      ...{ startTime: toSeconds(loop.start), endTime: toSeconds(loop.end) },
      ...{ startTick: loopTicks.start, endTick: loopTicks.end },
    };
  }

  /**
   * The music that the track starts, if it does. That music is then a part of the track here, but
   * it is stored on its own, so it isn't replaced together with this.
   */
  public get nextTrack(): NextTrack | undefined {
    const { nextMusic, tickLength } = this.playback;
    return nextMusic && { number: nextMusic.number, time: toSeconds(nextMusic.tick * tickLength) };
  }

  /**
   * The length in seconds of a tick, which is what the sound program counts time in. It is often a
   * little late, so the times of what happens differ a little from their ticks.
   */
  public get tickDuration(): number {
    return toSeconds(this.playback.tickLength);
  }

  /** True if the track goes on for more than 10 minutes without repeating. The rest is left out. */
  public get isCut(): boolean {
    return this.playback.isCut;
  }

  /** The notes in the order they start, one time through the loop. */
  public get notes(): TrackNote[] {
    const { notes, noteEnds, end } = this.playback;
    const channelEnds = new Map<number, number>();
    const result: TrackNote[] = [];
    // From the end, so that what comes next on the channel is known.
    let nextEnd = noteEnds.length - 1;
    for (let i = notes.length - 1; i >= 0; i--) {
      const note = notes[i];
      for (; nextEnd >= 0 && noteEnds[nextEnd].time > note.time; nextEnd--) {
        channelEnds.set(noteEnds[nextEnd].channel, noteEnds[nextEnd].time);
      }
      result.push(describeNote(note, channelEnds.get(note.channel) ?? end));
      channelEnds.set(note.channel, note.time);
    }
    return result.reverse();
  }

  /** The sampled sounds and the speech in the order they start, one time through the loop. */
  public get sounds(): TrackSound[] {
    let volume = FULL_VOLUME;
    return this.playback.recordings.flatMap((event, index) => {
      if (event.type === "sample-volume") volume = event.volume;
      return this.describeSound(event, index, volume);
    });
  }

  /**
   * Everything that the track writes to the YM2151, one time through the loop: the notes, and all
   * changes of the sound between and during them. Some writes can have the same time, and are then
   * in the order they are done.
   */
  public get writes(): TrackWrite[] {
    return this.playback.writes.map(({ time, register, value, tick }) => ({
      time: toSeconds(time),
      register,
      value,
      tick,
    }));
  }

  /**
   * Plays the track with everything mixed: mono, 55,930 samples per second. Sounds from a missing
   * file are silent.
   */
  public toSamples(options?: TrackAudioOptions): Int16Array {
    return renderTrack(this.playback, countLoops(options), this.readRecording);
  }

  /**
   * The same samples as from `toSamples()`, a quarter of a second at a time. Each chunk is made
   * when it is asked for, so a long track can start to play at once. Don't change the ROM before
   * the last one.
   */
  public toSampleChunks(options?: TrackAudioOptions): Generator<Int16Array, void, undefined> {
    return renderChunks(this.playback, countLoops(options), this.readRecording);
  }

  /** A complete WAV file with everything mixed: mono, 16 bits. */
  public toWav(options?: TrackWavOptions): Uint8Array {
    const { loop } = this.playback;
    return writeWav({
      samples: this.toSamples(options),
      sampleRate: SAMPLE_RATE,
      loop: loop && options?.loopPoints ? lastPass(loop, countLoops(options)) : undefined,
    });
  }

  /** The track as text, for people to read. */
  public toText(): string {
    return describeTrack(this);
  }

  /** Worked out when something needs it, since it takes a while for long tracks. */
  private get playback(): Playback {
    if (!this.knownPlayback || this.revision !== this.ctx.revision) {
      this.knownPlayback = followTrack(this.ctx, this.reader, this.entry.command);
      this.revision = this.ctx.revision;
    }
    return this.knownPlayback;
  }

  private readonly readRecording: ReadRecording = ({ bank, start, end }) =>
    undefinedIfDamaged(() => this.ctx.banks.slice(bank, start, end));

  private describeSound(event: RecordingEvent, index: number, volume: number): TrackSound[] {
    if (event.type !== "sample" && event.type !== "speech") return [];
    const { type } = event;
    const kind = type === "sample" ? "sampled" : "speech";
    const sound = this.soundList.indexOf(kind, event.recording);
    const info = this.soundList.info(sound);
    // Tracks get silence by playing a place without a sound.
    if (!info) return [];
    const { recordings, end } = this.playback;
    const next = recordings.slice(index + 1).find((other) => stops(other, type));
    const longest = toSeconds((next?.time ?? end) - event.time);
    return [
      {
        time: toSeconds(event.time),
        kind,
        sound,
        address: info.address,
        duration: Math.min(info.duration, longest),
        volume: kind === "speech" ? FULL_VOLUME : volume,
        tick: event.tick,
      },
    ];
  }
}

/** The number of the music in the ROM that a command plays, or undefined if it isn't music. */
export function findMusic(ctx: RomContext, { type, value }: Command): number | undefined {
  if (type === commandTypes.music) return value;
  if (type !== commandTypes.waitingMusic) return undefined;
  return undefinedIfDamaged(() => ctx.waitingMusic(0, 0, value - 1));
}

/** There is never more than one of each kind at a time. */
const stops = (event: RecordingEvent, type: "sample" | "speech") =>
  event.type === type || event.type === `${type}-stop`;

function describeNote(note: NoteEvent, end: number): TrackNote {
  const { time, channel, pitch, instrument, volume, isTied } = note;
  const duration = toSeconds(end - time);
  return { time: toSeconds(time), duration, channel, pitch, instrument, volume, isTied };
}

const countLoops = (options?: TrackAudioOptions) =>
  Math.min(MAX_LOOPS, Math.max(1, Math.floor(options?.loops ?? 1) || 1));

function lastPass({ start, end }: TimeRange, loops: number): TimeRange {
  const before = (loops - 1) * (end - start);
  return { start: start + before, end: end + before };
}
