import { FIXED_SIZE, FIXED_START } from "./banks.js";
import { findSpaceForTracks, sizeOf, subtract } from "./FreeSpace.js";
import type { Space } from "./FreeSpace.js";
import type { Patch, RomChanges } from "./RomChanges.js";
import { commandTypes, EXTRA_COMMANDS, LIST_BANK, SAMPLE_SIZE } from "./RomContext.js";
import type { RomContext } from "./RomContext.js";

/** The numbers in the lists are one byte. */
const MOST_ITEMS = 0x100;
/** The last number ends a list of phrases. */
const END_OF_SPEECH = 0xff;
const WORD_SIZE = 2;

/** Bytes for an address in U18 that the processor always sees. */
interface Block {
  readonly address: number;
  readonly bytes: readonly number[];
}

interface Placed {
  readonly blocks: readonly Block[];
  /** For each new phrase, the address of the bytes that say where it is. */
  readonly entries: readonly number[];
}

/**
 * Adds speech with numbers of its own. The game asks for a number, which gives the number of a list
 * of phrases, and the list has the number of a phrase. All three tables have to be longer for that,
 * so longer copies are put in empty space. The old ones stay, since something else can use them.
 */
export class SpeechLists {
  private readonly pointers: RomContext["speechPointers"];
  private readonly commands: readonly number[];
  private readonly lists: readonly number[];
  private readonly phrases: readonly number[];
  private placed: Placed = { blocks: [], entries: [] };

  /** Reads the tables as they were when the ROM was loaded. */
  constructor(
    private readonly ctx: RomContext,
    private readonly changes: RomChanges,
  ) {
    this.pointers = ctx.speechPointers;
    this.commands = ctx.extraCommands;
    // Some commands that no game uses point outside the table, and go on doing that
    const used = this.commands
      .filter((command) => command >> 8 === commandTypes.speech)
      .map((command) => (command & 0xff) + 1);
    this.lists = ctx.wordTable(this.pointers.speechLists, Math.max(0, ...used));
    this.phrases = ctx.wordTable(this.pointers.phrases);
  }

  /** The address of the bytes that say where each new phrase is. */
  public get entries(): readonly number[] {
    return this.placed.entries;
  }

  /** The numbers that the game can ask for new phrases with, in the order that they are used. */
  public get trackNumbers(): number[] {
    const used = this.commands.length;
    if (used === 0) return [];
    return Array.from({ length: MOST_ITEMS - used }, (_, i) => EXTRA_COMMANDS + used + i);
  }

  public canHave(count: number): boolean {
    return this.place(count) !== undefined;
  }

  /** Makes the tables long enough. Returns false, and changes nothing, if there isn't room. */
  public resize(count: number): boolean {
    const placed = this.place(count);
    if (placed) this.placed = placed;
    return placed !== undefined;
  }

  public apply(): void {
    this.changes.apply(
      "speech",
      this.placed.blocks.map(({ address, bytes }): Patch => {
        const position = this.ctx.banks.locate(LIST_BANK, address)?.offset ?? 0;
        return { chip: "U18", position, bytes };
      }),
    );
  }

  private place(count: number): Placed | undefined {
    if (count === 0) return { blocks: [], entries: [] };
    const { commands, lists, phrases, pointers } = this;
    const isFull =
      commands.length === 0 ||
      Math.max(commands.length, lists.length, phrases.length + 1) + count > MOST_ITEMS;
    if (isFull) return undefined;
    const spaces = new FreeAddresses(this.changes);
    const numbers = Array.from({ length: count }, (_, i) => i);
    const tables = [commands, lists, phrases].map((table) =>
      spaces.take((table.length + count) * WORD_SIZE),
    );
    const newLists = spaces.take(count * WORD_SIZE);
    const newEntries = spaces.take(count * SAMPLE_SIZE);
    const [commandsAt, listsAt, phrasesAt] = tables;
    if (!commandsAt || !listsAt || !phrasesAt || !newLists || !newEntries) return undefined;

    const entries = numbers.map((i) => newEntries + i * SAMPLE_SIZE);
    const newCommands = numbers.map((i) => (commandTypes.speech << 8) | (lists.length + i));
    const table = (address: number, words: readonly number[]) => ({
      address,
      bytes: words.flatMap(word),
    });
    const blocks = [
      table(commandsAt, [...commands, ...newCommands]),
      table(listsAt, [...lists, ...numbers.map((i) => newLists + i * WORD_SIZE)]),
      table(phrasesAt, [...phrases, ...entries]),
      { address: newLists, bytes: numbers.flatMap((i) => [phrases.length + i, END_OF_SPEECH]) },
      { address: pointers.lastExtraCommand, bytes: [commands.length + count - 1] },
      table(pointers.extraCommands, [commandsAt]),
      table(pointers.speechLists, [listsAt]),
      table(pointers.phrases, [phrasesAt]),
    ];
    return { blocks, entries };
  }
}

const word = (value: number) => [value >> 8, value & 0xff];

/** The empty space next to the sound program. Sounds can't be there, so it only has lists. */
class FreeAddresses {
  private spaces: Space[];
  private readonly start: number;

  constructor(changes: RomChanges) {
    const u18 = changes.original("U18");
    // The new sounds only have their entries here, and those get new places too
    const taken = changes.takenByOthers("speech", "sounds");
    this.spaces = findSpaceForTracks(u18).flatMap((free) => subtract(free, taken));
    this.start = u18.length - FIXED_SIZE;
  }

  /** Takes the end of the smallest space that is large enough, and returns its address. */
  public take(size: number): number | undefined {
    const [space] = this.spaces
      .filter((free) => sizeOf(free) >= size)
      .sort((a, b) => sizeOf(a) - sizeOf(b));
    if (!(space as Space | undefined)) return undefined;
    const start = space.end - size;
    this.spaces = this.spaces.map((free) => (free === space ? { ...free, end: start } : free));
    return FIXED_START + start - this.start;
  }
}
