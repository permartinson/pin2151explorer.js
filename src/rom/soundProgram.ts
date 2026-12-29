import { FIXED_SIZE, FIXED_START } from "./banks.js";

/**
 * All games have almost the same sound program for the board's processor, a 6809, but the numbers
 * of the codes in the tracks and some details are different. What the library needs to know is read
 * from the program itself: it looks for the instructions that use each table or number. That way it
 * can read games and versions that it doesn't know.
 */
const CODE_START = 0xdd00;
const CODE_END = 0xffee;
/** How far into the part of the program that handles a code to look for an instruction. */
const HANDLER_SIZE = 200;
const CODE_COUNT = 64;
const NOTE_COUNT = 128;
const END_OF_LIST = 0xff;

/** A byte in a pattern that is different between the games. */
const ANY = -1;

const patterns = {
  // LDB ,X+; CMPB #$FF, after LDX #list. Some games use Y instead of X.
  checksumList: [0xe6, ANY, 0xc1, 0xff],
  // LDX #table; JSR [A,X], after ANDA #$3F; ASLA
  codeHandlers: [0x84, 0x3f, 0x48, 0x8e],
  // LDX D,X; PULS A; JSR ,X, after LDX #table
  commandHandlers: [0xae, 0x8b, 0x35, 0x02, 0xad, 0x84],
  // LDA D,X; STA <$31, after LDX #table
  sampleVolumes: [0xa6, 0x8b, 0x97, 0x31],
  // STA <$38; STA <$3A, after LDA #tempo
  tempo: [0x97, 0x38, 0x97, 0x3a],
  // LDB #ticks; CLRA; ADDD ...: a glide where all steps take the same time
  fixedGlideStep: [0xc6, ANY, 0x4f, 0xe3],
  // ADDB #$E0; LDA #$0F: the fastest release for a note, which is what silences it
  silence: [0xcb, 0xe0, 0x86, 0x0f],
  // ANDB #7; TFR A,B: the wrong way, when the channel should be put in A before the last step
  wrongLastStep: [0xc4, 0x07, 0x1f, 0x89],
  // CMPA #8; BEQ: the program stops if a channel is inside 8 calls
  tooManyCalls: [0x81, 0x08, 0x27],
  // LDB #5; MUL or LDA #5; MUL: the number of a sample is multiplied by the size of its entry
  sampleNumber: [0x86, 0x05, 0x3d],
} as const;

/** The first notes in the table from the numbers in the tracks to semitones. */
const noteTableStart = [0, 1, 2, 2, 3, 4, 5, 5, 6, 7, 8, 8];

/** What is different between the sound programs of the games. */
export interface SoundProgram {
  /** The bank bytes of all parts of all chips, which the sound board checks when it starts. */
  readonly checkedBanks: readonly number[];
  readonly tempo: number;
  /** True for each code from 0 to 63 that the program has something to do for. */
  readonly usedCodes: readonly boolean[];
  /** The ticks that every step of a glide takes, or undefined if each glide has its own number. */
  readonly glideStep: number | undefined;
  /** True if an effect silences its last note before it gets another instrument, as music does. */
  readonly hasSilentInstruments: boolean;
  /** True if the last step of a fade is by mistake made on another channel. */
  readonly hasWrongLastStep: boolean;
  /**
   * True if a channel remembers where it was for each call that it is inside. Otherwise it only
   * remembers the last one, so that a call inside a call loses the way back.
   */
  readonly hasNestedCalls: boolean;
  /** True if samples are asked for by their number, and false if by their place in the table. */
  readonly hasSampleNumbers: boolean;
  /** From the number of a note in a track to semitones. */
  readonly semitones: Uint8Array;
  /** The key code of the YM2151 for a number of semitones, which can be below 0. */
  readonly keyCode: (semitone: number) => number;
  /** From the volume of the sampled sound in a track to a volume from 0 to 255. */
  readonly sampleVolumes: Uint8Array;
}

export const isSoundProgram = (u18: Uint8Array) => {
  const code = fixedPart(u18);
  return (
    tableBefore(code, patterns.checksumList) !== undefined &&
    find(code, patterns.codeHandlers) >= 0 &&
    tableBefore(code, patterns.commandHandlers) !== undefined
  );
};

/** The bank bytes of all parts of all chips, which the sound board checks when it starts. */
export function findChecksumList(u18: Uint8Array): number[] {
  const { start, end } = locateChecksumList(u18) ?? { start: 0, end: 0 };
  return [...u18.subarray(start, end)];
}

/** Positions in U18. */
export interface ChecksumListPlace {
  /** Where the program has the address of the list, in 2 bytes. */
  readonly pointer: number;
  readonly start: number;
  /** The position of the byte after the last bank byte, which ends the list. */
  readonly end: number;
}

