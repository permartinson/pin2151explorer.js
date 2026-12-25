import { commandTypes } from "../rom/RomContext.js";
import type { Command, RomContext } from "../rom/RomContext.js";
import { UseFinder } from "./findUses.js";
import type { Uses } from "./findUses.js";
import { InstructionReader } from "./instructions.js";

/** `music` goes on in the background, `effect` is played over it, and `speech` is only speech. */
export type TrackKind = "music" | "effect" | "speech";

/** The other types don't play anything themselves: they stop something, or prepare an effect. */
const trackKinds: Readonly<Record<number, TrackKind | undefined>> = {
  [commandTypes.music]: "music",
  [commandTypes.waitingMusic]: "music",
  [commandTypes.effect]: "effect",
  [commandTypes.speech]: "speech",
};

export interface CatalogEntry {
  readonly number: number;
  readonly command: Command;
  readonly kind: TrackKind;
  readonly uses: Uses;
}

/** All tracks of a game, and what they use. The ROM has no lists of sounds or instruments. */
export class TrackCatalog {
  public readonly entries: ReadonlyMap<number, CatalogEntry>;
  public readonly reader: InstructionReader;

  constructor(ctx: RomContext) {
    this.reader = new InstructionReader(ctx);
    const entries = new Map<number, CatalogEntry>();
    for (const [number, command] of ctx.readCommands()) {
      const kind = trackKinds[command.type];
      if (!kind) continue;
      const uses = new UseFinder(ctx, this.reader).find(command);
      // Some numbers don't lead to anything, most often because the game never uses them.
      const isEmpty =
        uses.samples.length === 0 && uses.phrases.length === 0 && uses.instruments.length === 0;
      if (!isEmpty) entries.set(number, { number, command, kind, uses });
    }
    this.entries = entries;
  }

  /** The numbers of the tracks that use each of something. */
  public tracksUsing<T>(select: (uses: Uses) => readonly T[]): Map<T, number[]> {
    const tracks = new Map<T, number[]>();
    for (const { number, uses } of this.entries.values()) {
      for (const used of new Set(select(uses))) {
        const numbers = tracks.get(used);
        if (numbers) numbers.push(number);
        else tracks.set(used, [number]);
      }
    }
    return tracks;
  }
}
