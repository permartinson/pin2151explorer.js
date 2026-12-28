import { Instruments } from "../instruments/Instruments.js";
import { MusicEditor } from "../music/MusicEditor.js";
import { Pin2151ExplorerError } from "../Pin2151ExplorerError.js";
import { Sounds } from "../sounds/Sounds.js";
import { TrackCatalog } from "../tracks/TrackCatalog.js";
import { Tracks } from "../tracks/Tracks.js";
import { BANK_SIZE, Banks, banksOf } from "./banks.js";
import type { Chip } from "./banks.js";
import { chooseFiles, readChecksum } from "./chooseFiles.js";
import {
  enlarge,
  findExpansions,
  findListAddress,
  sortBanks,
  writeChecksumList,
} from "./expansion.js";
import type { Expansion } from "./expansion.js";
import { RomChanges } from "./RomChanges.js";
import { RomContext } from "./RomContext.js";
import type { RomFile } from "./RomFile.js";
import { readSoundProgram } from "./soundProgram.js";

export interface GameInfo {
  /** The name of the game, or undefined if U18 isn't one that the library knows. */
  readonly name: string | undefined;
}

/** A sound ROM that has changed, to save or to write to a new chip. */
export interface ChangedFile {
  /** Its place in the array that was given to `load()`. Undefined for a ROM that was added. */
  readonly inputIndex: number | undefined;
  /** Its position on the sound board. */
  readonly chip: Chip;
  /** The whole file. It has the same size as before, except after `rom.expand()`. */
  readonly bytes: Uint8Array;
}

/** The sound ROMs of one loaded game. Several games can be open at the same time. */
export class Rom {
  public readonly game: GameInfo;
  /** The chips that the game also has, but that weren't among the files. */
  public readonly missing: readonly Chip[];
  /** The sampled sounds and the speech, as they are stored in the ROM. */
  public readonly sounds: Sounds;
  /** The settings of the YM2151 for the sounds that it makes itself. */
  public readonly instruments: Instruments;
  /** The music and effects, which play the sounds and the instruments. */
  public readonly tracks: Tracks;

  private readonly ctx: RomContext;
  private readonly data: Map<Chip, Uint8Array>;
  private readonly changes: RomChanges;
  private readonly inputIndexes: ReadonlyMap<Chip, number>;
  /** The sizes of the files, and the parts in the list of checksums, when they were loaded. */
  private readonly loadedSizes: ReadonlyMap<Chip, number>;
  private readonly loadedBanks: readonly number[];
  private knownFiles: { readonly revision: number; readonly files: readonly RomFile[] } | undefined;

  private constructor(input: readonly Uint8Array[]) {
    const { gameName, inputIndexes, missing, data } = chooseFiles(input);
    const program = readSoundProgram(data.get("U18") ?? new Uint8Array());
    if (!program) {
      throw new Pin2151ExplorerError(
        "unsupported-format",
        "The sound program in U18 isn't one that the library knows.",
      );
    }
    const ctx = new RomContext(new Banks(data), program);
    this.ctx = ctx;
    const catalog = new TrackCatalog(ctx);
    this.game = { name: gameName };
    this.inputIndexes = inputIndexes;
    this.loadedSizes = new Map([...data].map(([chip, { length }]) => [chip, length]));
    this.loadedBanks = program.checkedBanks;
    this.missing = missing;
    this.data = data;
    this.changes = new RomChanges(data);
    this.sounds = new Sounds(ctx, catalog, this.changes);
    this.instruments = new Instruments(ctx, catalog);
    this.tracks = new Tracks(
      ctx,
      catalog,
      this.sounds,
      new MusicEditor(ctx, this.changes, this.sounds, this.instruments),
    );
  }

  /**
   * Reads the sound ROMs of a game, in any order. Other files are ignored. Copies the data, and
   * throws a Pin2151ExplorerError if U18 is missing or can't be read.
   */
  public static load(files: readonly Uint8Array[]): Rom {
    const isBytes = (file: unknown) => ArrayBuffer.isView(file) && "BYTES_PER_ELEMENT" in file;
    if (
      !Array.isArray(files) ||
      !files.every((file) => isBytes(file) && file.BYTES_PER_ELEMENT === 1)
    ) {
      throw new Pin2151ExplorerError(
        "not-a-sound-rom",
        "The files must be in an array of Uint8Arrays.",
      );
    }
    // A new array is always a copy, but slice() isn't: a Node.js Buffer shares its bytes with it.
    return new Rom(files.map((file) => new Uint8Array(file)));
  }

