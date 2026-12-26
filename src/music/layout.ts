import { at } from "../at.js";
import { codes, word } from "./codes.js";
import type { NoteOptions, Packed } from "./repeats.js";

/** Bytes that must be together, and after them the addresses of labels. */
export interface Chunk {
  readonly bytes: readonly number[];
  readonly targets?: readonly string[];
}

/** Bytes that are read in order, after a label that others can go to. */
export interface Block {
  readonly chunks: readonly (Chunk | { readonly label: string })[];
}

/** At least as long as a jump. */
export interface Range {
  readonly start: number;
  readonly end: number;
}

/** Bytes for an address. */
export interface PlacedBytes {
  readonly address: number;
  readonly bytes: readonly number[];
}

const IS_SHORT = 0x80;
const JUMP_SIZE = 3;
const SHIFT_SIZE = 6;
const SEMITONE = 0x100;

export const goTo = (code: number, target: string): Chunk => ({
  bytes: [code],
  targets: [target],
});

/** The instructions for the lists, where parts that aren't worth it are put where they are used. */
export function writeLists({ sequences, parts, tokens }: Packed, notes: NoteOptions) {
  const uses = countUses({ sequences, parts, tokens });
  const size = (list: readonly number[]): number =>
    list.reduce((sum, number) => {
      const token = tokens[number];
      if (token.type === "instruction") return sum + token.bytes.length;
      if (token.type === "loop") return sum + JUMP_SIZE + size(token.body);
      return sum + JUMP_SIZE + (token.shift === 0 ? 0 : SHIFT_SIZE);
    }, 0);
  const isShared = parts.map((part, i) => (uses[i] - 1) * size(part) > uses[i] * JUMP_SIZE + 1);
  /** `shift` is how many semitones higher than the list it is. */
  const write = (list: readonly number[], shift = 0): Chunk[] =>
    list.flatMap((number) => {
      const token = tokens[number];
      if (token.type === "instruction") return [{ bytes: shiftNote(token.bytes, shift, notes) }];
      if (token.type === "loop") {
        const start = { bytes: [codes.startLoop, token.passes] };
        return [start, ...write(token.body, shift), { bytes: [codes.endLoop] }];
      }
      const inner = shift + token.shift;
      if (!isShared[token.part]) return write(parts[token.part], inner);
      const call = goTo(codes.call, partLabel(token.part));
      return inner === 0 ? [call] : [shiftBy(inner), call, shiftBy(-inner)];
    });
  const partBlocks = parts.flatMap((part, i): Block[] =>
    isShared[i]
      ? [
          {
            chunks: [
              { label: partLabel(i) },
              ...joinShifts(write(part)),
              { bytes: [codes.return] },
            ],
          },
        ]
      : [],
  );
  return { sequences: sequences.map((list) => joinShifts(write(list))), partBlocks };
}

/** The same instruction in another key, if it has a note. */
function shiftNote(
  bytes: readonly number[],
  shift: number,
  { noteCodes, semitones }: NoteOptions,
): readonly number[] {
  const [code, note, ...length] = bytes;
  if (shift === 0 || !noteCodes.has(code)) return bytes;
  const other = semitones.indexOf(semitones[note & ~IS_SHORT] + shift);
  return [code, other | (note & IS_SHORT), ...length];
}

const shiftBy = (semitones: number): Chunk => ({
  bytes: [codes.transpose, ...word(semitones * SEMITONE)],
});

/** Goes directly from one key to another, instead of back to the first in between. */
function joinShifts(chunks: readonly Chunk[]): Chunk[] {
  const result: Chunk[] = [];
  for (const chunk of chunks) {
    const last = at(result, -1);
    if (last?.bytes[0] !== codes.transpose || chunk.bytes[0] !== codes.transpose) {
      result.push(chunk);
      continue;
    }
    result.pop();
    const amount = (readWord(last.bytes) + readWord(chunk.bytes)) & 0xffff;
    if (amount !== 0) result.push({ bytes: [codes.transpose, ...word(amount)] });
  }
  return result;
}

const readWord = ([, high, low]: readonly number[]) => (high << 8) | low;

const partLabel = (part: number) => `part ${part}`;

function countUses({ sequences, parts, tokens }: Packed): number[] {
  const uses = parts.map(() => 0);
  const count = (list: readonly number[]) => {
    for (const number of list) {
      const token = tokens[number];
      if (token.type === "loop") count(token.body);
      if (token.type === "call" && uses[token.part]++ === 0) count(parts[token.part]);
    }
  };
  sequences.forEach(count);
  return uses;
}

const sizeOf = ({ bytes, targets = [] }: Chunk) => bytes.length + 2 * targets.length;

/** The number of bytes, if all of it can be in one place. */
export const sizeOfBlocks = (blocks: readonly Block[]) =>
  blocks
    .flatMap(({ chunks }) => chunks)
    .reduce((sum, chunk) => sum + ("bytes" in chunk ? sizeOf(chunk) : 0), 0);

/**
 * Puts the blocks in the empty ranges, one after the other. What doesn't fit goes on in the next
 * range after a jump. Returns undefined if there isn't room.
 */
export function placeBlocks(
  blocks: readonly Block[],
  ranges: readonly Range[],
  known: ReadonlyMap<string, number>,
): { placed: PlacedBytes[]; labels: ReadonlyMap<string, number> } | undefined {
  const placed: { address: number; chunk: Chunk }[] = [];
  const labels = new Map(known);
  let range = 0;
  let next = at(ranges, 0)?.start ?? 0;
  for (const { chunks } of blocks) {
    let hasBegun = false;
    for (let i = 0; i < chunks.length; i++) {
      const chunk = chunks[i];
      const bytes = sizeOfNext(chunks, i);
      const isLast = i === chunks.length - 1;
      // There must always be room for a jump after this, unless the block ends.
      const needed = bytes + (isLast ? 0 : JUMP_SIZE);
      while (range < ranges.length && ranges[range].end - next < needed) {
        const target = at(ranges, range + 1)?.start;
        if (target === undefined) return undefined;
        if (hasBegun)
          placed.push({ address: next, chunk: { bytes: [codes.jump, ...word(target)] } });
        range++;
        next = target;
      }
      if (range >= ranges.length) return undefined;
      if ("label" in chunk) {
        labels.set(chunk.label, next);
      } else {
        placed.push({ address: next, chunk });
        next += sizeOf(chunk);
        hasBegun = true;
      }
    }
  }
  return {
    placed: placed.map(({ address, chunk: { bytes, targets = [] } }) => ({
      address,
      bytes: [...bytes, ...targets.flatMap((target) => word(labels.get(target) ?? 0))],
    })),
    labels,
  };
}

/** A label has to be in the same range as what comes after it. */
function sizeOfNext(chunks: Block["chunks"], from: number): number {
  const next = chunks.slice(from).find((chunk) => "bytes" in chunk);
  return next && "bytes" in next ? sizeOf(next) : 0;
}

export const roomIn = (ranges: readonly Range[]) =>
  ranges.reduce((sum, { start, end }) => sum + end - start, 0);
