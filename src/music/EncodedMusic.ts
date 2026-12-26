import { sizeOfBlocks } from "./layout.js";
import type { Block } from "./layout.js";

/**
 * New music in the game's own format, ready for `rom.tracks.edit()`. It can be stored: a new one from
 * the same `music`, `blocks` and `keptChannels` is the same, for the same ROM.
 */
export class EncodedMusic {
  /** How many bytes it takes. */
  public readonly size: number;

  constructor(
    /** The number of the music in the ROM that it was made for. */
    public readonly music: number,
    /** What to put in the ROM. */
    public readonly blocks: readonly Block[],
    /** The channels that are where they were. */
    public readonly keptChannels: ReadonlySet<number>,
  ) {
    this.size = sizeOfBlocks(blocks);
  }
}