  /** The files that belong to the game, starting with U18. */
  public get files(): readonly RomFile[] {
    const { revision, program } = this.ctx;
    if (this.knownFiles?.revision !== revision) {
      const files = [...this.data].map(([chip, bytes]) => ({
        chip,
        inputIndex: this.inputIndexes.get(chip),
        size: bytes.length,
        checksum: readChecksum(bytes, chip, program.checkedBanks),
      }));
      this.knownFiles = { revision, files };
    }
    return this.knownFiles.files;
  }

  /** The size of all files in bytes. */
  public get size(): number {
    return this.files.reduce((sum, { size }) => sum + size, 0);
  }

  /** The sound ROMs that can be added or made larger with `expand()`. Empty if there are none. */
  public get expansions(): Expansion[] {
    return findExpansions(this.data, this.missing);
  }

  /**
   * Makes a sound ROM larger, or adds one, so that there is more room for sounds. Everything keeps
   * its address, and all changes stay. Throws, and changes nothing, if the size isn't one of those
   * in `expansions`. A machine then needs other chips, and emulators don't expect the new sizes.
   */
  public expand(chip: Chip, size: number): void {
    const expansion = this.expansions.find((it) => it.chip === chip);
    if (!expansion?.sizes.includes(size)) {
      throw new Pin2151ExplorerError(
        "invalid-size",
        "The game can't have a sound ROM of that size in that place.",
      );
    }
    const added = banksOf(chip, size).slice(0, (size - expansion.size) / BANK_SIZE);
    const banks = sortBanks([...this.ctx.program.checkedBanks, ...added]);
    const u18 = this.changes.original("U18");
    const address = findListAddress(u18, this.changes.takenByOthers("list"), banks.length);
    if (address === undefined) {
      throw new Pin2151ExplorerError(
        "no-room",
        "There isn't enough empty space in U18 for a longer list of checksums.",
      );
    }
    this.replaceFiles(banks, address, (file, other) =>
      other === chip ? enlarge(chip, file ?? new Uint8Array(), size) : file,
    );
  }

  /**
   * Makes the checksums of all files right. They stay right after changes anyway, so this is for
   * files that were wrong when they were loaded. A wrong checksum can mean that a file is damaged,
   * so don't use it before you know why it is wrong.
   */
  public updateChecksums(): void {
    this.changes.correctSums(this.ctx.program.checkedBanks);
    this.ctx.revision++;
  }

  /** Puts back everything as it was when the ROM was loaded, also the sizes of the files. */
  public revert(): void {
    this.sounds.revert();
    this.sounds.removeNew();
    this.tracks.revert();
    this.changes.correctSums([]);
    this.replaceFiles(this.loadedBanks, undefined, (file, chip) => {
      const size = this.loadedSizes.get(chip);
      return size === undefined ? undefined : file?.slice(file.length - size);
    });
  }

  /** `address` is where the list of checksums is moved, if it is. */
  private replaceFiles(
    checkedBanks: readonly number[],
    address: number | undefined,
    replace: Parameters<RomChanges["replaceFiles"]>[0],
  ): void {
    const { changes, ctx, sounds, tracks } = this;
    changes.replaceFiles(replace);
    ctx.program = { ...ctx.program, checkedBanks };
    sounds.measureAgain();
    tracks.applyAgain();
    if (address !== undefined) {
      const u18 = changes.original("U18");
      changes.apply("list", writeChecksumList(u18, address, checkedBanks));
    }
    sounds.applyAgain();
  }

  /** The files to save after a change. Empty if nothing has changed. */
  public get changedFiles(): ChangedFile[] {
    const changed = this.changes.changedChips;
    return [...this.data]
      .filter(
        ([chip, { length }]) => changed.includes(chip) || this.loadedSizes.get(chip) !== length,
      )
      .map(([chip, bytes]) => ({
        inputIndex: this.inputIndexes.get(chip),
        chip,
        bytes: bytes.slice(),
      }));
  }
}
