/** A small made-up game, so that most tests also run without ROM files. Nothing is from a game. */

const SIZE = 0x20000;
const PART_SIZE = 0x8000;
const U18_BANKS = [0x7c, 0x7d, 0x7e, 0x7f];
const U15_BANKS = [0xbc, 0xbd, 0xbe, 0xbf];
const LISTS_START = 0x4000;
const FIRST_FREE = 0x4100;
/** Where C000 is in U18. */
const FIXED = SIZE - 0x4000 - 0xc000;
const NO_COMMAND = [0x0b, 0];
const UNUSED_CODE = 0xdd80;
const unusedCodes = [0x01, 0x20, 0x3f];

const word = (value: number) => [(value >> 8) & 0xff, value & 0xff];

export type Voices = Readonly<Record<number, readonly number[]>>;

export interface MadeUpGame {
  /** The type and value of each number from the game. */
  readonly commands: readonly (readonly [number, number])[];
  /** The same for the numbers from 7A00. One of `commands` must then have the type 0x18. */
  readonly extraCommands?: readonly (readonly [number, number])[];
  /** The instructions for each channel of each piece of music. */
  readonly music?: readonly Voices[];
  readonly effects?: readonly Voices[];
  /** The numbers of the phrases in each list. */
  readonly speech?: readonly (readonly number[])[];
  /** The bytes of the sampled sounds and the phrases. They are stored in U15. */
  readonly samples?: readonly (readonly number[])[];
  readonly phrases?: readonly (readonly number[])[];
  readonly tempo?: number;
  /** False for a program where a call inside a call loses the way back. */
  readonly hasNestedCalls?: boolean;
  /** The ticks for each step of all glides. Without it every glide has its own number. */
  readonly glideStep?: number;
  /** True for a program where effects also silence a note before they change the instrument. */
  readonly hasSilentInstruments?: boolean;
  /** True for a program that reads the list of checksums with the register Y instead of X. */
  readonly usesY?: boolean;
  /** Addresses from C000 with nothing in them. They must not be where the tables are. */
  readonly empty?: readonly (readonly [start: number, end: number])[];
}

export interface MadeUpRom {
  readonly u18: Uint8Array;
  readonly u15: Uint8Array;
}

/** An instrument that can be heard: a short attack, and then it fades slowly. */
export const instrument = [
  ...[0xc7, 0x00],
  ...[0x01, 0x01, 0x02, 0x01],
  ...[0x20, 0x10, 0x10, 0x08],
  ...[0x1f, 0x1f, 0x1f, 0x1f],
  ...[0x05, 0x05, 0x05, 0x05],
  ...[0x02, 0x02, 0x02, 0x02],
  ...[0x18, 0x18, 0x18, 0x18],
];

export function makeRom(game: MadeUpGame): MadeUpRom {
  const u18 = new Uint8Array(SIZE);
  // The parts start with a checksum and their bank byte, and end with empty space.
  const u15 = new Uint8Array(SIZE).fill(0xff);
  U15_BANKS.forEach((bank, part) => (u15[part * PART_SIZE + 1] = bank));
  writeProgram(u18, game);
  for (const [start, end] of game.empty ?? []) u18.fill(0xff, start + FIXED, end + FIXED);

  let next = FIRST_FREE;
  const add = (bytes: readonly number[]) => {
    const address = next;
    u18.set(bytes, address - LISTS_START);
    next += bytes.length;
    return address;
  };
  const addWords = (words: readonly number[]) => add(words.flatMap(word));
  let nextRecording = 0x4002;
  const addRecording = (bytes: readonly number[]) => {
    const start = nextRecording;
    u15.set(bytes, start - 0x4000);
    // One byte more, which isn't played.
    nextRecording += bytes.length + 1;
    return [U15_BANKS[0], ...word(start), ...word(nextRecording)];
  };

  const nothing = add(music(end()));
  const musicLists = (game.music ?? []).map((voices) => {
    const positions = Array.from({ length: 10 }, (_, i) => (voices[i] ? add(voices[i]) : nothing));
    return addWords(positions);
  });
  const effectLists = (game.effects ?? []).map((voices) => {
    const channels = Object.keys(voices).map(Number);
    const bits = (from: number) =>
      channels.reduce((sum, i) => sum | (i >= from && i < from + 8 ? 1 << (i - from) : 0), 0);
    const positions = channels.map((i) => word(add(voices[i])));
    const count = channels.filter((i) => i < 8).length;
    return add([
      bits(0),
      ...positions.slice(0, count).flat(),
      bits(8),
      ...positions.slice(count).flat(),
    ]);
  });
  const speechLists = (game.speech ?? []).map((phrases) => add([...phrases, 0xff]));
  const phrases = (game.phrases ?? []).map((bytes) => add(addRecording(bytes)));
  const waiting = addWords([add([0, 1, 2, 3])]);
  const commands = [...game.commands, NO_COMMAND];

  const pointers: Readonly<Record<number, number>> = {
    0x4001: add(instrument),
    0x4003: add((game.samples ?? []).flatMap(addRecording)),
    0x4005: addWords([waiting]),
    0x4007: addWords(effectLists),
    0x4009: addWords([waiting]),
    0x400b: addWords(speechLists),
    0x400f: add(commands.flat()),
    0x4011: addWords(musicLists),
    0x4013: add([0]),
    0x4015: addWords(phrases),
    0x4019: add((game.extraCommands ?? []).flat()),
  };
  for (const [address, value] of Object.entries(pointers)) {
    u18.set(word(value), Number(address) - LISTS_START);
  }
  u18[0x400e - LISTS_START] = commands.length - 1;
  u18[0x4018 - LISTS_START] = Math.max(0, (game.extraCommands ?? []).length - 1);
  return { u18: balance(u18, U18_BANKS), u15: balance(u15, U15_BANKS) };
}

