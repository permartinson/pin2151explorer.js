import { BANK_SIZE, BANK_START, bankOffset, chipOfBank } from "../rom/banks.js";
import type { Chip } from "../rom/banks.js";
import { endOfPart, findFreeSpace, partOf, sizeOf, subtract } from "../rom/FreeSpace.js";
import type { Space } from "../rom/FreeSpace.js";
import type { Patch, RomChanges } from "../rom/RomChanges.js";
import { LIST_BANK } from "../rom/RomContext.js";
import type { Recording, RomContext } from "../rom/RomContext.js";
import type { SoundKind } from "./RomSound.js";

/** The last byte of a recording is never played. These are silence, if it is anyway. */
const lastBytes: Readonly<Record<SoundKind, number>> = { sampled: 0x80, speech: 0x55 };

/** A sound as it was when the ROM was loaded, or one that has been added. */
export interface OriginalSound {
  readonly kind: SoundKind;
  readonly recording: Recording;
  /** The addresses in the list bank of everything that points to the recording. */
  readonly entries: readonly number[];
  /** True if it has been added, so that it has no place of its own. */
  readonly isNew?: boolean;
}

interface Edit {
  readonly place: Space;
  readonly bytes: Uint8Array;
}

/**
 * Puts new sounds in the ROM: in the place of the old one if there is room, and otherwise in empty
 * space, where the lists are changed to point to it. No other sound is moved.
 */
export class SoundEditor {
  private readonly edits = new Map<number, Edit>();
  private free: readonly Space[] = [];
  /** How many recordings use each byte. A few games have sounds that share some bytes. */
  private users: ReadonlyMap<Chip, Uint8Array> = new Map();

  /** `recordings` is everything that a track plays, also what isn't a sound. */
  constructor(
    private readonly ctx: RomContext,
    private readonly changes: RomChanges,
    private readonly sounds: readonly OriginalSound[],
    private readonly recordings: readonly Recording[],
  ) {
    this.measure();
  }

  /** Finds the place of everything again after the files have got other sizes. */
  public measureAgain(): void {
    const before = this.users;
    this.measure();
    for (const [index, { place, bytes }] of this.edits) {
      const { chip, start, end } = place;
      // The old parts are at the end of a larger file.
      const added = this.sizeOfFile(chip) - (before.get(chip)?.length ?? 0);
      this.edits.set(index, { place: { chip, start: start + added, end: end + added }, bytes });
    }
  }

  private measure(): void {
    const { files } = this.ctx.banks;
    this.users = new Map([...files].map(([chip, { length }]) => [chip, new Uint8Array(length)]));
    for (const recording of this.recordings) {
      const place = this.placeOf(recording);
      const users = place && this.users.get(place.chip);
      if (users) for (let i = place.start; i < place.end; i++) users[i]++;
    }
    this.free = [...files].flatMap(([chip, bytes]) =>
      findFreeSpace(chip, bytes, (position) => this.usersOf(chip, position) > 0).filter(
        (space) => this.bankOf(space) !== undefined,
      ),
    );
  }

  public isEdited(index: number): boolean {
    return this.edits.has(index);
  }

  /** The empty space that sounds have been put in, or that music can use. */
  public get emptySpace(): readonly Space[] {
    return this.free;
  }

  /** The most bytes that a new sound can take. The index can be the next one, for one to add. */
  public roomFor(index: number): number {
    const largest = this.spacesFor(index).reduce((most, space) => Math.max(most, sizeOf(space)), 0);
    return Math.max(0, largest - 1);
  }

  /** Returns false, and changes nothing, if there isn't room. */
  public edit(index: number, bytes: Uint8Array): boolean {
    const size = bytes.length + 1;
    const spaces = this.spacesFor(index).filter((space) => sizeOf(space) >= size);
    if (spaces.length === 0) return false;
    const [{ chip, start, end }] = spaces;
    const isOwn = this.ownSpace(index)?.start === start && this.isOwnChip(index, chip);
    // What is put at the end of empty space leaves room for the sound before it to grow.
    const from = isOwn ? start : end - size;
    this.edits.set(index, { place: { chip, start: from, end: from + size }, bytes: bytes.slice() });
    this.apply();
    return true;
  }

  /** Puts back one of the sounds, or all of them. Those that have been added stay. */
  public revert(index?: number): void {
    for (const edited of [...this.edits.keys()]) {
      if (!this.sounds[edited].isNew && (index ?? edited) === edited) this.edits.delete(edited);
    }
    this.apply();
  }

  /** Removes a sound that has been added. */
  public remove(index: number): void {
    this.edits.delete(index);
  }

