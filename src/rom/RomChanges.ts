import type { Chip } from "./banks.js";
import { BANK_SIZE } from "./banks.js";
import { partOf } from "./FreeSpace.js";

/** New bytes for a place in a file, which must be in one part. */
export interface Patch {
  readonly chip: Chip;
  readonly position: number;
  readonly bytes: ArrayLike<number>;
}

/** Changes the loaded files, and can always go back to how they were. */
export class RomChanges {
  private readonly originals = new Map<Chip, Uint8Array>();

  constructor(private readonly files: ReadonlyMap<Chip, Uint8Array>) {}

  /** Replaces all changes that were made before with these. */
  public apply(patches: readonly Patch[]): void {
    for (const [chip, original] of this.originals) this.files.get(chip)?.set(original);
    const changedParts = new Map<string, { chip: Chip; part: number }>();
    for (const { chip, position, bytes } of patches) {
      this.original(chip);
      this.files.get(chip)?.set(bytes, position);
      const part = partOf(position);
      changedParts.set(`${chip} ${part}`, { chip, part });
    }
    for (const { chip, part } of changedParts.values()) this.keepSum(chip, part);
  }

  /** The chips with a file that isn't as it was when it was loaded. */
  public get changedChips(): Chip[] {
    return [...this.originals]
      .filter(([chip, original]) => {
        const file = this.files.get(chip);
        return original.some((byte, i) => byte !== file?.[i]);
      })
      .map(([chip]) => chip);
  }

  /** How the file was when it was loaded. */
  public original(chip: Chip): Uint8Array {
    const original = this.originals.get(chip) ?? this.files.get(chip)?.slice() ?? new Uint8Array();
    this.originals.set(chip, original);
    return original;
  }

  /**
   * The first byte of each part is there for the checksum, and isn't used for anything else. A sum
   * that was wrong before stays as wrong, since the error that it tells about is still there.
   */
  private keepSum(chip: Chip, part: number): void {
    const file = this.files.get(chip);
    if (!file) return;
    file[part] += sumOf(this.original(chip), part) - sumOf(file, part);
  }
}

function sumOf(bytes: Uint8Array, part: number): number {
  let sum = 0;
  for (let i = part; i < part + BANK_SIZE; i++) sum += bytes[i];
  return sum;
}
