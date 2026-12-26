import { findRepeats } from "./findRepeats.js";
import type { Repeat } from "./findRepeats.js";
import { Shapes } from "./shapes.js";
import type { LoopToken, Token } from "./shapes.js";

const CALL_SIZE = 3;
const RETURN_SIZE = 1;
/** Two instructions: one before the call, and one that goes back after it. */
const SHIFT_SIZE = 6;
const LOOP_SIZE = 3;
const MAX_PASSES = 0xff;
/** The games never have more loops than this inside each other. */
const MAX_LOOPS = 3;
const REMOVED = -1;

/** Lists of tokens by their numbers. A call has the index of a part. */
export interface Packed {
  readonly sequences: readonly (readonly number[])[];
  readonly parts: readonly (readonly number[])[];
  readonly tokens: readonly Token[];
}

export interface PackOptions extends NoteOptions {
  /** How many calls can be inside each other. */
  readonly maxCalls: number;
}

export interface NoteOptions {
  /** The instructions that have a note, and what it is in semitones. */
  readonly noteCodes: ReadonlySet<number>;
  readonly semitones: Uint8Array;
}

/**
 * Makes music shorter. What comes several times in a row is put in a loop, and what comes at
 * several places is put in a part that all of them call.
 */
export function pack(
  sequences: readonly (readonly (readonly number[])[])[],
  options: PackOptions,
): Packed {
  return new Packer(options).pack(sequences);
}

class Packer {
  private readonly tokens: Token[] = [];
  private readonly numbers = new Map<string, number>();
  private readonly loops: LoopToken[] = [];
  private readonly parts: (readonly number[])[] = [];
  private sequences: (readonly number[])[] = [];

  constructor(private readonly options: PackOptions) {}

  public pack(sequences: readonly (readonly (readonly number[])[])[]): Packed {
    this.sequences = sequences.map((instructions) =>
      this.foldLoops(
        instructions.map((bytes) => this.add(bytes.join(), { type: "instruction", bytes })),
        MAX_LOOPS,
      ),
    );
    if (this.options.maxCalls > 0) while (this.shareParts());
    return { sequences: this.sequences, parts: this.parts, tokens: this.tokens };
  }

  private add(key: string, token: Token): number {
    const known = this.numbers.get(key);
    if (known !== undefined) return known;
    this.numbers.set(key, this.tokens.length);
    if (token.type === "loop") this.loops.push(token);
    return this.tokens.push(token) - 1;
  }

  /** Finds the repeated part that saves most, and then goes on with what is before, in and after. */
  private foldLoops(sequence: readonly number[], depth: number): number[] {
    if (depth === 0 || sequence.length < 2) return [...sequence];
    const best = this.findLoop(sequence);
    if (!best) return [...sequence];
    const { start, length, passes } = best;
    const body = this.foldLoops(sequence.slice(start, start + length), depth - 1);
    const loop = this.add(`loop ${passes} ${body.join()}`, { type: "loop", passes, body });
    return [
      ...this.foldLoops(sequence.slice(0, start), depth),
      loop,
      ...this.foldLoops(sequence.slice(start + length * passes), depth),
    ];
  }

  private findLoop(sequence: readonly number[]) {
    const before = [0];
    for (const token of sequence) before.push(before[before.length - 1] + this.sizeOf(token));
    let best: { start: number; length: number; passes: number } | undefined;
    let mostSaved = 0;
    for (let length = 1; 2 * length <= sequence.length; length++) {
      let same = 0;
      for (let i = length; i <= sequence.length; i++) {
        if (i < sequence.length && sequence[i] === sequence[i - length]) {
          same++;
          continue;
        }
        const start = i - length - same;
        const passes = Math.min(MAX_PASSES, Math.floor(same / length) + 1);
        const saved = (passes - 1) * (before[start + length] - before[start]) - LOOP_SIZE;
        if (same >= length && saved > mostSaved) {
          best = { start, length, passes };
          mostSaved = saved;
        }
        same = 0;
      }
    }
    return best;
  }

  private sizeOf(number: number): number {
    const token = this.tokens[number];
    if (token.type === "instruction") return token.bytes.length;
    if (token.type === "call") return CALL_SIZE + (token.shift === 0 ? 0 : SHIFT_SIZE);
    return token.body.reduce((sum, inner) => sum + this.sizeOf(inner), LOOP_SIZE);
  }

