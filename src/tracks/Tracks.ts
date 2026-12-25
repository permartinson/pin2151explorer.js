import type { RomContext } from "../rom/RomContext.js";
import type { Sounds } from "../sounds/Sounds.js";
import { Track } from "./Track.js";
import type { TrackCatalog } from "./TrackCatalog.js";

/** The music, effects and speech of the game, by the numbers that the game asks for them with. */
export class Tracks implements Iterable<Track> {
  /** @internal */
  constructor(
    private readonly ctx: RomContext,
    private readonly catalog: TrackCatalog,
    private readonly sounds: Sounds,
  ) {}

  /** How many tracks there are. */
  public get count(): number {
    return this.catalog.entries.size;
  }

  /** The numbers of the tracks. Most games skip many numbers. */
  public get numbers(): number[] {
    return [...this.catalog.entries.keys()];
  }

  /** The track with the number, or null if there is none. */
  public get(number: number): Track | null {
    const entry = this.catalog.entries.get(number);
    return entry ? new Track(entry, this.ctx, this.catalog.reader, this.sounds) : null;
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
