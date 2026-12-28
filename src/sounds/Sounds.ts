import { at } from "../at.js";
import { Pin2151ExplorerError, undefinedIfDamaged } from "../Pin2151ExplorerError.js";
import { chipOfBank } from "../rom/banks.js";
import type { Chip } from "../rom/banks.js";
import type { Space } from "../rom/FreeSpace.js";
import type { RomChanges } from "../rom/RomChanges.js";
import type { Recording, RomContext } from "../rom/RomContext.js";
import type { Uses } from "../tracks/findUses.js";
import type { TrackCatalog } from "../tracks/TrackCatalog.js";
import { encode, EncodedSound } from "./EncodedSound.js";
import type { SpeechOptions } from "./encodeSpeech.js";
import { RomSound, sampleRates } from "./RomSound.js";
import type { SoundKind } from "./RomSound.js";
import { SoundEditor } from "./SoundEditor.js";
import type { OriginalSound } from "./SoundEditor.js";

const SAMPLES_PER_BYTE: Readonly<Record<SoundKind, number>> = { sampled: 1, speech: 8 };

/** Where a sound is, and which tracks play it. */
export interface SoundInfo {
  readonly kind: SoundKind;
  /** The bank and address. `formatAddress()` gives it as text, for example `7F:4A25`. */
  readonly address: number;
  /**
   * The address when the ROM was loaded. It is the same after `edit()`, which can move the sound, so
   * it can be used as a name.
   */
  readonly originalAddress: number;
  /** The sound ROM that holds it. */
  readonly chip: Chip;
  /** The position in that file, or undefined if the file is missing. */
  readonly offset: number | undefined;
  /** How many bytes it takes in the ROM. */
  readonly size: number;
  /**
   * How many bytes a new sound can take, in the same place or in empty space. 0 if the file is
   * missing. It gets smaller when other sounds take some of the empty space.
   */
  readonly room: number;
  /** True after `edit()`, until `revert()`. */
  readonly isEdited: boolean;
  /** Samples per second. */
  readonly sampleRate: number;
  /** The length in seconds. */
  readonly duration: number;
  /** The numbers of the tracks that play it. */
  readonly tracks: readonly number[];
}

interface KnownSound extends OriginalSound {
  readonly tracks: readonly number[];
}

/**
 * The sampled sounds and the speech that the tracks play, in the order that their addresses had when
 * the ROM was loaded. The ROM has no names for them.
 */
export class Sounds implements Iterable<RomSound | null> {
  private readonly known: readonly KnownSound[];
  private readonly editor: SoundEditor;
  private indexes: ReadonlyMap<string, number> = new Map();

  /** @internal */
  constructor(
    private readonly ctx: RomContext,
    catalog: TrackCatalog,
    changes: RomChanges,
  ) {
    const all = [
      ...findSounds(ctx, catalog, "sampled", ({ samples }) => samples),
      ...findSounds(ctx, catalog, "speech", ({ phrases }) => phrases),
    ];
    this.known = all.sort((a, b) => addressOf(a.recording) - addressOf(b.recording));
    const uses = [...catalog.entries.values()].flatMap(({ uses }) => [uses.samples, uses.phrases]);
    this.editor = new SoundEditor(ctx, changes, this.known, onlyDifferent(uses.flat()));
    this.findIndexes();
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
    const { bank, start, end } = this.recordingOf(sound);
    const bytes = undefinedIfDamaged(() => this.ctx.banks.slice(bank, start, end));
    return bytes ? new RomSound(sound.kind, addressOf({ bank, start }), bytes) : null;
  }

  /** Where the sound at the index is, and which tracks play it. Null if there is none. */
  public info(index: number): SoundInfo | null {
    const sound = this.known[index] as KnownSound | undefined;
    if (!sound) return null;
    const { kind, tracks } = sound;
    const { banks } = this.ctx;
    const recording = this.recordingOf(sound);
    const { bank, start, end } = recording;
    const size = end - start;
    const sampleRate = sampleRates[kind];
    return {
      kind,
      address: addressOf(recording),
      originalAddress: addressOf(sound.recording),
      chip: chipOfBank(bank) ?? "U18",
      offset: banks.has(bank) ? banks.locate(bank, start)?.offset : undefined,
      size,
      room: this.editor.roomFor(index),
      isEdited: this.editor.isEdited(index),
      sampleRate,
      duration: (size * SAMPLES_PER_BYTE[kind]) / sampleRate,
      tracks,
    };
  }

