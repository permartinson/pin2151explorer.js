import { Instruments } from "../instruments/Instruments.js";
import { MusicEditor } from "../music/MusicEditor.js";
import { Pin2151ExplorerError } from "../Pin2151ExplorerError.js";
import { Sounds } from "../sounds/Sounds.js";
import { TrackCatalog } from "../tracks/TrackCatalog.js";
import { Tracks } from "../tracks/Tracks.js";
import { Banks } from "./banks.js";
import type { Chip } from "./banks.js";
import { chooseFiles } from "./chooseFiles.js";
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
  /** Its place in the array that was given to `load()`. */
  readonly inputIndex: number;
  /** Its position on the sound board. */
  readonly chip: Chip;
  /** The whole file, with the same size as before. */
  readonly bytes: Uint8Array;
}

/** The sound ROMs of one loaded game. Several games can be open at the same time. */
export class Rom {
  public readonly game: GameInfo;
  /** The files that belong to the game, starting with U18. */
  public readonly files: readonly RomFile[];
  /** The chips that the game also has, but that weren't among the files. */
  public readonly missing: readonly Chip[];
  /** The sampled sounds and the speech, as they are stored in the ROM. */
  public readonly sounds: Sounds;
  /** The settings of the YM2151 for the sounds that it makes itself. */
  public readonly instruments: Instruments;
  /** The music and effects, which play the sounds and the instruments. */
  public readonly tracks: Tracks;

  private readonly data: ReadonlyMap<Chip, Uint8Array>;
  private readonly changes: RomChanges;

  private constructor(input: readonly Uint8Array[]) {
    const { gameName, files, missing, data } = chooseFiles(input);
    const program = readSoundProgram(data.get("U18") ?? new Uint8Array());
    if (!program) {
      throw new Pin2151ExplorerError(
        "unsupported-format",
        "The sound program in U18 isn't one that the library knows.",
      );
    }
    const ctx = new RomContext(new Banks(data), program);
    const catalog = new TrackCatalog(ctx);
    this.game = { name: gameName };
    this.files = files;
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

  /** The size of all files in bytes. */
  public get size(): number {
    return this.files.reduce((sum, { size }) => sum + size, 0);
  }

  /** The files to save after `rom.sounds.edit()` and `rom.tracks.edit()`. Empty if nothing has changed. */
  public get changedFiles(): ChangedFile[] {
    const changed = this.changes.changedChips;
    return this.files
      .filter(({ chip }) => changed.includes(chip))
      .map(({ chip, inputIndex }) => ({
        inputIndex,
        chip,
        bytes: new Uint8Array(this.data.get(chip) ?? []),
      }));
  }
}
