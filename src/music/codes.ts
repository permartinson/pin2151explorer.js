import type { InstructionReader } from "../tracks/instructions.js";

const IS_MUSIC = 0x80;
/** The channel goes on with the next instruction at the same time. Without it, the channel ends. */
const GOES_ON = 0x40;

/** The bytes for the instructions that are the same in all games, in music. */
export const codes = {
  startSample: IS_MUSIC | 0x08,
  stopSample: IS_MUSIC | 0x09,
  note: IS_MUSIC | 0x0a,
  rest: IS_MUSIC | 0x0b,
  instrument: IS_MUSIC | 0x0c,
  startLoop: IS_MUSIC | 0x0d,
  endLoop: IS_MUSIC | 0x0e,
  quieter: IS_MUSIC | 0x0f,
  call: IS_MUSIC | 0x13,
  return: IS_MUSIC | 0x14,
  setField: IS_MUSIC | 0x17,
  wait: IS_MUSIC | 0x1b,
  tiedNote: IS_MUSIC | 0x1e,
  sampleVolume: IS_MUSIC | 0x22,
  transpose: IS_MUSIC | 0x27,
  setTransposition: IS_MUSIC | 0x29,
  quieterInSteps: IS_MUSIC | GOES_ON | 0x2f,
  jump: IS_MUSIC | 0x32,
  shortRest: IS_MUSIC | 0x35,
  setTempo: IS_MUSIC | 0x38,
} as const;

/** Those that have another number in some games. */
export interface GameCodes {
  readonly shortNote: number | undefined;
  readonly setShortening: number | undefined;
  /** Only the games that have music in several banks have it. */
  readonly jumpToBank: number | undefined;
}

export function findGameCodes(reader: InstructionReader): GameCodes {
  const find = (code: Parameters<InstructionReader["numberOf"]>[0]) => {
    const number = reader.numberOf(code);
    return number === undefined ? undefined : IS_MUSIC | number;
  };
  return {
    shortNote: find("short-note"),
    setShortening: find("set-shortening"),
    jumpToBank: find("jump-to-bank"),
  };
}

export const word = (value: number) => [(value >> 8) & 0xff, value & 0xff];
