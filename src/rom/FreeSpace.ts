import { BANK_SIZE, FIXED_SIZE } from "./banks.js";
import type { Chip } from "./banks.js";

/** Positions in the file of a chip, from `start` up to `end`. */
export interface Space {
  readonly chip: Chip;
  readonly start: number;
  readonly end: number;
}

const EMPTY = 0xff;
/** Shorter rows of empty bytes can be a part of something. */
const MIN_SIZE = 64;
/** How much is left empty after something that isn't a sound, since it could end with FF. */
const MARGIN = 16;
/** Each part starts with a byte for the checksum and its bank byte. */
const FIRST = 2;

/** The last bytes of the program say where it starts, and what comes before them is its own. */
const VECTORS_SIZE = 0x20;

/** The last byte of a part is left as it is, since it is a checksum in most parts. */
export const endOfPart = (position: number) => partOf(position) + BANK_SIZE - 1;

export const partOf = (position: number) => position - (position % BANK_SIZE);

/**
 * Finds the empty space in a file. The end of U18 has the sound program, so nothing is put there.
 * `isSound` tells which bytes belong to the sounds.
 */
export function findFreeSpace(
  chip: Chip,
  bytes: Uint8Array,
  isSound: (position: number) => boolean,
): Space[] {
  const spaces: Space[] = [];
  const size = chip === "U18" ? bytes.length - FIXED_SIZE : bytes.length;
  for (let part = 0; part < size; part += BANK_SIZE) {
    const range = { chip, start: part + FIRST, end: Math.min(size, endOfPart(part)) };
    spaces.push(...findEmptyRows(range, bytes, isSound));
  }
  return spaces;
}

/**
 * The empty space before and after the sound program. Tracks can be there, since the processor
 * always sees it, but not sounds.
 */
export function findSpaceForTracks(u18: Uint8Array): Space[] {
  const start = u18.length - FIXED_SIZE;
  const range = { chip: "U18" as const, start, end: u18.length - VECTORS_SIZE };
  return findEmptyRows(range, u18, () => false);
}

function findEmptyRows(
  { chip, start: from, end: limit }: Space,
  bytes: Uint8Array,
  isSound: (position: number) => boolean,
): Space[] {
  const spaces: Space[] = [];
  for (let position = from; position < limit; position++) {
    const start = position;
    while (position < limit && bytes[position] === EMPTY && !isSound(position)) position++;
    if (position - start < MIN_SIZE) continue;
    spaces.push({ chip, start: isSound(start - 1) ? start : start + MARGIN, end: position });
  }
  return spaces;
}

export const sizeOf = ({ start, end }: Space) => end - start;

/** What is left of the space without the parts that are taken. */
export function subtract(space: Space, taken: readonly Space[]): Space[] {
  return taken.reduce<Space[]>(
    (left, { chip, start, end }) =>
      left.flatMap((part) => {
        if (part.chip !== chip || end <= part.start || start >= part.end) return [part];
        return [
          { chip, start: part.start, end: start },
          { chip, start: end, end: part.end },
        ].filter((rest) => sizeOf(rest) > 0);
      }),
    [space],
  );
}
