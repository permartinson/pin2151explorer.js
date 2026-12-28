import { Pin2151ExplorerError } from "../Pin2151ExplorerError.js";
import { BANK_SIZE, bankOffset, chipBits, chipOfBank, chips } from "./banks.js";
import type { Chip } from "./banks.js";
import { crc32 } from "./crc32.js";
import { findGame, findGameByProgram } from "./games.js";
import type { RomChecksum } from "./RomFile.js";
import { findChecksumList, isSoundProgram, withoutChecksumList } from "./soundProgram.js";

export const validSizes: readonly number[] = [0x20000, 0x40000, 0x80000];

interface Candidate {
  readonly bytes: Uint8Array;
  readonly inputIndex: number;
  readonly crc: number;
}

export interface ChosenFiles {
  /** The name of the game, or undefined if U18 isn't a known one. */
  readonly gameName: string | undefined;
  /** The place of each file in the input. */
  readonly inputIndexes: ReadonlyMap<Chip, number>;
  readonly missing: readonly Chip[];
  readonly data: Map<Chip, Uint8Array>;
}

/**
 * Finds the sound ROMs of a game among the files, which can be in any order. U18 has the sound
 * program and a list of all parts of all chips. The sum of the bytes in a part and its bank byte is
 * 0, which tells U14 and U15 apart. Files that don't belong to the game are ignored.
 */
export function chooseFiles(input: readonly Uint8Array[]): ChosenFiles {
  const candidates = input
    .map((bytes, inputIndex) => ({ bytes, inputIndex, crc: crc32(bytes) }))
    .filter(({ bytes }) => validSizes.includes(bytes.length));
  const u18 = findU18(candidates);
  const program = crc32(withoutChecksumList(u18.bytes));
  const gameName = findGame("U18", u18.crc) ?? findGameByProgram(program);
  const banks = findChecksumList(u18.bytes);
  const needed = chips.filter((chip) => banks.some((bank) => chipOfBank(bank) === chip));

  const chosen = new Map<Chip, Candidate>([["U18", u18]]);
  for (const chip of needed) {
    const file = chip === "U18" ? u18 : findOther(candidates, chip, banks, gameName);
    if (file) chosen.set(chip, file);
  }
  return {
    gameName,
    inputIndexes: new Map([...chosen].map(([chip, { inputIndex }]) => [chip, inputIndex])),
    missing: needed.filter((chip) => !chosen.has(chip)),
    data: new Map([...chosen].map(([chip, { bytes }]) => [chip, bytes])),
  };
}

function findU18(candidates: readonly Candidate[]): Candidate {
  const found = candidates.filter(({ bytes }) => isSoundProgram(bytes));
  if (found.length > 0) return onlyOne(found);
  if (candidates.some(({ bytes }) => looksLike(bytes, "U14") || looksLike(bytes, "U15"))) {
    throw new Pin2151ExplorerError(
      "missing-u18",
      "The sound ROM U18 is missing. The others can't be read without it.",
    );
  }
  throw new Pin2151ExplorerError(
    "not-a-sound-rom",
    "None of the files is a sound ROM from a game with the sound board that was used before DCS.",
  );
}

/**
 * Goes by the CRC, and for unknown files by the checksums: at least half of them must be right. If
 * U18 is unknown, it can be a changed one, so that the other files are known.
 */
function findOther(
  candidates: readonly Candidate[],
  chip: Chip,
  banks: readonly number[],
  gameName: string | undefined,
): Candidate | undefined {
  const known = candidates.filter(({ crc }) => gameName && findGame(chip, crc) === gameName);
  if (known.length > 0) return onlyOne(known);
  const chipBanks = banks.filter((bank) => chipOfBank(bank) === chip);
  const unknown = candidates.filter(({ bytes, crc }) => {
    const isKnown = chips.some((other) => findGame(other, crc) !== undefined);
    const canBelong = gameName === undefined && findGame(chip, crc) !== undefined;
    if (isKnown && !canBelong) return false;
    const valid = chipBanks.filter((bank) => isPartValid(bytes, bank));
    return valid.length >= chipBanks.length / 2;
  });
  return unknown.length > 0 ? onlyOne(unknown) : undefined;
}

function onlyOne(files: readonly Candidate[]): Candidate {
  const [first] = files;
  if (files.some(({ crc }) => crc !== first.crc)) {
    throw new Pin2151ExplorerError(
      "several-games",
      "The files have sound ROMs from more than one game or version. Load one at a time.",
    );
  }
  return first;
}

/** Which of the parts that the sound board checks are wrong. */
export function readChecksum(bytes: Uint8Array, chip: Chip, banks: readonly number[]): RomChecksum {
  const invalid = banks
    .filter((bank) => chipOfBank(bank) === chip && !isPartValid(bytes, bank))
    .map((bank) => bankOffset(bank, bytes.length));
  const invalidParts = [...new Set(invalid)].sort((a, b) => a - b);
  return { isValid: invalidParts.length === 0, invalidParts };
}

function isPartValid(bytes: Uint8Array, bank: number): boolean {
  const start = bankOffset(bank, bytes.length);
  let sum = bank;
  for (let i = start; i < start + BANK_SIZE; i++) sum += bytes[i];
  return (sum & 0xff) === 0;
}

/** True if the last four parts have the checksums that they have in every known U14 or U15. */
function looksLike(bytes: Uint8Array, chip: Chip): boolean {
  const banks = [0x1c, 0x1d, 0x1e, 0x1f].map((part) => chipBits[chip] | part);
  return banks.filter((bank) => isPartValid(bytes, bank)).length > 1;
}
