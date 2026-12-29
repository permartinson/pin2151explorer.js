import type { RomContext } from "../rom/RomContext.js";
import type { Sounds } from "../sounds/Sounds.js";
import { EncodedMusic } from "../music/EncodedMusic.js";
import type { MusicEditor } from "../music/MusicEditor.js";
import { invalidMusic } from "../music/NewMusic.js";
import type { NewMusic } from "../music/NewMusic.js";
import { Pin2151ExplorerError } from "../Pin2151ExplorerError.js";
import { findMusic, Track } from "./Track.js";
import type { TrackCatalog } from "./TrackCatalog.js";

/** The music, effects and speech of the game, by the numbers that the game asks for them with. */
export class Tracks implements Iterable<Track> {
  /** @internal */
  constructor(
    private readonly ctx: RomContext,
    private readonly catalog: TrackCatalog,
    private readonly sounds: Sounds,
    private readonly editor: MusicEditor,
  ) {}

  /** How many tracks there are. */
  public get count(): number {
    return this.catalog.entries.size;
  }

  /** The numbers of the tracks. Most games skip many numbers. */
  public get numbers(): number[] {
    return [...this.catalog.entries.keys()];
  }

  /** The numbers that new speech gets from `rom.sounds.add()`, the next one first. */
  public get unusedNumbers(): number[] {
    return this.sounds.unusedNumbers;
  }

  /** The track with the number, or null if there is none. */
  public get(number: number): Track | null {
    const entry = this.catalog.entries.get(number);
    return entry ? new Track(entry, this.ctx, this.catalog.reader, this.sounds, this.editor) : null;
  }

  /**
   * Writes new music in the game's format, without changing the ROM, to see how much space it takes
   * and that all of it can be used. The game needs to know where it can go on to other music, so
   * those places are kept from the old music, at the same distances. Throws if the track isn't
   * music, or if something in the new music can't be used.
   */
  public encode(number: number, music: NewMusic): EncodedMusic {
    return this.editor.encode(this.musicOf(number), music);
  }

  /**
   * Replaces the music with the number, and all other numbers that play the same music. Everything
   * else stays where it is, and the checksums stay right. Throws, and changes nothing, if there
   * isn't room.
   */
  public edit(number: number, music: EncodedMusic): void {
    const old = this.musicOf(number);
    if (!(music instanceof EncodedMusic) || music.music !== old) {
      throw invalidMusic("The new music must come from encode(), with the same number.");
    }
    if (!this.editor.edit(old, music)) {
      throw new Pin2151ExplorerError(
        "no-room",
        "There isn't enough empty space in the ROM for the music.",
      );
    }
    this.update();
  }

  /** Puts back the music that the ROM had when it was loaded, or all of it without a number. */
  public revert(number?: number): void {
    this.editor.revert(number === undefined ? undefined : this.musicOf(number));
    this.update();
  }

  /** @internal Makes the changes again after the files have got other sizes. */
  public applyAgain(): void {
    this.editor.applyAgain();
    this.ctx.revision++;
  }

  private update(): void {
    this.ctx.revision++;
    this.catalog.updateUses();
  }

  private musicOf(number: number): number {
    const entry = this.catalog.entries.get(number);
    const music = entry && findMusic(this.ctx, entry.command);
    if (music === undefined) throw invalidMusic("There is no music with the number.");
    return music;
  }

  /** All tracks as text, for people to read. */
  public toText(): string {
    return [...this].map((track) => track.toText()).join("\n");
  }

  public *[Symbol.iterator](): Iterator<Track> {
    for (const number of this.numbers) {
      const track = this.get(number);
      if (track) yield track;
    }
  }
}
