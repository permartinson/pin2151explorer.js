import { at } from "../at.js";
import { BANK_START, FIXED_START } from "../rom/banks.js";
import { findSpaceForTracks, partOf, subtract } from "../rom/FreeSpace.js";
import type { Space } from "../rom/FreeSpace.js";
import type { Patch, RomChanges } from "../rom/RomChanges.js";
import { Banks } from "../rom/banks.js";
import { LIST_BANK, MUSIC_CHANNELS, RomContext } from "../rom/RomContext.js";
import type { Instruments } from "../instruments/Instruments.js";
import type { Sounds } from "../sounds/Sounds.js";
import { InstructionReader } from "../tracks/instructions.js";
import { walk } from "../tracks/walk.js";
import type { Visited } from "../tracks/walk.js";
import type { VoiceStart } from "../rom/RomContext.js";
import { findGameCodes } from "./codes.js";
import { channelLabel, encodeMusic, keptChannels } from "./encodeMusic.js";
import type { MusicContext } from "./encodeMusic.js";
import { EncodedMusic } from "./EncodedMusic.js";
import { findOwners } from "./findOwners.js";
import type { Owners } from "./findOwners.js";
import { placeBlocks, roomIn } from "./layout.js";
import type { Block, PlacedBytes, Range } from "./layout.js";
import { checkMusic, invalidMusic } from "./NewMusic.js";
import type { NewMusic } from "./NewMusic.js";
import { readOriginal } from "./OriginalMusic.js";
import type { OriginalMusic } from "./OriginalMusic.js";

/** Shorter ranges would be used mostly for jumps. */
const MIN_RANGE = 8;
const LIST = "list";

/** What the editor knows about the game as it was when it was loaded. */
interface OriginalGame {
  readonly ctx: RomContext;
  readonly reader: InstructionReader;
  readonly owners: Owners;
}

/**
 * Puts new music in the ROM, in the bytes that only the old music used and in the empty space next
 * to the lists. No other music is moved.
 */
export class MusicEditor {
  private readonly edits = new Map<number, readonly PlacedBytes[]>();
  private readonly known = new Map<number, OriginalMusic>();
  private knownGame: OriginalGame | undefined;
  /** Those that the tracks used when the ROM was loaded. New music never replaces them. */
  private readonly romInstruments: ReadonlyMap<number, Uint8Array>;

  constructor(
    private readonly ctx: RomContext,
    private readonly changes: RomChanges,
    private readonly sounds: Sounds,
    instruments: Instruments,
  ) {
    this.romInstruments = new Map([...instruments].map(({ number, bytes }) => [number, bytes]));
  }

  public isEdited(number: number): boolean {
    return this.edits.has(number);
  }

  /** How many bytes new music can take. A few more are needed if it has to be split. */
  public roomFor(number: number): number {
    return roomIn(this.rangesFor(number));
  }

  public encode(number: number, music: NewMusic): EncodedMusic {
    checkMusic(music);
    const { ctx, reader, owners } = this.game;
    const original = this.known.get(number) ?? readOriginal(ctx, reader, number);
    this.known.set(number, original);
    const context: MusicContext = {
      ctx,
      game: findGameCodes(reader),
      mostCalls: owners.mostCalls,
      romInstruments: this.romInstruments,
      idOfSound: (sound) => {
        const entry = this.sounds.sampledEntry(sound);
        if (entry === undefined) throw invalidMusic("Music can only play sampled sounds.");
        return ctx.sampleId(entry);
      },
    };
    const blocks = [listBlock, ...encodeMusic(music, original, context)];
    return new EncodedMusic(number, blocks, keptChannels(music));
  }

  /** Returns false, and changes nothing, if there isn't room. */
  public edit(number: number, { blocks, keptChannels: kept }: EncodedMusic): boolean {
    const { ctx, reader } = this.game;
    const voices = ctx.musicVoices(number).filter(({ channel }) => kept.has(channel));
    const labels = new Map(
      voices.map(({ channel, position }) => [channelLabel(channel), position]),
    );
    const result = placeBlocks(blocks, this.rangesFor(number, addressesOf(reader, voices)), labels);
    if (!result) return false;
    const list = result.labels.get(LIST) ?? 0;
    const pointer = { address: this.ctx.musicEntry(number), bytes: [list >> 8, list & 0xff] };
    this.edits.set(number, [...result.placed, pointer]);
    this.apply();
    return true;
  }

