import { at } from "../at.js";
import { BANK_SIZE, FIXED_SIZE, FIXED_START, banksOf, chipOfBank, chips } from "./banks.js";
import type { Chip } from "./banks.js";
import { validSizes } from "./chooseFiles.js";
import { findSpaceForTracks, sizeOf, subtract } from "./FreeSpace.js";
import type { Space } from "./FreeSpace.js";
import type { Patch } from "./RomChanges.js";
import { locateChecksumList } from "./soundProgram.js";

/** A ROM that can be added or made larger. */
export interface Expansion {
  readonly chip: Chip;
  /** The size now, in bytes. 0 if the place on the sound board is empty. */
  readonly size: number;
  /** The sizes that it can have instead, in bytes. */
  readonly sizes: readonly number[];
}

const EMPTY = 0xff;
const END_OF_LIST = 0xff;

export function findExpansions(
  files: ReadonlyMap<Chip, Uint8Array>,
  missing: readonly Chip[],
): Expansion[] {
  return chips
    .filter((chip) => !missing.includes(chip))
    .map((chip) => {
      const size = files.get(chip)?.length ?? 0;
      return { chip, size, sizes: validSizes.filter((larger) => larger > size) };
    })
    .filter(({ sizes }) => sizes.length > 0);
}

/**
 * The file with empty parts before the old ones. The parts are numbered from the end, so everything
 * in the old ones keeps its address.
 */
export function enlarge(chip: Chip, old: Uint8Array, size: number): Uint8Array {
  const added = size - old.length;
  const file = new Uint8Array(size).fill(EMPTY);
  file.set(old, added);
  banksOf(chip, size)
    .slice(0, added / BANK_SIZE)
    .forEach((bank, i) => {
      const part = i * BANK_SIZE;
      file[part + 1] = bank;
      // The sum of a part and its bank byte is 0. All bytes but the first two are FF, which is -1.
      file[part] = BANK_SIZE - 2 - 2 * bank;
    });
  return file;
}

/** The list in the order that the games have: from the last chip, and from its last part. */
export const sortBanks = (banks: readonly number[]): number[] => {
  const order = (bank: number) => chips.findIndex((chip) => chip === chipOfBank(bank));
  return [...new Set(banks)].sort((a, b) => order(b) - order(a) || b - a);
};

/**
 * Where a longer list of checksums can be, as an address, or undefined if there is no room. It has
 * to be in the last part of U18, which the processor always sees.
 */
export function findListAddress(
  u18: Uint8Array,
  taken: readonly Space[],
  length: number,
): number | undefined {
  const spaces = findSpaceForTracks(u18)
    .flatMap((free) => subtract(free, taken))
    .filter((free) => sizeOf(free) > length)
    .sort((a, b) => sizeOf(a) - sizeOf(b));
  const end = at(spaces, 0)?.end;
  return end && FIXED_START + end - (length + 1) - (u18.length - FIXED_SIZE);
}

/** Moves the list, and empties the old place, so that the program is the same without them. */
export function writeChecksumList(
  u18: Uint8Array,
  address: number,
  banks: readonly number[],
): Patch[] {
  const old = locateChecksumList(u18);
  if (!old) return [];
  const position = u18.length - FIXED_SIZE + address - FIXED_START;
  const emptied = Array<number>(old.end - old.start).fill(EMPTY);
  return [
    { chip: "U18", position: old.start, bytes: emptied },
    { chip: "U18", position: old.pointer, bytes: [address >> 8, address & 0xff] },
    { chip: "U18", position, bytes: [...banks, END_OF_LIST] },
  ];
}
