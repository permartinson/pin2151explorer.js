import type { RomContext } from "../rom/RomContext.js";

/**
 * A track has a list of instructions for each channel. An instruction is a byte, where the lowest 6
 * bits are the code and the highest is set in music, and then its operands. They are, with a letter
 * for each:
 *
 * - `b`: a number from 0 to 255
 * - `s`: a number from -128 to 127
 * - `w`: a number of 2 bytes, from 0 to 65535
 * - `i`: a number of 2 bytes, from -32768 to 32767
 * - `n`: a note and how long it is. The length is 1 byte if the highest bit of the note is set, and
 *   otherwise 2.
 */
const operandTypes = {
  speech: "",
  "sample-start": "bw",
  "sample-stop": "w",
  note: "n",
  "tied-note": "n",
  "short-note": "n",
  "set-shortening": "b",
  "add-shortening": "s",
  "set-length": "w",
  "add-length": "i",
  "note-of-set-length": "b",
  glide: "bbwbibi",
  "glide-of-fixed-steps": "bbwibi",
  rest: "w",
  "short-rest": "b",
  wait: "w",
  instrument: "b",
  "loop-start": "b",
  "loop-start-at": "wb",
  "loop-end": "",
  quieter: "s",
  "quieter-in-steps": "bsws",
  "set-field": "bb",
  "add-to-field": "bb",
  "subtract-from-field": "bb",
  "change-field-in-steps": "bswb",
  "place-for-waiting-music": "bb",
  "place-for-waiting-effect": "bb",
  "place-for-waiting-command": "",
  "command-and-end": "b",
  command: "b",
  call: "w",
  return: "",
  jump: "w",
  "jump-to-bank": "bw",
  "end-effect": "",
  "end-sampled-effect": "",
  end: "",
  "sample-volume": "s",
  "tell-game": "b",
  "transpose-music-channel": "i",
  "transpose-effect-channel": "i",
  "set-music-channel-transposition": "i",
  "set-effect-channel-transposition": "i",
  "transpose-music": "i",
  "transpose-effects": "i",
  "set-music-transposition": "i",
  "set-effect-transposition": "i",
  "follow-effect-transposition": "",
  "ignore-effect-transposition": "",
  phrase: "b",
  "set-tempo": "b",
  "add-tempo": "s",
  unknown: "",
} as const;

export type Code = keyof typeof operandTypes;

/** The codes that are the same in all games that have them. */
const codes: Readonly<Record<number, Code>> = {
  0x00: "speech",
  0x08: "sample-start",
  0x09: "sample-stop",
  0x0a: "note",
  0x0b: "rest",
  0x0c: "instrument",
  0x0d: "loop-start",
  0x0e: "loop-end",
  0x0f: "quieter",
  0x10: "place-for-waiting-music",
  0x11: "place-for-waiting-command",
  0x12: "command-and-end",
  0x13: "call",
  0x14: "return",
  0x15: "end-effect",
  0x17: "set-field",
  0x18: "add-to-field",
  0x19: "subtract-from-field",
  0x1a: "change-field-in-steps",
  0x1b: "wait",
  0x1c: "loop-start",
  0x1d: "loop-end",
  0x1e: "tied-note",
  0x1f: "glide",
  0x21: "end-sampled-effect",
  0x22: "sample-volume",
  0x23: "tell-game",
  0x24: "set-length",
  0x25: "note-of-set-length",
  0x26: "add-length",
  0x27: "transpose-music-channel",
  0x28: "transpose-effect-channel",
  0x29: "set-music-channel-transposition",
  0x2a: "set-effect-channel-transposition",
  0x2b: "transpose-music",
  0x2c: "transpose-effects",
  0x2d: "set-music-transposition",
  0x2e: "set-effect-transposition",
  0x2f: "quieter-in-steps",
  0x30: "follow-effect-transposition",
  0x31: "ignore-effect-transposition",
  0x32: "jump",
  0x33: "command",
  0x34: "phrase",
  0x35: "short-rest",
  0x36: "place-for-waiting-effect",
  0x37: "loop-start-at",
  0x38: "set-tempo",
  0x39: "add-tempo",
};

/** The last codes have two versions. The older one doesn't use 3A. */
const lastCodes: Readonly<Record<"older" | "newer", Readonly<Record<number, Code>>>> = {
  older: { 0x3d: "short-note", 0x3e: "set-shortening", 0x3f: "add-shortening" },
  newer: {
    0x3a: "short-note",
    0x3b: "set-shortening",
    0x3c: "add-shortening",
    0x3d: "end",
    0x3e: "jump-to-bank",
  },
};

const CODE_MASK = 0x3f;
const IS_MUSIC = 0x80;
const IS_SHORT = 0x80;

export interface Instruction {
  readonly code: Code;
  /** False if it is for effects. */
  readonly isMusic: boolean;
  readonly operands: readonly number[];
  /** The address of the next instruction. */
  readonly next: number;
}

/** Reads the instructions of the tracks, and remembers them, because most are used many times. */
export class InstructionReader {
  private readonly instructions = new Map<number, Instruction>();
  private readonly codes: readonly Code[];
  private revision = 0;

  constructor(private readonly ctx: RomContext) {
    const { usedCodes, hasFixedGlideStep } = ctx.program;
    const last = usedCodes[0x3a] ? lastCodes.newer : lastCodes.older;
    this.codes = usedCodes.map((isUsed, number) => {
      const code = isUsed ? (codes[number] ?? last[number] ?? "unknown") : "unknown";
      return code === "glide" && hasFixedGlideStep ? "glide-of-fixed-steps" : code;
    });
  }

  /** The number of a code in this game, or undefined if the game doesn't have it. */
  public numberOf(code: Code): number | undefined {
    const number = this.codes.indexOf(code);
    return number < 0 ? undefined : number;
  }

  public read(bank: number, address: number): Instruction {
    if (this.revision !== this.ctx.revision) {
      this.instructions.clear();
      this.revision = this.ctx.revision;
    }
    const key = (bank << 16) | address;
    const known = this.instructions.get(key);
    if (known) return known;
    const byte = this.ctx.banks.readByte(bank, address);
    const code = this.codes[byte & CODE_MASK];
    const instruction = {
      code,
      isMusic: (byte & IS_MUSIC) !== 0,
      ...this.readOperands(bank, address + 1, operandTypes[code]),
    };
    this.instructions.set(key, instruction);
    return instruction;
  }

  private readOperands(bank: number, start: number, types: string) {
    const { banks } = this.ctx;
    const operands: number[] = [];
    let next = start;
    const byte = () => banks.readByte(bank, next++);
    const word = () => (byte() << 8) | byte();
    for (const type of types) {
      if (type === "b") operands.push(byte());
      else if (type === "s") operands.push((byte() << 24) >> 24);
      else if (type === "w") operands.push(word());
      else if (type === "i") operands.push((word() << 16) >> 16);
      else {
        const note = byte();
        operands.push(note & ~IS_SHORT, note & IS_SHORT ? byte() : word());
      }
    }
    return { operands, next };
  }
}