  public revert(number?: number): void {
    if (number === undefined) this.edits.clear();
    else this.edits.delete(number);
    this.apply();
  }

  /** Makes the changes again after the files have got other sizes. */
  public applyAgain(): void {
    this.knownGame = undefined;
    this.apply();
  }

  private get game(): OriginalGame {
    if (!this.knownGame) {
      const { files } = this.ctx.banks;
      const originals = [...files.keys()].map(
        (chip) => [chip, this.changes.original(chip)] as const,
      );
      const ctx = new RomContext(new Banks(new Map(originals)), this.ctx.program);
      const reader = new InstructionReader(ctx);
      this.knownGame = { ctx, reader, owners: findOwners(ctx, reader) };
    }
    return this.knownGame;
  }

  /** Where new music can be put, without what the channels that are kept use. */
  private rangesFor(number: number, kept: ReadonlySet<number> = new Set()): Range[] {
    const addresses = this.game.owners.ownAddresses.get(number) ?? [];
    const own = joinAddresses(addresses.filter((address) => !kept.has(address)));
    const others = [...this.edits].flatMap(([other, placed]) => (other === number ? [] : placed));
    const taken = [
      ...others.map(({ address, bytes }) =>
        this.toSpace({ start: address, end: address + bytes.length }),
      ),
      ...this.changes.takenByOthers("music"),
    ];
    return [...own.map((range) => this.toSpace(range)), ...this.emptySpace]
      .flatMap((space) => subtract(space, taken))
      .map(({ start, end }) => ({ start: this.addressOf(start), end: this.addressOf(end) }))
      .filter(({ start, end }) => end - start >= MIN_RANGE);
  }

  /** The empty space that the processor can see together with the lists. */
  private get emptySpace(): Space[] {
    const lists = this.positionOf(BANK_START);
    const inBank = this.sounds.emptySpace.filter(
      ({ chip, start }) => chip === "U18" && partOf(start) === lists,
    );
    return [...inBank, ...findSpaceForTracks(this.changes.original("U18"))];
  }

  private toSpace({ start, end }: Range): Space {
    const position = this.positionOf(start);
    return { chip: "U18", start: position, end: position + end - start };
  }

  /** The position in U18 for an address in the list bank or after it. */
  private positionOf(address: number): number {
    return this.ctx.banks.locate(LIST_BANK, address)?.offset ?? 0;
  }

  private addressOf(position: number): number {
    const lists = this.positionOf(BANK_START);
    const isInBank = position >= lists && position < lists + FIXED_START - BANK_START;
    return isInBank
      ? position - lists + BANK_START
      : position - this.positionOf(FIXED_START) + FIXED_START;
  }

  private apply(): void {
    const patches = [...this.edits.values()].flat().map(({ address, bytes }): Patch => ({
      chip: "U18",
      position: this.positionOf(address),
      bytes,
    }));
    this.changes.apply("music", patches);
  }
}

/** The list with the address of each channel. */
const listBlock: Block = {
  chunks: [
    { label: LIST },
    {
      bytes: [],
      targets: Array.from({ length: MUSIC_CHANNELS }, (_, i) => channelLabel(i)),
    },
  ],
};

/** All addresses in the list bank that the voices use. */
function addressesOf(reader: InstructionReader, voices: readonly VoiceStart[]): Set<number> {
  const addresses = new Set<number>();
  const visited: Visited = new Map();
  for (const { position } of voices) {
    walk(reader, { bank: LIST_BANK, position }, visited, ({ bank, position, instruction }) => {
      if (bank !== LIST_BANK) return;
      for (let address = position; address < instruction.next; address++) addresses.add(address);
    });
  }
  return addresses;
}

/** Makes ranges of addresses that come after each other. The last byte of a bank is a checksum. */
function joinAddresses(addresses: readonly number[]): Range[] {
  const ranges: { start: number; end: number }[] = [];
  for (const address of addresses) {
    if (address === FIXED_START - 1) continue;
    const last = at(ranges, -1);
    if (last?.end === address) last.end++;
    else ranges.push({ start: address, end: address + 1 });
  }
  return ranges;
}