  /** Replaces what is worth most to have in one place. Returns false if nothing is left. */
  private shareParts(): boolean {
    const { maxCalls, noteCodes, semitones } = this.options;
    const lists = this.lists();
    const levels = this.levelsOf(lists);
    const sizes = this.tokens.map((_, number) => this.sizeOf(number));
    const heights = this.tokens.map((_, number) => this.heightOf(number));
    // What a call can be inside depends on what else is chosen, so that has to wait.
    const changed = new Set<number>();
    const enclosed = new Set<number>();
    const isWaiting = (list: number, tokens: readonly number[]) =>
      enclosed.has(list) || [...this.listsIn(tokens, lists)].some((inner) => changed.has(inner));
    const repeats = findRepeats(lists, {
      shapes: new Shapes(this.tokens, this.parts, noteCodes, semitones),
      sizeOf: (token) => sizes[token],
      savedBy: (size, count, shifted) =>
        count * size - (count * CALL_SIZE + shifted * SHIFT_SIZE + size + RETURN_SIZE),
      isAllowed: (list, tokens) =>
        // Loops that are in another key now aren't used by anything.
        levels[list] >= 0 &&
        !isWaiting(list, tokens) &&
        levels[list] + 1 + Math.max(...tokens.map((token) => heights[token])) <= maxCalls,
      onChosen: (tokens, places) => {
        for (const { list } of places) changed.add(list);
        for (const inner of this.listsIn(tokens, lists)) enclosed.add(inner);
      },
    });
    this.replace(lists, repeats);
    return repeats.length > 0;
  }

  private replace(lists: readonly (readonly number[])[], repeats: readonly Repeat[]): void {
    const oldParts = this.parts.length;
    const changed = lists.map((list) => [...list]);
    for (const { tokens, places } of repeats) {
      const part = this.parts.push(tokens) - 1;
      for (const { list, start, shift } of places) {
        changed[list].fill(REMOVED, start, start + tokens.length);
        changed[list][start] = this.add(`call ${part} ${shift}`, { type: "call", part, shift });
      }
    }
    const left = changed.map((list) => list.filter((token) => token !== REMOVED));
    const count = this.sequences.length;
    this.sequences = left.slice(0, count);
    this.parts.splice(0, oldParts, ...left.slice(count, count + oldParts));
    this.loops.forEach((loop, i) => (loop.body = left[count + oldParts + i]));
  }

  /** The music, the parts that are called, and what is in the loops. */
  private lists(): (readonly number[])[] {
    return [...this.sequences, ...this.parts, ...this.loops.map(({ body }) => body)];
  }

  /** The index of the list that a token leads to. */
  private listOf(token: Token): number | undefined {
    if (token.type === "instruction") return undefined;
    const first = this.sequences.length;
    return token.type === "call"
      ? first + token.part
      : first + this.parts.length + this.loops.indexOf(token);
  }

  /** All lists that the tokens lead to. */
  private listsIn(
    tokens: readonly number[],
    lists: readonly (readonly number[])[],
    found = new Set<number>(),
  ): Set<number> {
    for (const number of tokens) {
      const list = this.listOf(this.tokens[number]);
      if (list === undefined || found.has(list)) continue;
      found.add(list);
      this.listsIn(lists[list], lists, found);
    }
    return found;
  }

  /** How many calls each list can be inside. */
  private levelsOf(lists: readonly (readonly number[])[]): number[] {
    const levels = lists.map(() => -1);
    const visit = (list: number, level: number) => {
      if (level <= levels[list]) return;
      levels[list] = level;
      for (const number of new Set(lists[list])) {
        const token = this.tokens[number];
        const inner = this.listOf(token);
        if (inner !== undefined) visit(inner, level + (token.type === "call" ? 1 : 0));
      }
    };
    this.sequences.forEach((_, i) => visit(i, 0));
    return levels;
  }

  /** How many calls are inside each other in a token. */
  private heightOf(number: number): number {
    const token = this.tokens[number];
    if (token.type === "instruction") return 0;
    const inside = token.type === "call" ? this.parts[token.part] : token.body;
    const height = Math.max(0, ...inside.map((inner) => this.heightOf(inner)));
    return token.type === "call" ? height + 1 : height;
  }
}
