import { undefinedIfDamaged } from "../Pin2151ExplorerError.js";
import type { Chip } from "../rom/banks.js";
import type { Recording, RomContext } from "../rom/RomContext.js";
import type { Uses } from "../tracks/findUses.js";
import type { TrackCatalog } from "../tracks/TrackCatalog.js";
import { RomSound, sampleRates } from "./RomSound.js";
import type { SoundKind } from "./RomSound.js";

const SAMPLES_PER_BYTE: Readonly<Record<SoundKind, number>> = { sampled: 1, speech: 8 };

/** Where a sound is, and which tracks play it. */
export interface SoundInfo {
  readonly kind: SoundKind;
  /** The bank and address. `formatAddress()` gives it as text, for example `7F:4A25`. */
  readonly address: number;
  /** The sound ROM that holds it. */
  readonly chip: Chip;
  /** The position in that file, or undefined if the file is missing. */
  readonly offset: number | undefined;
  /** How many bytes it takes in the ROM. */
  readonly size: number;
  /** Samples per second. */
  readonly sampleRate: number;
  /** The length in seconds. */
  readonly duration: number;
  /** The numbers of the tracks that play it. */
  readonly tracks: readonly number[];
}

interface KnownSound {
  readonly kind: SoundKind;
  readonly recording: Recording;
  readonly chip: Chip;
  readonly tracks: readonly number[];
}

/**
 * The sampled sounds and the speech that the tracks play, in the order of their addresses. The ROM
 * has no names for them.
 */
export class Sounds implements Iterable<RomSound | null> {
  private readonly known: readonly KnownSound[];
  private readonly indexes: ReadonlyMap<string, number>;

  /** @internal */
  constructor(
    private readonly ctx: RomContext,
    catalog: TrackCatalog,
  ) {
    const all = [
      ...findSounds(ctx, catalog, "sampled", ({ samples }) => samples),
      ...findSounds(ctx, catalog, "speech", ({ phrases }) => phrases),
    ];
    this.known = all.sort((a, b) => addressOf(a) - addressOf(b));
    this.indexes = new Map(
      this.known.map(({ kind, recording }, index) => [keyOf(kind, recording), index]),
    );
  }

  public get count(): number {
    return this.known.length;
  }

  /**
   * Decodes the sound at the index. Null if there is none, if it is damaged, or if it is in a file
   * that is missing.
   */
  public get(index: number): RomSound | null {
    const sound = this.known[index] as KnownSound | undefined;
    if (!sound) return null;
    const { bank, start, end } = sound.recording;
    const bytes = undefinedIfDamaged(() => this.ctx.banks.slice(bank, start, end));
    return bytes ? new RomSound(sound.kind, addressOf(sound), bytes) : null;
  }

  /** Where the sound at the index is, and which tracks play it. Null if there is none. */
  public info(index: number): SoundInfo | null {
    const sound = this.known[index] as KnownSound | undefined;
    if (!sound) return null;
    const { kind, recording, chip, tracks } = sound;
    const { banks } = this.ctx;
    const size = recording.end - recording.start;
    const sampleRate = sampleRates[kind];
    return {
      kind,
      address: addressOf(sound),
      chip,
      offset: banks.has(recording.bank)
        ? banks.locate(recording.bank, recording.start)?.offset
        : undefined,
      size,
      sampleRate,
      duration: (size * SAMPLES_PER_BYTE[kind]) / sampleRate,
      tracks,
    };
  }

  public *[Symbol.iterator](): Iterator<RomSound | null> {
    for (let index = 0; index < this.count; index++) yield this.get(index);
  }

  /** @internal The index of a recording, or -1 if it isn't a sound. */
  public indexOf(kind: SoundKind, recording: Recording): number {
    return this.indexes.get(keyOf(kind, recording)) ?? -1;
  }
}

/** Speech where every other bit is 1 is silence. */
const silentBytes = [0x55, 0xaa];

/** Leaves out places without a sound, which some tracks play to get silence. */
function findSounds(
  ctx: RomContext,
  catalog: TrackCatalog,
  kind: SoundKind,
  select: (uses: Uses) => readonly Recording[],
): KnownSound[] {
  const recordings = new Map<string, Recording>();
  const uses = catalog.tracksUsing((track) =>
    select(track).map((recording) => {
      const key = keyOf(kind, recording);
      recordings.set(key, recording);
      return key;
    }),
  );
  return [...recordings].flatMap(([key, recording]) => {
    const chip = ctx.banks.locate(recording.bank, recording.start)?.chip;
    const isSound = chip !== undefined && !isSilent(ctx, kind, recording);
    return isSound ? [{ kind, recording, chip, tracks: uses.get(key) ?? [] }] : [];
  });
}

const addressOf = ({ recording }: KnownSound) => recording.bank * 0x10000 + recording.start;

const keyOf = (kind: SoundKind, { bank, start, end }: Recording) =>
  `${kind} ${bank} ${start} ${end}`;

function isSilent(
  { banks }: RomContext,
  kind: SoundKind,
  { bank, start, end }: Recording,
): boolean {
  if (end <= start) return true;
  if (kind === "sampled") return false;
  const bytes = undefinedIfDamaged(() => banks.slice(bank, start, end));
  return bytes?.every((byte) => silentBytes.includes(byte)) ?? false;
}
