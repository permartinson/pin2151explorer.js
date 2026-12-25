import { undefinedIfDamaged } from "../Pin2151ExplorerError.js";
import type { RomContext } from "../rom/RomContext.js";
import type { TrackCatalog } from "../tracks/TrackCatalog.js";

const OPERATOR_COUNT = 4;
const FIRST_OPERATOR_BYTE = 2;
/** The registers have the operators in this order, but the algorithms number them M1, C1, M2, C2. */
const operatorOrder = [0, 2, 1, 3];

/** One of the four oscillators of an instrument, with the names that FM editors use. */
export interface Operator {
  /** The frequency, as a multiple of the note's: 0 is half of it. */
  readonly multiple: number;
  /** Fine tuning, 0 to 7: 1-3 are higher, and 5-7 lower. */
  readonly detune: number;
  /** Coarse tuning, 0 to 3. */
  readonly detune2: number;
  /** How much it is lowered, from 0 (loudest) to 127. */
  readonly totalLevel: number;
  readonly keyScale: number;
  readonly attackRate: number;
  readonly decayRate: number;
  readonly sustainRate: number;
  readonly sustainLevel: number;
  readonly releaseRate: number;
  readonly hasTremolo: boolean;
}

/** The settings of the YM2151 for one of the sounds that it makes. */
export interface Instrument {
  /** The number that the tracks use for it. */
  readonly number: number;
  /** How the operators are connected, 0 to 7. */
  readonly algorithm: number;
  /** How much the first operator changes itself, 0 to 7. */
  readonly feedback: number;
  /** How much the channel follows the vibrato, 0 to 7. */
  readonly vibratoSensitivity: number;
  /** The same for the tremolo, 0 to 3. */
  readonly tremoloSensitivity: number;
  /** In the order M1, C1, M2, C2. */
  readonly operators: readonly Operator[];
  /** The numbers of the tracks that use it. */
  readonly tracks: readonly number[];
  /** The 26 bytes in the ROM, which are written to registers 20, 38, 40, 48 ... F8. */
  readonly bytes: Uint8Array;
}

/** The instruments that the tracks use. The ROM has no list of them, and no names. */
export class Instruments implements Iterable<Instrument> {
  private readonly tracksOf: ReadonlyMap<number, readonly number[]>;

  /** @internal */
  constructor(
    private readonly ctx: RomContext,
    catalog: TrackCatalog,
  ) {
    this.tracksOf = catalog.tracksUsing(({ instruments }) => instruments);
  }

  /** How many instruments there are. */
  public get count(): number {
    return this.tracksOf.size;
  }

  /** The numbers of the instruments. */
  public get numbers(): number[] {
    return [...this.tracksOf.keys()].sort((a, b) => a - b);
  }

  /** The instrument with the number, or null if no track uses it. */
  public get(number: number): Instrument | null {
    const tracks = this.tracksOf.get(number);
    const bytes = tracks && undefinedIfDamaged(() => this.ctx.instrument(number));
    return bytes ? readInstrument(number, bytes, tracks) : null;
  }

  public *[Symbol.iterator](): Iterator<Instrument> {
    for (const number of this.numbers) {
      const instrument = this.get(number);
      if (instrument) yield instrument;
    }
  }
}

function readInstrument(number: number, bytes: Uint8Array, tracks: readonly number[]): Instrument {
  const [connection, sensitivity] = bytes;
  return {
    number,
    algorithm: connection & 7,
    feedback: (connection >> 3) & 7,
    vibratoSensitivity: (sensitivity >> 4) & 7,
    tremoloSensitivity: sensitivity & 3,
    operators: operatorOrder.map((index) => readOperator(bytes, index)),
    tracks,
    bytes,
  };
}

function readOperator(bytes: Uint8Array, index: number): Operator {
  const [tuning, level, attack, decay, sustain, release] = Array.from(
    { length: 6 },
    (_, kind) => bytes[FIRST_OPERATOR_BYTE + kind * OPERATOR_COUNT + index],
  );
  return {
    multiple: tuning & 0xf,
    detune: (tuning >> 4) & 7,
    detune2: sustain >> 6,
    totalLevel: level & 0x7f,
    keyScale: attack >> 6,
    attackRate: attack & 0x1f,
    decayRate: decay & 0x1f,
    sustainRate: sustain & 0x1f,
    sustainLevel: release >> 4,
    releaseRate: release & 0xf,
    hasTremolo: (decay & 0x80) !== 0,
  };
}
