import type { RomContext, Recording } from "../rom/RomContext.js";
import type { NoteEnd, NoteEvent, RecordingEvent, RegisterWrite } from "./events.js";
import { findPitch } from "./notes.js";
import type { Pitch } from "./notes.js";
import { Side } from "./Side.js";
import type { Voice, VoiceChannel } from "./Voice.js";
import { registers } from "../synth/registers.js";

/** The sound program is interrupted 5593 times per second, and that is what it counts. */
export const SAMPLES_PER_INTERRUPT = 10;
const SAMPLED_BYTES_PER_INTERRUPT = 0.5;
const SPEECH_BYTES_PER_INTERRUPT = 0.5;
const INTERRUPTS_WITHOUT_TEMPO = 0x100;
const FULL_SAMPLE_VOLUME = 0xff;
const FAST_RELEASE = 0x0f;

/**
 * How long the program needs for a write, in samples. It is part of the sound: when a note
 * ends and another starts on the same channel, this is the time that the first has to fade.
 */
const writeTimes: Readonly<Record<number, number>> = {
  [registers.key]: 5,
  [registers.keyFraction]: 5,
  [registers.keyCode]: 11,
};
const OTHER_WRITE_TIME = 6.5;
/** How much of the processor's time the sampled sounds and the speech take. */
const SAMPLE_WORK = 0.3;
const SPEECH_WORK = 0.4;

/** The sound board, as the sound program sees it: what it remembers, and what it can control. */
export class Board {
  public music = new Side("music");
  public effects = new Side("effects");
  /** The time in ticks. A tick is the unit for all times in the tracks. */
  public now = 0;
  /** The tick that what is done now was meant for. The program can be a little late. */
  public due = 0;
  /** The length of a tick, in interrupts. */
  public tempo: number;
  /** The tempo of the music, while an effect has another. */
  public musicTempo: number | undefined;
  /** One bit for each channel of the YM2151 that an effect has taken from the music. */
  public takenChannels = 0;
  /** The same for the sampled sounds. */
  public takenSamples = 0;
  /** One bit for each channel where effects follow the transposition of all effects. */
  public followingChannels = 0;
  /** The length of a note without one of its own, for each channel. */
  public readonly noteLengths = new Uint16Array(16);
  public readonly sampleVolumes = { music: 0, effects: 0 };
  /** The number that the game has sent, until the music comes to a place where it can start. */
  public readonly waiting = { music: 0, effect: 0, effectFromList: 0, variant: 0 };

  public readonly writes: RegisterWrite[] = [];
  public readonly recordings: RecordingEvent[] = [];
  public readonly notes: NoteEvent[] = [];
  public readonly noteEnds: NoteEnd[] = [];

  private readonly chip = new Uint8Array(0x100);
  private clock = 0;
  private tickEnd: number;
  private sampleEnd = 0;
  private speechEnd = 0;

  constructor(public readonly ctx: RomContext) {
    this.tempo = ctx.program.tempo;
    this.tickEnd = this.tickLength;
  }

  /** The time in samples. */
  public get time(): number {
    return this.clock;
  }

  /** When the last sampled sound or speech ends, or something before now. */
  public get recordingEnd(): number {
    return Math.max(this.sampleEnd, this.speechEnd);
  }

  public get isSpeaking(): boolean {
    return this.speechEnd > this.clock;
  }

  /**
   * Lets time pass while the program works. The time is in samples when nothing else is played: the
   * same processor plays the sampled sounds and the speech. Sometimes the program is too slow to do
   * everything before the next tick, and then it gets behind, as on the real sound board.
   */
  public spend(samples: number) {
    const sampleWork = this.sampleEnd > this.clock ? SAMPLE_WORK : 0;
    const speechWork = this.isSpeaking ? SPEECH_WORK : 0;
    this.pass(samples / (1 - sampleWork - speechWork));
  }

  public waitForTick() {
    this.clock = this.tickEnd;
    this.pass(0);
  }

  private pass(samples: number) {
    this.clock += samples;
    while (this.clock >= this.tickEnd) {
      this.now++;
      this.tickEnd += this.tickLength;
    }
  }

  /** True if the voice is part of the music, and an effect has taken its channel. */
  public isSilenced({ side, channelBit }: VoiceChannel): boolean {
    return side === this.music && (this.takenChannels & channelBit) !== 0;
  }

  /** Changes a register, but only what the voice remembers if its channel is taken. */
  public set(voice: Voice, register: number, value: number) {
    voice.side.registers[register] = value;
    if (!this.isSilenced(voice)) this.write(register, value);
  }

  public write(register: number, value: number) {
    const kind = register >= registers.keyCode ? register & 0xf8 : register;
    this.spend(writeTimes[kind] ?? OTHER_WRITE_TIME);
    // The program keeps the depth of the vibrato as register 1A. The chip has both in 19.
    const actual = register === registers.vibratoDepth ? registers.tremoloDepth : register;
    this.writes.push({ time: Math.round(this.clock), tick: this.due, register: actual, value });
    this.chip[actual] = value;
  }

  public keyOff(channel: number) {
    this.write(registers.key, channel);
    this.noteEnds.push({ time: Math.round(this.clock), channel: channel & 7 });
  }