  /** The sound's own place first, and then the smallest of the others, with U18 before the rest. */
  private spacesFor(index: number): Space[] {
    const others = [...this.edits].flatMap(([other, { place }]) =>
      other === index ? [] : [place],
    );
    const taken = [...others, ...this.changes.takenByOthers("sounds")];
    const free = this.free.flatMap((space) => subtract(space, taken));
    const isNew = this.sounds[index]?.isNew ?? index === this.sounds.length;
    const own = isNew ? undefined : this.ownSpace(index);
    if (!own && !isNew) return [];
    // U18 has the lists, so it changes anyway when a sound is moved. New music can only be put
    // next to the lists, so that space is taken last.
    const lists = bankOffset(LIST_BANK, this.sizeOfFile("U18"));
    // Comparing whole files is slow, and only a new sound needs it
    const changed = isNew ? this.changes.changedChips : [];
    const rank = ({ chip, start }: Space) => {
      if (chip === "U18") return partOf(start) === lists ? 3 : 0;
      // A new sound leaves the other files as they are if it can
      return chip === own?.chip || changed.includes(chip) ? 1 : 2;
    };
    free.sort((a, b) => rank(a) - rank(b) || sizeOf(a) - sizeOf(b));
    if (!own) return free;
    const after = free.find(({ chip, start }) => chip === own.chip && start === own.end);
    return [{ ...own, end: after?.end ?? own.end }, ...free];
  }

  /** The longest part of the sound's own place that no other sound uses. */
  private ownSpace(index: number): Space | undefined {
    const place = this.placeOf(this.sounds[index].recording);
    if (!place) return undefined;
    const { chip } = place;
    let longest = { chip, start: place.start, end: place.start };
    let { start } = place;
    for (let i = place.start; i < place.end; i++) {
      if (this.usersOf(chip, i) > 1) start = i + 1;
      else if (i + 1 - start > sizeOf(longest)) longest = { chip, start, end: i + 1 };
    }
    return longest;
  }

  private isOwnChip(index: number, chip: Chip): boolean {
    return chipOfBank(this.sounds[index].recording.bank) === chip;
  }

  private usersOf(chip: Chip, position: number): number {
    return this.users.get(chip)?.[position] ?? 0;
  }

  /** Where a recording is, with the byte after it that isn't played, or undefined if it isn't. */
  private placeOf({ bank, start, end }: Recording): Space | undefined {
    const { banks } = this.ctx;
    const position = banks.has(bank) ? banks.locate(bank, start) : undefined;
    if (!position) return undefined;
    const { chip, offset } = position;
    const last = Math.min(offset + end - start + 1, endOfPart(offset));
    return { chip, start: offset, end: Math.max(offset, last) };
  }

  public apply(): void {
    this.changes.apply(
      "sounds",
      [...this.edits].flatMap(([index, { place, bytes }]) => {
        const { kind, recording, entries } = this.sounds[index];
        const { chip, start } = place;
        const sound = { chip, position: start, bytes: [...bytes, lastBytes[kind]] };
        const pointer = this.pointerTo(place, recording);
        return [sound, ...entries.flatMap((entry) => this.patchList(entry, pointer))];
      }),
    );
  }

  /** What the lists have for a recording: its bank byte, its start and its end. */
  private pointerTo({ chip, start, end }: Space, { bank }: Recording): number[] {
    const isHere = bankOffset(bank, this.sizeOfFile(chip)) === partOf(start);
    const newBank =
      chipOfBank(bank) === chip && isHere ? bank : (this.bankOf({ chip, start }) ?? bank);
    const address = BANK_START + (start % BANK_SIZE);
    const last = address + end - start;
    return [newBank, address >> 8, address & 0xff, last >> 8, last & 0xff];
  }

  /** The bank byte for a position, or undefined if the sound program doesn't use that part. */
  private bankOf({ chip, start }: Pick<Space, "chip" | "start">): number | undefined {
    return this.ctx.program.checkedBanks.find(
      (bank) =>
        chipOfBank(bank) === chip && bankOffset(bank, this.sizeOfFile(chip)) === partOf(start),
    );
  }

  private sizeOfFile(chip: Chip): number {
    return this.ctx.banks.files.get(chip)?.length ?? 0;
  }

  private patchList(entry: number, pointer: readonly number[]): Patch[] {
    return pointer.flatMap((byte, i) => {
      const position = this.ctx.banks.locate(LIST_BANK, entry + i);
      return position ? [{ chip: position.chip, position: position.offset, bytes: [byte] }] : [];
    });
  }
}
