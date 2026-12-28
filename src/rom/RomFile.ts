import type { Chip } from "./banks.js";

export interface RomChecksum {
  /** True if every part that the sound board checks when it starts is right. */
  readonly isValid: boolean;
  /** Where the parts with a wrong checksum start. Each part is 32 kB. */
  readonly invalidParts: readonly number[];
}

/** One of the sound ROMs of a game. */
export interface RomFile {
  /** Its position on the sound board: `U18`, `U15` or `U14`. */
  readonly chip: Chip;
  /**
   * Its place in the array that was given to `load()`, for example to find its file name. Undefined
   * for a ROM that `rom.expand()` has added.
   */
  readonly inputIndex: number | undefined;
  /** The size in bytes. */
  readonly size: number;
  readonly checksum: RomChecksum;
}