  /** Ends the note on a channel, without the time that it would have been heard after that. */
  public silence(channel: number) {
    for (const offset of [0x00, 0x08, 0x10, 0x18]) {
      this.write(registers.release + offset + channel, FAST_RELEASE);
    }
    this.keyOff(channel);
  }

  /** Writes the pitch of the note that the voice remembers. */
  public writePitch(voice: VoiceChannel): Pitch {
    const pitch = findPitch(this, voice);
    this.write(registerOf(registers.keyCode, voice.channel), pitch.keyCode);
    this.write(registerOf(registers.keyFraction, voice.channel), pitch.fraction);
    return pitch;
  }

  public addNote(note: Omit<NoteEvent, "time" | "volume">) {
    const volume = 0x7f - this.attenuation(note.channel);
    this.notes.push({ ...note, time: Math.round(this.clock), volume });
  }

  public startSample(recording: Recording) {
    const time = Math.round(this.clock);
    this.recordings.push({ time, tick: this.due, type: "sample", recording });
    this.sampleEnd = time + playingTime(recording, SAMPLED_BYTES_PER_INTERRUPT);
  }

  public stopSample() {
    if (this.sampleEnd <= this.clock) return;
    this.recordings.push({ time: Math.round(this.clock), tick: this.due, type: "sample-stop" });
    this.sampleEnd = 0;
  }

  public useSampleVolume(side: "music" | "effects") {
    this.setSampleVolume(this.ctx.program.sampleVolumes[this.sampleVolumes[side] & 0xff]);
  }

  /** Lets an effect take the sampled sounds from the music, and starts with full volume. */
  public takeSamples({ channelBit }: Voice) {
    this.takenSamples |= channelBit;
    this.stopSample();
    this.sampleVolumes.effects = 0;
    this.setSampleVolume(FULL_SAMPLE_VOLUME);
  }

  public startSpeech(recording: Recording) {
    const time = Math.round(this.clock);
    this.recordings.push({ time, tick: this.due, type: "speech", recording });
    this.speechEnd = time + playingTime(recording, SPEECH_BYTES_PER_INTERRUPT);
  }

  public stopSpeech() {
    if (!this.isSpeaking) return;
    this.recordings.push({ time: Math.round(this.clock), tick: this.due, type: "speech-stop" });
    this.speechEnd = 0;
  }

  /** Makes everything silent and forgets it. */
  public reset() {
    for (let i = 0; i < 0x20; i++) this.write(registers.release + i, FAST_RELEASE);
    for (let channel = 7; channel >= 0; channel--) this.keyOff(channel);
    this.stopSample();
    this.stopSpeech();
    this.setSampleVolume(FULL_SAMPLE_VOLUME);
    this.music = new Side("music");
    this.effects = new Side("effects");
    this.takenChannels = this.takenSamples = this.followingChannels = 0;
    this.musicTempo = undefined;
    this.tempo = this.ctx.program.tempo;
  }

  /** Everything that decides what happens next. Two moments with the same text go on the same way. */
  public describeState(): string {
    const { music, effects, tempo, musicTempo, takenChannels, takenSamples, waiting } = this;
    const timeLeft = (end: number) => Math.max(0, Math.round(end - this.clock));
    return [
      music.describeState(),
      effects.describeState(),
      [tempo, musicTempo, takenChannels, takenSamples, this.followingChannels].join(),
      Object.values(waiting).join(),
      Object.values(this.sampleVolumes).join(),
      this.noteLengths.join(),
      timeLeft(this.sampleEnd),
      timeLeft(this.speechEnd),
      // Without what comes from counting with decimals
      Math.round(this.tickEnd - this.clock),
    ].join("/");
  }

  private setSampleVolume(volume: number) {
    this.recordings.push({
      time: Math.round(this.clock),
      tick: this.due,
      type: "sample-volume",
      volume,
    });
  }

  /** A new tempo is used from the next tick. */
  public get tickLength(): number {
    return (this.tempo || INTERRUPTS_WITHOUT_TEMPO) * SAMPLES_PER_INTERRUPT;
  }

  /** How much the loudest operator that is heard is lowered. */
  private attenuation(channel: number): number {
    const algorithm = this.chip[registers.connection | channel] & 7;
    const levels = carriersOf(algorithm).map((offset) => this.chip[offset + channel] & 0x7f);
    return Math.min(...levels);
  }
}

/**
 * The register for a channel. An effect on a channel for sampled sounds can change the YM2151 too,
 * and for some registers the program doesn't notice that they aren't there, and changes others.
 */
export const registerOf = (first: number, channel: number) => (first + channel) & 0xff;

/** The registers with the levels of the operators that are heard, in the order they are written. */
export function carriersOf(algorithm: number): number[] {
  const { level } = registers;
  const all = [level + 0x18, level + 0x10, level + 0x08, level];
  if (algorithm < 4) return all.slice(0, 1);
  if (algorithm === 4) return all.slice(0, 2);
  return algorithm < 7 ? all.slice(0, 3) : all;
}

const playingTime = ({ start, end }: Recording, bytesPerInterrupt: number) =>
  ((end - start) / bytesPerInterrupt) * SAMPLES_PER_INTERRUPT;
