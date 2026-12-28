import type { Chip } from "./banks.js";
import { BANK_SIZE, bankOffset, chipOfBank, chips } from "./banks.js";
import { partOf } from "./FreeSpace.js";
import type { Space } from "./FreeSpace.js";

/** New bytes for a place in a file, which must be in one part. */
export interface Patch {
  readonly chip: Chip;
  readonly position: number;
  readonly bytes: ArrayLike<number>;
}

/**
 * What can be changed without the others. `list` is the list of checksums, and `speech` is the lists
 * that speech is added to.
 */
export type ChangeKind = "sounds" | "music" | "list" | "speech";

/** Changes the loaded files, and can always go back to how they were. */
export class RomChanges {
  private readonly originals = new Map<Chip, Uint8Array>();
  private readonly patches = new Map<ChangeKind, readonly Patch[]>();

  /** The bank bytes of the parts whose sums should be right, also if they were wrong before. */
  private correctedBanks: readonly number[] = [];

  constructor(private readonly files: Map<Chip, Uint8Array>) {}

  /** Makes the sums of the parts right, and keeps them right, until it is called without them. */
  public correctSums(banks: readonly number[]): void {
    this.correctedBanks = banks;
    this.applyAll();
  }

  /**
   * Replaces files with larger or smaller ones, or removes them. All changes have to be made again
   * after that, since their positions aren't the same.
   */
  public replaceFiles(
    replace: (original: Uint8Array | undefined, chip: Chip) => Uint8Array | undefined,
  ): void {
    for (const [chip, original] of this.originals) this.files.set(chip, original);
    this.originals.clear();
    this.patches.clear();
    const files = chips.map((chip) => [chip, replace(this.files.get(chip), chip)] as const);
    this.files.clear();
    for (const [chip, file] of files) if (file) this.files.set(chip, file);
  }

  /** Replaces all changes of the kind that were made before with these. */
  public apply(kind: ChangeKind, newPatches: readonly Patch[]): void {
    this.patches.set(kind, newPatches);
    this.applyAll();
  }

  private applyAll(): void {
    const patches = [...this.patches.values()].flat();
    for (const [chip, original] of this.originals) this.files.get(chip)?.set(original);
    const changedParts = new Map<string, { chip: Chip; part: number }>();
    for (const { chip, position, bytes } of patches) {
      this.original(chip);
      this.files.get(chip)?.set(bytes, position);
      const part = partOf(position);
      changedParts.set(`${chip} ${part}`, { chip, part });
    }
    for (const { chip, part } of changedParts.values()) this.keepSum(chip, part);
    for (const bank of this.correctedBanks) this.correctSum(bank);
  }

  /** The places that the changes of all other kinds take. */
  public takenByOthers(...kinds: readonly ChangeKind[]): Space[] {
    return [...this.patches]
      .filter(([other]) => !kinds.includes(other))
      .flatMap(([, patches]) => patches)
      .map(({ chip, position, bytes }) => ({
        chip,
        start: position,
        end: position + bytes.length,
      }));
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

  private correctSum(bank: number): void {
    const chip = chipOfBank(bank);
    const file = chip && this.files.get(chip);
    if (!file) return;
    this.original(chip);
    const part = bankOffset(bank, file.length);
    file[part] -= sumOf(file, part) + bank;
  }
}

function sumOf(bytes: Uint8Array, part: number): number {
  let sum = 0;
  for (let i = part; i < part + BANK_SIZE; i++) sum += bytes[i];
  return sum;
}
