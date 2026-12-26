import { undefinedIfDamaged } from "../Pin2151ExplorerError.js";
import { commandTypes, LIST_BANK, MUSIC_CHANNELS } from "../rom/RomContext.js";
import type { RomContext } from "../rom/RomContext.js";
import type { InstructionReader } from "../tracks/instructions.js";
import { walk } from "../tracks/walk.js";
import type { Visited } from "../tracks/walk.js";

/** Which addresses in the list bank each piece of music uses, and what the others do. */
export interface Owners {
  /** The addresses that only the music uses, by its number, in order. */
  readonly ownAddresses: ReadonlyMap<number, readonly number[]>;
  /** The most calls that are inside each other in any track. Some programs can't have more. */
  readonly mostCalls: number;
}

const SHARED = -1;
const EFFECT = -2;

/** Goes through everything that the game can play, to find what is used only once. */
export function findOwners(ctx: RomContext, reader: InstructionReader): Owners {
  return new OwnerFinder(ctx, reader).find();
}

class OwnerFinder {
  private readonly owners = new Map<number, number>();
  private readonly music = new Set<number>();
  private readonly effects = new Set<number>();
  /** The places where waiting music and effects can start: their number and variant. */
  private readonly musicPlaces = new Map<string, readonly number[]>();
  private readonly effectPlaces = new Map<string, readonly number[]>();
  private mostCalls = 0;

  constructor(
    private readonly ctx: RomContext,
    private readonly reader: InstructionReader,
  ) {}

  public find(): Owners {
    const commands = [...this.ctx.readCommands().values()];
    const valuesOf = (wanted: number) =>
      commands.flatMap(({ type, value }) => (type === wanted ? [value] : []));
    valuesOf(commandTypes.music).forEach((number) => this.addMusic(number));
    valuesOf(commandTypes.effect).forEach((number) => this.addEffect(number));
    valuesOf(commandTypes.waitingEffect).forEach((number) => this.addEffect(number - 1));
    const waitingMusic = valuesOf(commandTypes.waitingMusic);
    const waitingEffects = valuesOf(commandTypes.waitingEffectFromList);
    this.musicPlaces.set("0,0", [0, 0]);
    // Music from the lists can have more places.
    for (let known = -1; known !== this.musicPlaces.size + this.effectPlaces.size;) {
      known = this.musicPlaces.size + this.effectPlaces.size;
      for (const [place, variant] of [...this.musicPlaces.values()]) {
        for (const number of waitingMusic) {
          this.try(() => this.addMusic(this.ctx.waitingMusic(place, variant, number - 1)));
        }
      }
      for (const [place, variant] of [...this.effectPlaces.values()]) {
        for (const number of waitingEffects) {
          this.try(() => this.addEffect(this.ctx.waitingEffect(place, variant, number - 1)));
        }
      }
    }
    const { mostCalls } = this;
    return {
      ownAddresses: this.ownAddresses(),
      mostCalls: this.ctx.program.hasNestedCalls ? mostCalls : Math.min(mostCalls, 1),
    };
  }

  private ownAddresses(): Map<number, number[]> {
    const own = new Map<number, number[]>([...this.music].map((number) => [number, []]));
    for (const [address, owner] of this.owners) own.get(owner)?.push(address);
    for (const addresses of own.values()) addresses.sort((a, b) => a - b);
    return own;
  }

  private addMusic(number: number) {
    if (this.music.has(number)) return;
    this.music.add(number);
    this.try(() => {
      const list = this.ctx.banks.readWord(LIST_BANK, this.ctx.musicEntry(number));
      this.addVoices(number, this.ctx.musicVoices(number));
      this.own(number, LIST_BANK, list, list + 2 * MUSIC_CHANNELS);
    });
  }

  private addEffect(number: number) {
    if (this.effects.has(number)) return;
    this.effects.add(number);
    this.try(() => this.addVoices(EFFECT, this.ctx.effectVoices(number)));
  }

  private addVoices(owner: number, voices: readonly { readonly position: number }[]) {
    const visited: Visited = new Map();
    for (const { position } of voices) {
      walk(this.reader, { bank: LIST_BANK, position }, visited, (visit) => {
        const { bank, instruction, calls } = visit;
        const { code, operands, next } = instruction;
        this.own(owner, bank, visit.position, next);
        this.mostCalls = Math.max(this.mostCalls, calls);
        const [place, variant] = operands;
        // FF is for the variant that was chosen before.
        if (code === "place-for-waiting-music") {
          this.musicPlaces.set(operands.join(), [place, variant === 0xff ? 0 : variant]);
        } else if (code === "place-for-waiting-effect") {
          this.effectPlaces.set(operands.join(), [place, variant]);
        }
      });
    }
  }

  private own(owner: number, bank: number, start: number, end: number) {
    if (bank !== LIST_BANK) return;
    for (let address = start; address < end; address++) {
      const known = this.owners.get(address);
      this.owners.set(address, known === undefined || known === owner ? owner : SHARED);
    }
  }

  private try(action: () => void) {
    undefinedIfDamaged(action);
  }
}
