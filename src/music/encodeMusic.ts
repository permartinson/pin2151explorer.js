import { at } from "../at.js";
import { MUSIC_CHANNELS } from "../rom/RomContext.js";
import type { RomContext } from "../rom/RomContext.js";
import { codes, word } from "./codes.js";
import type { GameCodes } from "./codes.js";
import { goTo, writeLists } from "./layout.js";
import type { Block, Chunk } from "./layout.js";
import { findFold } from "./findFold.js";
import { invalidMusic } from "./NewMusic.js";
import type { NewMusic } from "./NewMusic.js";
import type { OriginalMusic } from "./OriginalMusic.js";
import { pack } from "./repeats.js";
import { START_DELAY, TimeGrid } from "./TimeGrid.js";
import type { MusicPart } from "./TimeGrid.js";
import { Voices } from "./voices.js";
import { joinEvents, writeChannel } from "./writeChannel.js";
import type { ChannelCode } from "./writeChannel.js";
import { joinTimelines, placeControl, writeControl } from "./writeControl.js";
import { placeSounds, writeSounds } from "./writeSounds.js";

const YM_CHANNELS = 8;
const FOREVER = 0;
/**
 * How many seconds two times can differ and still be meant to be the same. The times of a track are
 * those of when the sound program gets to something, which is a little after the tick.
 */
const CLOSE = 0.03;
/** In ticks. Short, so that the library soon sees that the channel does nothing more. */
const SILENCE = 20;

export interface MusicContext {
  readonly ctx: RomContext;
  readonly game: GameCodes;
  readonly romInstruments: ReadonlyMap<number, Uint8Array>;
  readonly mostCalls: number;
  readonly idOfSound: (sound: number) => number;
}

/** The label of the first instruction of a channel. */
export const channelLabel = (channel: number) => `channel ${channel}`;

/** Writes the music in the game's format. The last channel comes first, as in the games. */
export function encodeMusic(
  wholeMusic: NewMusic,
  original: OriginalMusic,
  { ctx, game, romInstruments, mostCalls, idOfSound }: MusicContext,
): Block[] {
  const { program } = ctx;
  const music = withoutOther(wholeMusic, original);
  const kept = keptChannels(music);
  const grid = makeGrid(music, original);
  const voices = new Voices(music.instruments, romInstruments);
  const channels = Array.from({ length: YM_CHANNELS }, (_, i) => {
    const events = kept.has(i) ? [] : joinEvents(at(music.channels, i) ?? [], grid);
    const part = foldIntro(
      grid,
      events.map((event) => [event.tick, { ...event, tick: 0 }]),
    );
    return writeChannel(events, { part, voices, program, game });
  });
  const sounds = placeSounds(kept.has(YM_CHANNELS) ? [] : (music.sounds ?? []), grid);
  const control = placeControl(music, original, grid);
  const all = [
    ...channels,
    writeSounds(sounds, { part: foldIntro(grid, sounds), program, game, idOf: idOfSound }),
    writeControl(control, original, { part: foldIntro(grid, joinTimelines(control)), game }),
  ];
  const notes = {
    noteCodes: new Set([codes.note, codes.tiedNote, game.shortNote ?? codes.note]),
    semitones: program.semitones,
  };
  const packed = pack(
    all.flatMap(({ intro, loop }, i) => (kept.has(i) ? [[], []] : [intro, loop])),
    { maxCalls: mostCalls, ...notes },
  );
  const { sequences, partBlocks } = writeLists(packed, notes);
  const blocks = all
    .map((code, i): Block => writeBlock(code, i, sequences))
    .filter((_, i) => !kept.has(i));
  return [...blocks, ...partBlocks, silence("rest", codes.rest), silence("wait", codes.wait)];
}

/** Leaves out what comes after the place where the old music starts other music, if it does. */
function withoutOther(music: NewMusic, original: OriginalMusic): NewMusic {
  const { startsOther, end, tickDuration } = original;
  // With channels from the old music, the times are those of the old track.
  const delay = keptChannels(music).size > 0 ? START_DELAY : 0;
  const ownDuration = (end + delay) * tickDuration;
  if (!startsOther || music.duration < ownDuration) return music;
  const isOwn = ({ time }: { readonly time: number }) => time < ownDuration;
  const { channels, sounds = [], writes = [] } = music;
  return {
    ...music,
    duration: ownDuration,
    loopStartTime: undefined,
    channels: channels.map((events) => events.filter(isOwn)),
    sounds: sounds.filter(isOwn),
    writes: writes.filter(isOwn),
  };
}

/**
 * The channels that aren't written again. The last one is also kept if others are, except when it
 * needs new settings for the tremolo and the vibrato.
 */
export function keptChannels({ keptChannels = [], writes = [] }: NewMusic): Set<number> {
  const isControlKept = keptChannels.length > 0 && writes.length === 0;
  return new Set([...keptChannels, ...(isControlKept ? [MUSIC_CHANNELS - 1] : [])]);
}

function makeGrid(music: NewMusic, { tickDuration, loop, end }: OriginalMusic): TimeGrid {
  if (keptChannels(music).size === 0) return new TimeGrid(music, tickDuration);
  const { duration, loopStartTime } = music;
  const isSame = (time: number | undefined, tick: number | undefined) =>
    time === undefined || tick === undefined
      ? time === tick
      : Math.abs(time - (tick + START_DELAY) * tickDuration) <= CLOSE;
  if (!isSame(duration, end) || !isSame(loopStartTime, loop?.start)) {
    throw invalidMusic("Channels can only be kept if the duration and the loop are the same.");
  }
  return new TimeGrid(music, tickDuration, { loopStart: loop?.start, end });
}

/** Starts the loop of a channel as early as possible. It still takes as long. */
function foldIntro(
  { loopStart, end }: MusicPart,
  timeline: Iterable<readonly [number, unknown]>,
): MusicPart {
  if (loopStart === undefined) return { loopStart, end };
  const fold = findFold(new Map(timeline), { loopStart, end });
  return { loopStart: loopStart - fold, end: end - fold };
}

function writeBlock({ isHeld }: ChannelCode, i: number, sequences: readonly Chunk[][]): Block {
  const [intro, loop] = [sequences[2 * i], sequences[2 * i + 1]];
  const start = { label: channelLabel(i) };
  if (loop.length === 0) {
    const last = goTo(codes.jump, isHeld ? "wait" : "rest");
    return { chunks: [start, ...intro, last] };
  }
  const loopLabel = `loop ${i}`;
  return { chunks: [start, ...intro, { label: loopLabel }, ...loop, goTo(codes.jump, loopLabel)] };
}

/** A channel without anything more to do goes on forever, as in the games. */
const silence = (label: string, code: number): Block => ({
  chunks: [
    { label },
    { bytes: [codes.startLoop, FOREVER] },
    { bytes: [code, ...word(SILENCE)] },
    { bytes: [codes.endLoop] },
  ],
});
