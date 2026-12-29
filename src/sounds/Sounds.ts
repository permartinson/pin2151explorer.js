import { at } from "../at.js";
import { Pin2151ExplorerError, undefinedIfDamaged } from "../Pin2151ExplorerError.js";
import { chipOfBank } from "../rom/banks.js";
import type { Chip } from "../rom/banks.js";
import type { Space } from "../rom/FreeSpace.js";
import type { RomChanges } from "../rom/RomChanges.js";
import type { Recording, RomContext } from "../rom/RomContext.js";
import { SpeechLists } from "../rom/SpeechLists.js";
import type { Uses } from "../tracks/findUses.js";
import type { TrackCatalog } from "../tracks/TrackCatalog.js";
import { encode, EncodedSound } from "./EncodedSound.js";
import type { SpeechOptions } from "./encodeSpeech.js";
import { newSoundAddress } from "./newSounds.js";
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
   * it can be used as a name. A sound that has been added has a number that is too high for the ROM,
   * from 0x1000000. After the files are saved and loaded again it has a real address, as the others.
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
  /** True after `edit()`, until `revert()`, and for a sound that has been added. */
  readonly isEdited: boolean;
  /** Samples per second. */
  readonly sampleRate: number;
  /** The length in seconds. */
  readonly duration: number;
  /** The numbers of the tracks that play it. */
  readonly tracks: readonly number[];
}

interface KnownSound extends OriginalSound {
  /** The number of its track, if it has been added. */
  readonly trackNumber?: number;
}

/**
 * The sampled sounds and the speech that the tracks play, in the order that their addresses had when
 * the ROM was loaded, and then those that have been added. The ROM has no names for them.
 */
export class Sounds implements Iterable<RomSound | null> {
  /** The sounds that were loaded, and then those that have been added. */
  private readonly known: KnownSound[];
  private readonly loadedCount: number;
  private readonly editor: SoundEditor;
  private readonly lists: SpeechLists;
  private indexes: ReadonlyMap<string, number> = new Map();

  /** @internal */
  constructor(
    private readonly ctx: RomContext,
    private readonly catalog: TrackCatalog,
    changes: RomChanges,
  ) {
    const all = [
      ...findSounds(ctx, catalog, "sampled", ({ samples }) => samples),
      ...findSounds(ctx, catalog, "speech", ({ phrases }) => phrases),
    ];
    this.known = all.sort((a, b) => addressOf(a.recording) - addressOf(b.recording));
    this.loadedCount = this.known.length;
    this.lists = new SpeechLists(ctx, changes);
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
    const { kind } = sound;
    const { banks } = this.ctx;
    const recording = this.recordingOf(sound);
    const { bank, start, end } = recording;
    const size = end - start;
    const sampleRate = sampleRates[kind];
    return {
      kind,
      address: addressOf(recording),
      originalAddress: sound.isNew
        ? newSoundAddress(index - this.loadedCount)
        : addressOf(sound.recording),
      chip: chipOfBank(bank) ?? "U18",
      offset: banks.has(bank) ? banks.locate(bank, start)?.offset : undefined,
      size,
      room: this.editor.roomFor(index),
      isEdited: this.editor.isEdited(index),
      sampleRate,
      duration: (size * SAMPLES_PER_BYTE[kind]) / sampleRate,
      tracks: this.tracksOf(sound),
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
    return this.encodeFor({ kind, address, room }, samples, options);
  }

  private encodeFor(
    { kind, address, room }: Pick<SoundInfo, "kind" | "address" | "room">,
    samples: Int16Array,
    options?: SpeechOptions,
  ): EncodedSound {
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

  /**
   * Makes speech for `add()`, without changing the ROM. It works as `encode()` for speech, with
   * 22,372 samples per second.
   */
  public encodeNew(samples: Int16Array, options?: SpeechOptions): EncodedSound {
    const address = newSoundAddress(this.addedCount);
    return this.encodeFor({ kind: "speech", address, room: this.largestNewRoom }, samples, options);
  }

  /**
   * Adds speech without replacing anything, and returns its index, which is always after the others.
   * It gets a track of its own: `info(index).tracks` has the number for the game to ask for. Throws,
   * and changes nothing, if there isn't room.
   */
  public add(sound: EncodedSound): number {
    if (!(sound instanceof EncodedSound) || sound.kind !== "speech") {
      throw new Pin2151ExplorerError("invalid-sound", "Only speech from encodeNew() can be added.");
    }
    const { known, lists } = this;
    const index = known.length;
    if (!lists.resize(this.addedCount + 1)) throw noRoom();
    known.push({
      kind: "speech",
      recording: { bank: 0, start: 0, end: 0, entry: 0 },
      entries: [],
      trackNumber: lists.trackNumbers[index - this.loadedCount],
      isNew: true,
    });
    this.findEntries();
    if (!this.editor.edit(index, sound.bytes)) {
      this.removeFrom(index);
      this.applyAgain();
      throw noRoom();
    }
    lists.apply();
    this.update();
    this.catalog.update();
    return index;
  }

  /** The most bytes that a sound can take that is added with `add()`. */
  public get largestNewRoom(): number {
    return this.lists.canHave(this.addedCount + 1) ? this.editor.roomFor(this.count) : 0;
  }

  /** @internal Removes all sounds that have been added. */
  public removeNew(): void {
    this.removeFrom(this.loadedCount);
    this.applyAgain();
    this.catalog.update();
  }

  /** @internal The numbers that no track has, in the order that `add()` uses them. */
  public get unusedNumbers(): number[] {
    return this.lists.trackNumbers.slice(this.addedCount);
  }

  private get addedCount(): number {
    return this.known.length - this.loadedCount;
  }

  /** Removes the sound that has been added at the index, and those after it. */
  private removeFrom(index: number): void {
    for (let i = index; i < this.known.length; i++) this.editor.remove(i);
    this.known.length = index;
    this.lists.resize(this.addedCount);
    this.findEntries();
  }

  /** The lists move when they get longer. */
  private findEntries(): void {
    this.lists.entries.forEach((entry, i) => {
      const index = this.loadedCount + i;
      this.known[index] = { ...this.known[index], entries: [entry] };
    });
  }

  /**
   * Puts back the sound that the ROM had when it was loaded, or all of them without an index. Those
   * that have been added stay, until `rom.revert()`.
   */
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

  private tracksOf({ trackNumber, entries }: KnownSound): readonly number[] {
    if (trackNumber !== undefined) return [trackNumber];
    const { recordings } = this.catalog.users;
    const numbers = entries.flatMap((entry) => recordings.get(entry) ?? []);
    return [...new Set(numbers)].sort((a, b) => a - b);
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
    this.lists.apply();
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
  const recordings = new Map<string, { recording: Recording; entries: Set<number> }>();
  for (const recording of [...catalog.entries.values()].flatMap(({ uses }) => select(uses))) {
    const key = keyOf(kind, recording);
    const known = recordings.get(key);
    if (known) known.entries.add(recording.entry);
    else recordings.set(key, { recording, entries: new Set([recording.entry]) });
  }
  return [...recordings.values()].flatMap(({ recording, entries }) => {
    const chip = ctx.banks.locate(recording.bank, recording.start)?.chip;
    const isSound = chip !== undefined && !isSilent(ctx, kind, recording);
    return isSound ? [{ kind, recording, entries: [...entries] }] : [];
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