/** Only the few instructions of a sound program that the library looks for, and its tables. */
function writeProgram(u18: Uint8Array, game: MadeUpGame) {
  const { tempo = 0x40, hasNestedCalls = true, glideStep, hasSilentInstruments, usesY } = game;
  const set = (address: number, bytes: readonly number[]) => u18.set(bytes, address + FIXED);
  const tables = { checksums: 0xd000, notes: 0xd100, keyCodes: 0xd200, volumes: 0xd300 };
  const handlers = 0xd400;
  const commandHandlers = 0xd500;
  set(tables.checksums, [...U18_BANKS, ...U15_BANKS, 0xff]);
  set(
    tables.notes,
    Array.from({ length: 128 }, (_, i) => Math.floor(i / 4) * 3 + Math.min(i % 4, 2)),
  );
  set(
    tables.keyCodes,
    Array.from({ length: 96 }, (_, i) => {
      const note = i % 12;
      return (Math.floor(i / 12) << 4) | (note + Math.floor(note / 3));
    }),
  );
  set(
    tables.volumes,
    Array.from({ length: 256 }, (_, i) => i),
  );
  const handlerOf = (code: number) =>
    unusedCodes.includes(code) ? UNUSED_CODE : 0xde00 + 0x10 * code;
  set(handlers, Array.from({ length: 64 }, (_, code) => word(handlerOf(code))).flat());
  set(0xdd00, [0x8e, ...word(tables.checksums), 0xe6, usesY ? 0xa0 : 0x80, 0xc1, 0xff]);
  set(0xdd10, [0x84, 0x3f, 0x48, 0x8e, ...word(handlers)]);
  set(0xdd20, [0x8e, ...word(commandHandlers), 0xae, 0x8b, 0x35, 0x02, 0xad, 0x84]);
  set(0xdd30, [0x8e, ...word(tables.volumes), 0xa6, 0x8b, 0x97, 0x31]);
  set(0xdd40, [0x86, tempo, 0x97, 0x38, 0x97, 0x3a]);
  set(handlerOf(0x08), [0x86, 0x05, 0x3d]);
  if (hasNestedCalls) set(handlerOf(0x13), [0x81, 0x08, 0x27]);
  if (glideStep !== undefined) set(handlerOf(0x1f), [0xc6, glideStep, 0x4f, 0xe3]);
  if (hasSilentInstruments) set(handlerOf(0x0c), [0xcb, 0xe0, 0x86, 0x0f]);
}

/** Makes the sum of each part and its bank byte 0, as in a real game. */
export function balance(file: Uint8Array, banks: readonly number[]): Uint8Array {
  banks.forEach((bank, part) => {
    const last = (part + 1) * PART_SIZE - 1;
    file[last] = 0;
    const sum = file.subarray(last + 1 - PART_SIZE, last).reduce((a, b) => a + b, bank);
    file[last] = -sum & 0xff;
  });
  return file;
}

/** The bytes of the instructions for a channel in music. */
export const music = (...instructions: readonly (readonly number[])[]) =>
  instructions.flatMap(([code, ...operands]) => [code | 0x80, ...operands]);

/** The same for an effect. */
export const effect = (...instructions: readonly (readonly number[])[]) => instructions.flat();

export const chooseInstrument = (number = 0) => [0x0c, number];
export const note = (number: number, length: number) => [0x0a, number, ...word(length)];
export const tiedNote = (number: number, length: number) => [0x1e, number, ...word(length)];
export const rest = (length: number) => [0x0b, ...word(length)];
export const loop = (passes: number) => [0x0d, passes];
export const endLoop = () => [0x0e];
export const playSample = (number: number, length: number) => [0x08, number, ...word(length)];
export const phrase = (number: number) => [0x34, number];
export const command = (number: number) => [0x33, number];
export const jump = (address: number) => [0x32, ...word(address)];
export const wait = (length: number) => [0x1b, ...word(length)];
export const returnFromCall = () => [0x14];
export const waitingMusic = (place: number, variant: number) => [0x10, place, variant];
export const tellGame = (value: number) => [0x23, value];
export const call = (address: number) => [0x13, ...word(address)];
export const end = () => [0x3d];
