import { Pin2151ExplorerError } from "../Pin2151ExplorerError.js";

/**
 * The processor of the sound board sees 32 kB of a ROM at a time, at 4000-BFFF. A bank byte says
 * which: the highest three bits are the chip, and the lowest four the part of it. The last 16 kB of
 * U18 are always at C000-FFFF, and lists and tracks can continue into them.
 */
export const BANK_SIZE = 0x8000;
export const BANK_START = 0x4000;
export const FIXED_START = 0xc000;
export const FIXED_SIZE = 0x4000;
const PART_MASK = 0x0f;
/** The number of the last part, with the bit that is always set in a bank byte. */
const LAST_PART = 0x1f;
const CHIP_MASK = 0xe0;

/** The name of a sound ROM: its position on the sound board. */
export type Chip = "U14" | "U15" | "U18";

export const chips: readonly Chip[] = ["U18", "U15", "U14"];

/** The highest bits of the bank bytes of each chip. */
export const chipBits: Readonly<Record<Chip, number>> = { U18: 0x60, U15: 0xa0, U14: 0xc0 };

export const chipOfBank = (bank: number) =>
  chips.find((chip) => chipBits[chip] === (bank & CHIP_MASK));

/** Where a bank starts in a file. The parts of a small ROM come back several times. */
export const bankOffset = (bank: number, size: number) => ((bank & PART_MASK) * BANK_SIZE) % size;

/** The bank bytes of all parts of a file, from the first. A smaller file has the last ones. */
export const banksOf = (chip: Chip, size: number): number[] =>
  Array.from(
    { length: size / BANK_SIZE },
    (_, i, first = LAST_PART + 1 - size / BANK_SIZE) => chipBits[chip] | (first + i),
  );

export interface BankPosition {
  readonly chip: Chip;
  readonly offset: number;
}

/** The bytes of the sound ROMs, addressed the way the sound program does it. */
export class Banks {
  constructor(public readonly files: ReadonlyMap<Chip, Uint8Array>) {}

  /** The chip and the position for an address, or undefined if the chip doesn't exist. */
  public locate(bank: number, address: number): BankPosition | undefined {
    if (address >= FIXED_START && address <= 0xffff) {
      const size = this.files.get("U18")?.length ?? 0;
      return { chip: "U18", offset: size - FIXED_SIZE + address - FIXED_START };
    }
    const chip = chipOfBank(bank);
    if (chip === undefined || address < BANK_START || address > 0xffff) return undefined;
    // Without the file, its size isn't known, so this is the position in the largest one.
    const size = this.files.get(chip)?.length ?? (PART_MASK + 1) * BANK_SIZE;
    return { chip, offset: bankOffset(bank, size) + address - BANK_START };
  }

  public readByte(bank: number, address: number): number {
    const position = this.locate(bank, address);
    const byte = position && this.files.get(position.chip)?.[position.offset];
    if (byte === undefined) {
      throw new Pin2151ExplorerError(
        "damaged",
        "Something in the ROM points to a place that doesn't exist.",
      );
    }
    return byte;
  }

  /** Reads a number of 2 bytes, highest first. */
  public readWord(bank: number, address: number): number {
    return (this.readByte(bank, address) << 8) | this.readByte(bank, address + 1);
  }

  /** The bytes from `start` up to `end`, or undefined if the file is missing. */
  public slice(bank: number, start: number, end: number): Uint8Array | undefined {
    const chip = this.locate(bank, start)?.chip;
    if (chip === undefined || !this.files.has(chip)) return undefined;
    const bytes = new Uint8Array(Math.max(0, end - start));
    for (let i = 0; i < bytes.length; i++) bytes[i] = this.readByte(bank, start + i);
    return bytes;
  }

  /** True if the file that a bank byte points to is among those that were loaded. */
  public has(bank: number): boolean {
    const chip = chipOfBank(bank);
    return chip !== undefined && this.files.has(chip);
  }
}
