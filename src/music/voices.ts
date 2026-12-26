import { carriersOf } from "../player/Board.js";
import { findField } from "../player/fields.js";
import type { Field } from "../player/fields.js";
import { INSTRUMENT_SIZE } from "../rom/RomContext.js";
import { registers } from "../synth/registers.js";
import { codes } from "./codes.js";
import { FULL_VOLUME } from "./NewMusic.js";

const CHANNELS = 8;
const HIGHEST_LEVEL = 0x7f;
const MAX_FIELDS = 0x100;

/** A byte of an instrument, and which register it is for. */
const registerOf = (index: number) => {
  if (index === 0) return registers.connection;
  return index === 1 ? registers.lfoSensitivity : registers.multiple + CHANNELS * (index - 2);
};
const indexOfLevel = (register: number) => 2 + (register - registers.multiple) / CHANNELS;

interface NumberedField extends Field {
  readonly number: number;
}

const allFields = Array.from({ length: MAX_FIELDS }, (_, number) => ({
  number,
  field: findField(number, 0),
})).flatMap(({ number, field }): NumberedField[] => (field ? [{ ...field, number }] : []));

export const fieldsOf = (register: number) =>
  allFields.filter((field) => field.register === register);

const instrumentFields = Array.from({ length: INSTRUMENT_SIZE }, (_, index) =>
  fieldsOf(registerOf(index)).map((field) => ({ ...field, index })),
).flat();

/** What a channel has to do to sound in another way. */
export interface VoiceChange {
  readonly instructions: readonly (readonly number[])[];
  /** How much quieter it gets after that, which can be a part of a fade. */
  readonly quieter: number;
  /** The number of bytes for all of it. */
  readonly size: number;
}

/** Finds the shortest way from one sound to another, with the instruments that the game has. */
export class Voices {
  private readonly known = new Map<string, VoiceChange>();

  constructor(
    private readonly instruments: readonly Uint8Array[],
    private readonly romInstruments: ReadonlyMap<number, Uint8Array>,
  ) {}

  /** The bytes of an instrument with a volume. */
  public find(instrument: number, volume: number): Uint8Array {
    const bytes = this.instruments[instrument].slice();
    for (const index of carriers(bytes)) {
      const level = (bytes[index] & HIGHEST_LEVEL) + FULL_VOLUME - Math.round(volume);
      bytes[index] = Math.min(HIGHEST_LEVEL, level);
    }
    return bytes;
  }

  /** For a new note, which can choose an instrument. That stops the note before. */
  public changeForNote(from: Uint8Array | undefined, to: Uint8Array): VoiceChange {
    const chosen = this.choose(to);
    const changed = from && changeVoice(from, to);
    return changed && changed.size < chosen.size ? changed : chosen;
  }

  private choose(to: Uint8Array): VoiceChange {
    const key = to.join();
    let best = this.known.get(key);
    if (best) return best;
    for (const [number, bytes] of this.romInstruments) {
      const change = changeVoice(bytes, to);
      const choice = [codes.instrument, number];
      const size = change.size + choice.length;
      if (best && best.size <= size) continue;
      best = { ...change, instructions: [choice, ...change.instructions], size };
    }
    best ??= setAll(to);
    this.known.set(key, best);
    return best;
  }
}

/** Changes the sound without stopping the note. */
export function changeVoice(from: Uint8Array, to: Uint8Array): VoiceChange {
  const alone = { instructions: changeFields(from, to), quieter: 0 };
  // The volume is changed last, for the operators that are heard then.
  const heard = carriers(to);
  const quieter = levelOf(to[heard[0]]) - levelOf(from[heard[0]]);
  const louder = to.slice();
  for (const index of heard) louder[index] = to[index] - quieter;
  const isPossible = heard.every((index) => {
    const level = levelOf(to[index]) - quieter;
    return level >= 0 && level <= HIGHEST_LEVEL;
  });
  const both = { instructions: changeFields(from, louder), quieter };
  const isShorter = quieter !== 0 && isPossible && sizeOf(both) < sizeOf(alone);
  const best = isShorter ? both : alone;
  return { ...best, size: sizeOf(best) };
}

const levelOf = (byte: number) => byte & HIGHEST_LEVEL;

function setAll(to: Uint8Array): VoiceChange {
  const all = {
    instructions: changeFields(
      to.map((byte) => ~byte),
      to,
    ),
    quieter: 0,
  };
  return { ...all, size: sizeOf(all) };
}

const sizeOf = ({ instructions, quieter }: Omit<VoiceChange, "size">) =>
  instructions.reduce((sum, { length }) => sum + length, quieter === 0 ? 0 : 2);

const changeFields = (from: Uint8Array, to: Uint8Array): number[][] =>
  instrumentFields
    .filter(({ index, mask }) => ((from[index] ^ to[index]) & mask) !== 0)
    .map(({ number, index, mask }) => [codes.setField, number, to[index] & mask]);

/** Where the levels of the operators that are heard are in the bytes of an instrument. */
const carriers = (bytes: Uint8Array) => carriersOf(bytes[0] & 7).map(indexOfLevel);