  /**
   * Makes a new sound for the place of the sound at the index, without changing the ROM. The
   * samples have to be mono, with as many per second as `info(index).sampleRate`, and as loud as
   * `get(index)`. The length can be any that there is room for, but most tracks go on as if it was
   * the same. Speech takes up to as long to encode as it lasts, and has options for how it is
   * done, which sampled sounds don't use. Throws if the samples can't be used, or if there isn't
   * room.
   */
  public encode(index: number, samples: Int16Array, options?: SpeechOptions): EncodedSound {
    const { kind, address, room } = this.existing(index);
    if (!(samples instanceof Int16Array) || samples.length === 0) {
      throw new Pin2151ExplorerError(
        "invalid-sound",
        "The samples must be in an Int16Array that isn't empty.",
      );
    }
    if (samples.length > room * SAMPLES_PER_BYTE[kind]) throw noRoom();
    return new EncodedSound(kind, address, encode(kind, samples, options));
  }

  /**
   * Replaces the sound at the index, for all tracks that play it. A sound that is longer than the
   * old one is put in empty space, and can end up in another file. Other sounds stay where they
   * are, and the checksums stay right. Throws, and changes nothing, if there isn't room.
   */
  public edit(index: number, sound: EncodedSound): void {
    if (!(sound instanceof EncodedSound) || sound.kind !== this.existing(index).kind) {
      throw new Pin2151ExplorerError(
        "invalid-sound",
        "The new sound must come from encode(), and be of the same kind as the old one.",
      );
    }
    if (!this.editor.edit(index, sound.bytes)) throw noRoom();
    this.update();
  }

  /** Puts back the sound that the ROM had when it was loaded, or all of them without an index. */
  public revert(index?: number): void {
    this.editor.revert(index);
    this.update();
  }

  public *[Symbol.iterator](): Iterator<RomSound | null> {
    for (let index = 0; index < this.count; index++) yield this.get(index);
  }

  /** @internal The index of a recording, or -1 if it isn't a sound. */
  public indexOf(kind: SoundKind, recording: Recording): number {
    return this.indexes.get(keyOf(kind, recording)) ?? -1;
  }

  /** @internal The address of what tells where a sampled sound is. Undefined for speech. */
  public sampledEntry(index: number): number | undefined {
    const sound = at(this.known, index);
    return sound?.kind === "sampled" ? sound.entries[0] : undefined;
  }

  /** @internal The empty space in the files, as it was when they were loaded. */
  public get emptySpace(): readonly Space[] {
    return this.editor.emptySpace;
  }

  /** Where the sound is now. */
  private recordingOf({ recording, entries }: KnownSound): Recording {
    return entries.length > 0 ? this.ctx.recordingAt(entries[0]) : recording;
  }

  private existing(index: number): SoundInfo {
    const info = this.info(index);
    if (info?.offset === undefined) {
      throw new Pin2151ExplorerError(
        "damaged",
        "There is no sound at the index, or its file is missing.",
      );
    }
    return info;
  }

  /** @internal Has to be called when the files have got other sizes, before anything is changed. */
  public measureAgain(): void {
    this.editor.measureAgain();
  }

  /** @internal Makes the changes again. */
  public applyAgain(): void {
    this.editor.apply();
    this.update();
  }

  private update(): void {
    this.ctx.revision++;
    this.findIndexes();
  }

  private findIndexes(): void {
    this.indexes = new Map(
      this.known.map((sound, index) => [keyOf(sound.kind, this.recordingOf(sound)), index]),
    );
  }
}

const noRoom = () =>
  new Pin2151ExplorerError("no-room", "There isn't enough empty space in the ROM for the sound.");

function onlyDifferent(recordings: readonly Recording[]): Recording[] {
  return [...new Map(recordings.map((recording) => [keyOf("", recording), recording])).values()];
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
  const entries = new Map<string, Set<number>>();
  const uses = catalog.tracksUsing((track) =>
    select(track).map((recording) => {
      const key = keyOf(kind, recording);
      recordings.set(key, recording);
      entries.set(key, (entries.get(key) ?? new Set()).add(recording.entry));
      return key;
    }),
  );
  return [...recordings].flatMap(([key, recording]) => {
    const chip = ctx.banks.locate(recording.bank, recording.start)?.chip;
    const isSound = chip !== undefined && !isSilent(ctx, kind, recording);
    if (!isSound) return [];
    return [
      { kind, recording, entries: [...(entries.get(key) ?? [])], tracks: uses.get(key) ?? [] },
    ];
  });
}

const addressOf = ({ bank, start }: Pick<Recording, "bank" | "start">) => bank * 0x10000 + start;

const keyOf = (kind: string, { bank, start, end }: Recording) => `${kind} ${bank} ${start} ${end}`;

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
