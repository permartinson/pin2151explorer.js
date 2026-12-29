import { INSTRUMENT_SIZE } from "../rom/RomContext.js";
import { Pin2151ExplorerError } from "../Pin2151ExplorerError.js";
import { registers } from "../synth/registers.js";

/** Something that happens on a channel of the YM2151. Times are in seconds from the start. */
export type NewMusicEvent =
  | {
      /** A note with a new attack. It goes on until something else happens. */
      readonly type: "note";
      readonly time: number;
      /** In semitones, where 60 is C4 (middle C). Can have decimals. 13 to 108. */
      readonly pitch: number;
      /** The index in `instruments`. */
      readonly instrument: number;
      /** From 0 to 127, where 127 is as loud as the instrument is by itself. */
      readonly volume: number;
    }
  | {
      /** Changes the note that is played, without a new attack. What isn't given stays. */
      readonly type: "change";
      readonly time: number;
      readonly pitch?: number;
      readonly instrument?: number;
      readonly volume?: number;
    }
  /** Lets go of the note. It can be heard fading after that. */
  | { readonly type: "off"; readonly time: number };

/** A place where the music plays a sampled sound. Only one can be heard at a time. */
export interface NewMusicSound {
  readonly time: number;
  /** The index in `rom.sounds`, or null to stop the sound before. */
  readonly sound: number | null;
  /** From 0 to 255. 255 if it isn't given. */
  readonly volume?: number;
}

/** A piece of music to put in the ROM. All times are in seconds. */
export interface NewMusic {
  readonly duration: number;
  /** Where the part that repeats starts. It ends at `duration`. Without it, the music ends. */
  readonly loopStartTime?: number;
  /** Up to 8 channels, each with its events in the order of time. */
  readonly channels: readonly (readonly NewMusicEvent[])[];
  /** What the notes are played with. Each has 26 bytes, as `bytes` of the game's instruments. */
  readonly instruments: readonly Uint8Array[];
  readonly sounds?: readonly NewMusicSound[];
  /**
   * Channels that stay as they are in the ROM, where 8 has the sampled sounds. What `channels` and
   * `sounds` have for them isn't used. They take no more space than before, so this is best for
   * small changes. The music must have the same duration and loop as the old one.
   */
  readonly keptChannels?: readonly number[];
  /** Changes of the tremolo and the vibrato: what to write to registers 18, 19 and 1B. */
  readonly writes?: readonly {
    readonly time: number;
    readonly register: number;
    readonly value: number;
  }[];
  /**
   * The length of the shortest regular step, for example a row in a tracker. The sound board counts
   * time in ticks of about 2 ms, and the music takes much less space if each step is as many ticks.
   * The tempo can then change a little.
   */
  readonly stepDuration?: number;
}

export const LOWEST_PITCH = 13;
export const HIGHEST_PITCH = 108;
export const FULL_VOLUME = 127;
export const FULL_SAMPLE_VOLUME = 255;
const CHANNELS = 8;
const MAX_MINUTES = 10;
const LONGEST = MAX_MINUTES * 60;
const lfoRegisters: readonly number[] = [
  registers.lfoRate,
  registers.tremoloDepth,
  registers.lfoWaveform,
];

export const invalidMusic = (message: string) => new Pin2151ExplorerError("invalid-music", message);

/** Throws if something in the music can't be used. */
export function checkMusic(music: NewMusic): void {
  checkLists(music);
  const { channels, instruments, sounds = [], writes = [], keptChannels = [] } = music;
  checkLength(music);
  if (channels.length > CHANNELS) throw invalidMusic("The YM2151 has 8 channels.");
  if (
    keptChannels.some((channel) => !Number.isInteger(channel) || !isBetween(channel, 0, CHANNELS))
  ) {
    throw invalidMusic("Only channels 0 to 8 can be kept.");
  }
  if (instruments.some(({ length }) => length !== INSTRUMENT_SIZE)) {
    throw invalidMusic(`An instrument has ${INSTRUMENT_SIZE} bytes.`);
  }
  for (const events of [...channels, sounds, writes]) checkTimes(events);
  for (const event of channels.flat()) checkEvent(event, instruments.length);
  for (const { volume = FULL_SAMPLE_VOLUME } of sounds) {
    if (!isBetween(volume, 0, FULL_SAMPLE_VOLUME)) throw invalidMusic("A volume is too high.");
  }
  if (writes.some(({ register }) => !lfoRegisters.includes(register))) {
    throw invalidMusic("Only registers 18, 19 and 1B can be written to.");
  }
}

/** Programs without types can leave them out. */
function checkLists({ channels, instruments }: NewMusic): void {
  if (!Array.isArray(channels) || !channels.every(Array.isArray)) {
    throw invalidMusic("The music must have an array of channels, each with an array of events.");
  }
  if (!Array.isArray(instruments))
    throw invalidMusic("The music must have an array of instruments.");
}

function checkLength({ duration, loopStartTime = 0, stepDuration = 1 }: NewMusic): void {
  if (!isBetween(duration, 0, LONGEST) || duration === 0) {
    throw invalidMusic(`The music must be up to ${MAX_MINUTES} minutes long.`);
  }
  if (!isBetween(loopStartTime, 0, duration) || loopStartTime === duration) {
    throw invalidMusic("The loop must start before the music ends.");
  }
  if (!(stepDuration > 0)) throw invalidMusic("The step must be longer than 0.");
}

function checkTimes(events: readonly { readonly time: number }[]): void {
  let last = 0;
  for (const { time } of events) {
    if (!(time >= last)) throw invalidMusic("The events must be in the order of time.");
    last = time;
  }
}

function checkEvent(event: NewMusicEvent, instrumentCount: number): void {
  if (event.type === "off") return;
  const { pitch = LOWEST_PITCH, instrument = 0, volume = 0 } = event;
  if (!isBetween(pitch, LOWEST_PITCH, HIGHEST_PITCH)) {
    throw invalidMusic(`A note must be from ${LOWEST_PITCH} to ${HIGHEST_PITCH}.`);
  }
  if (!isBetween(volume, 0, FULL_VOLUME)) throw invalidMusic("A volume is too high.");
  if (!Number.isInteger(instrument) || !isBetween(instrument, 0, instrumentCount - 1)) {
    throw invalidMusic("A note has an instrument that doesn't exist.");
  }
}

const isBetween = (value: number, lowest: number, highest: number) =>
  value >= lowest && value <= highest;