export function locateChecksumList(u18: Uint8Array): ChecksumListPlace | undefined {
  const code = fixedPart(u18);
  const instructions = loadBefore(code, patterns.checksumList);
  if (instructions === undefined) return undefined;
  const start = wordAt(code, instructions - 2) - FIXED_START;
  const end = code.indexOf(END_OF_LIST, start);
  if (end < 0) return undefined;
  const offset = u18.length - code.length;
  return { pointer: offset + instructions - 2, start: offset + start, end: offset + end };
}

/**
 * The sound program without the list and its address, which change when a ROM is added. It is the
 * same before and after that, so the game can be recognized by it.
 */
export function withoutChecksumList(u18: Uint8Array): Uint8Array {
  const code = fixedPart(u18).slice();
  const place = locateChecksumList(code);
  if (!place) return code;
  code.fill(END_OF_LIST, place.start, place.end);
  return code.fill(0, place.pointer, place.pointer + 2);
}

/** Returns undefined if something can't be found. */
export function readSoundProgram(u18: Uint8Array): SoundProgram | undefined {
  const code = fixedPart(u18);
  const tempoAt = find(code, patterns.tempo);
  const volumesAt = tableBefore(code, patterns.sampleVolumes);
  const notesAt = find(code, noteTableStart);
  const keyCodesAt = find(code, keyCodes);
  const handlersAt = find(code, patterns.codeHandlers) + patterns.codeHandlers.length;
  if (tempoAt < 0 || volumesAt === undefined || notesAt < 0 || keyCodesAt < 0) return undefined;

  const handlers = readHandlers(code, wordAt(code, handlersAt) - FIXED_START);
  // Every program has several codes that do nothing, and 20 is one of them in all games.
  const unused = handlers[0x20];
  const handlerOf = (number: number) => {
    const start = handlers[number] - FIXED_START;
    return code.subarray(start, start + HANDLER_SIZE);
  };
  const has = (number: number, pattern: readonly number[]) => find(handlerOf(number), pattern) >= 0;
  return {
    checkedBanks: findChecksumList(u18),
    tempo: code[tempoAt - 1],
    usedCodes: handlers.map(
      (address) => address !== unused && address >= CODE_START && address < CODE_END,
    ),
    glideStep: findGlideStep(handlerOf(0x1f)),
    hasSilentInstruments: has(0x0c, patterns.silence),
    hasWrongLastStep: has(0x2f, patterns.wrongLastStep),
    hasNestedCalls: has(0x13, patterns.tooManyCalls),
    hasSampleNumbers: has(0x08, patterns.sampleNumber),
    semitones: code.slice(notesAt, notesAt + NOTE_COUNT),
    keyCode: (semitone) => code[keyCodesAt + semitone] ?? 0,
    sampleVolumes: code.slice(volumesAt, volumesAt + 0x100),
  };
}

function findGlideStep(handler: Uint8Array): number | undefined {
  const position = find(handler, patterns.fixedGlideStep);
  return position < 0 ? undefined : handler[position + 1];
}

/** The key codes of 8 octaves. The chip skips every fourth number. */
const keyCodes = Array.from({ length: 96 }, (_, semitone) => {
  const note = semitone % 12;
  return (Math.floor(semitone / 12) << 4) | (note + Math.floor(note / 3));
});

const fixedPart = (u18: Uint8Array) => u18.subarray(Math.max(0, u18.length - FIXED_SIZE));

const wordAt = (bytes: Uint8Array, offset: number) => (bytes[offset] << 8) | bytes[offset + 1];

const readHandlers = (code: Uint8Array, start: number) =>
  Array.from({ length: CODE_COUNT }, (_, i) => wordAt(code, start + 2 * i));

const LOAD_X = 0x8e;

/** The position of the table that the program loads into X (8E) just before the instructions. */
function tableBefore(code: Uint8Array, pattern: readonly number[]): number | undefined {
  const position = loadBefore(code, pattern);
  return position === undefined ? undefined : wordAt(code, position - 2) - FIXED_START;
}

/** The position of the instructions, where the program loads the address of a table before them. */
function loadBefore(code: Uint8Array, pattern: readonly number[]): number | undefined {
  for (let from = 0; ;) {
    const position = find(code, pattern, from);
    if (position < 0) return undefined;
    const table = wordAt(code, position - 2) - FIXED_START;
    if (code[position - 3] === LOAD_X && table >= 0) return position;
    from = position + 1;
  }
}

function find(bytes: Uint8Array, pattern: readonly number[], from = 0): number {
  const isHere = (start: number) =>
    pattern.every((byte, i) => byte === ANY || bytes[start + i] === byte);
  for (let start = from; start <= bytes.length - pattern.length; start++) {
    if (bytes[start] === pattern[0] && isHere(start)) return start;
  }
  return -1;
}
