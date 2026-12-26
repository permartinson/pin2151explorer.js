import { at } from "../at.js";
import { findRows } from "./findRows.js";
import type { Row } from "./findRows.js";
import type { Shapes } from "./shapes.js";

/** Something that comes at several places, which never overlap. */
export interface Repeat {
  /** The tokens, as they are at the places without a shift. */
  readonly tokens: readonly number[];
  readonly places: readonly Place[];
}

export interface Place {
  readonly list: number;
  readonly start: number;
  /** How many semitones higher it is. */
  readonly shift: number;
}

interface Options {
  readonly shapes: Shapes;
  readonly sizeOf: (token: number) => number;
  /** How much is won by having something of that size in one place instead of several. */
  readonly savedBy: (size: number, count: number, shifted: number) => number;
  readonly isAllowed: (list: number, tokens: readonly number[]) => boolean;
  /** Called for each row that is chosen. */
  readonly onChosen: (tokens: readonly number[], places: readonly Place[]) => void;
}

interface Candidate extends Row {
  /** The most bytes it can save, if none of the places overlap. */
  readonly saved: number;
}

/** So that nothing worth much more can be found after the rest has been replaced. */
const LEAST_OF_BEST = 0.5;

/** Chooses the rows of tokens that save most, and that don't overlap each other. */
export function findRepeats(lists: readonly (readonly number[])[], options: Options): Repeat[] {
  const { isAllowed, savedBy, onChosen } = options;
  const text = new Text(lists, options);
  const repeats: Repeat[] = [];
  let best = 0;
  for (const row of text.findCandidates()) {
    if (row.saved < best * LEAST_OF_BEST) break;
    const free = text.freePlaces(row, isAllowed);
    const found = text.chooseKey(row, free);
    const shifted = found.places.filter(({ shift }) => shift !== 0).length;
    const actual = savedBy(text.sizeOf(row), found.places.length, shifted);
    if (found.places.length < 2 || actual <= 0 || actual < best * LEAST_OF_BEST) continue;
    best = Math.max(best, actual);
    text.take(row, found.starts);
    onChosen(found.tokens, found.places);
    repeats.push({ tokens: found.tokens, places: found.places });
  }
  return repeats;
}

/** All lists after each other, and which places in them are taken. */
class Text {
  /** Each list ends with a number that no other has, so that no row goes on into the next. */
  private readonly all: readonly number[];
  private readonly listOf: readonly number[];
  private readonly startOf: number[] = [];
  private readonly isTaken: Uint8Array;
  /** The sum of the sizes of everything before a place. */
  private readonly before: readonly number[];

  constructor(
    lists: readonly (readonly number[])[],
    private readonly options: Options,
  ) {
    this.all = lists.flatMap((list, i) => [...list, -1 - i]);
    this.listOf = lists.flatMap((list, i) => Array<number>(list.length + 1).fill(i));
    this.isTaken = new Uint8Array(this.all.length);
    const before = [0];
    this.all.forEach((token, i) => {
      if (i === 0 || this.all[i - 1] < 0) this.startOf.push(i);
      before.push(before[i] + (token < 0 ? 0 : options.sizeOf(token)));
    });
    this.before = before;
  }

  public sizeOf({ length, starts: [start] }: Row): number {
    return this.before[start + length] - this.before[start];
  }

  public tokensOf({ length }: Row, start: number): number[] {
    return this.all.slice(start, start + length);
  }

  /** The rows that are the same, and those that are the same in another key. */
  public findCandidates(): Candidate[] {
    const rows = [...findRows(this.all), ...findRows(this.intervals()).flatMap(this.withFirstNote)];
    return rows
      .map((row) => ({
        ...row,
        saved: this.options.savedBy(this.sizeOf(row), row.starts.length, 0),
      }))
      .filter(({ saved }) => saved > 0)
      .sort((a, b) => b.saved - a.saved);
  }

  /** The places in a row that nothing has taken, and that don't overlap. */
  public freePlaces(row: Row, isAllowed: Options["isAllowed"]): number[] {
    const { length, starts } = row;
    const free: number[] = [];
    for (const start of [...starts].sort((a, b) => a - b)) {
      const last = at(free, -1);
      if (last !== undefined && start < last + length) continue;
      if (this.isTaken.subarray(start, start + length).includes(1)) continue;
      // In another key the tokens can be others, with other things inside them.
      if (isAllowed(this.listOf[start], this.tokensOf(row, start))) free.push(start);
    }
    return free;
  }

  /** Lets the key that most of the places have be the one without a shift. */
  public chooseKey(row: Row, starts: readonly number[]) {
    const { shapes } = this.options;
    const { isFixed, startsWithNote } = shapes.ofRow(this.tokensOf(row, row.starts[0]));
    const heights = starts.map((start) => this.heightAt(row, start));
    const counts = new Map<number, number>();
    for (const height of heights) counts.set(height, (counts.get(height) ?? 0) + 1);
    const [common = 0] = [...counts].sort(([, a], [, b]) => b - a).map(([height]) => height);
    const isWorthIt =
      this.options.savedBy(this.sizeOf(row), 1, 1) > this.options.savedBy(this.sizeOf(row), 0, 0);
    const canShift = !isFixed && startsWithNote === true && isWorthIt;
    const chosen = starts.filter(
      (start, i) => heights[i] === common || (canShift && this.isBeforeNote(start + row.length)),
    );
    const first = chosen.find((start) => this.heightAt(row, start) === common) ?? row.starts[0];
    return {
      tokens: this.tokensOf(row, first),
      starts: chosen,
      places: chosen.map((start): Place => {
        const list = this.listOf[start];
        const shift = this.heightAt(row, start) - common;
        return { list, start: start - this.startOf[list], shift };
      }),
    };
  }

  public take({ length }: Row, starts: readonly number[]): void {
    for (const start of starts) this.isTaken.fill(1, start, start + length);
  }

  private heightAt({ length }: Row, start: number): number {
    for (let i = start; i < start + length; i++) {
      const { height } = this.options.shapes.of(this.all[i]);
      if (height !== undefined) return height;
    }
    return 0;
  }

  /**
   * The key goes back after a shifted row, and a note that is fading would be heard to do that. A
   * new note at the same moment hides it.
   */
  private isBeforeNote(position: number): boolean {
    for (let i = position; this.all[i] >= 0; i++) {
      const { startsWithNote } = this.options.shapes.of(this.all[i]);
      if (startsWithNote !== undefined) return startsWithNote;
    }
    return false;
  }

  /** Numbers for the tokens where a note only has the distance from the note before. */
  private intervals(): number[] {
    const numbers = new Map<string, number>();
    let last = 0;
    return this.all.map((token) => {
      if (token < 0) return token;
      const { key, height } = this.options.shapes.of(token);
      const text = height === undefined ? key : `${key}@${height - last}`;
      last = height ?? last;
      const known = numbers.get(text) ?? numbers.size;
      numbers.set(text, known);
      return known;
    });
  }

  /** The note before a row of intervals is a part of it too, whatever comes before that note. */
  private readonly withFirstNote = (row: Row): Row[] => {
    const groups = new Map<string, number[]>();
    for (const start of row.starts) {
      const token = start > 0 ? this.all[start - 1] : -1;
      const shape = token < 0 ? undefined : this.options.shapes.of(token);
      if (shape?.height === undefined) continue;
      groups.set(shape.key, [...(groups.get(shape.key) ?? []), start - 1]);
    }
    return [...groups.values()]
      .filter((starts) => starts.length > 1)
      .map((starts) => ({ length: row.length + 1, starts }));
  };
}
