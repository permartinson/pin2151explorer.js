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

/** The numbers of the tracks that use each instrument, and each recording by its entry. */
interface Users {
  readonly instruments: ReadonlyMap<number, readonly number[]>;
  readonly recordings: ReadonlyMap<number, readonly number[]>;
}

/** All tracks of a game, and what they use. The ROM has no lists of sounds or instruments. */
export class TrackCatalog {
  private readonly known = new Map<number, CatalogEntry>();
  private knownUsers: Users | undefined;
  public readonly reader: InstructionReader;

  constructor(private readonly ctx: RomContext) {
    this.reader = new InstructionReader(ctx);
    this.update();
  }

  public get entries(): ReadonlyMap<number, CatalogEntry> {
    return this.known;
  }

  /** Finds the tracks that are new, and removes those that aren't there any more. */
  public update(): void {
    const { ctx, known } = this;
    const commands = ctx.readCommands();
    this.knownUsers = undefined;
    for (const number of known.keys()) if (!commands.has(number)) known.delete(number);
    for (const [number, command] of commands) {
      if (known.has(number)) continue;
      const kind = trackKinds[command.type];
      if (!kind) continue;
      const uses = new UseFinder(ctx, this.reader).find(command);
      // Some numbers don't lead to anything, most often because the game never uses them.
      const isEmpty =
        uses.samples.length === 0 && uses.phrases.length === 0 && uses.instruments.length === 0;
      if (!isEmpty) known.set(number, { number, command, kind, uses });
    }
  }

  /** Reads what the tracks use again, after some of the music has been replaced. */
  public updateUses(): void {
    const { ctx, known, reader } = this;
    this.knownUsers = undefined;
    for (const [number, entry] of known) {
      if (entry.kind === "speech") continue;
      known.set(number, { ...entry, uses: new UseFinder(ctx, reader).find(entry.command) });
    }
  }

  /** The numbers of the tracks that use something now. */
  public get users(): Users {
    this.knownUsers ??= {
      instruments: this.tracksUsing(({ instruments }) => instruments),
      recordings: this.tracksUsing(({ samples, phrases }) =>
        [...samples, ...phrases].map(({ entry }) => entry),
      ),
    };
    return this.knownUsers;
  }

  private tracksUsing<T>(select: (uses: Uses) => readonly T[]): Map<T, number[]> {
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
