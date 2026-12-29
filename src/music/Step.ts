import { at } from "../at.js";
import { codes, word } from "./codes.js";
import type { GameCodes } from "./codes.js";

/** What a channel does at a moment. How long it goes on depends on when the next step is. */
export interface Step {
  readonly tick: number;
  /** What to change first. */
  readonly changes: readonly (readonly number[])[];
  /** How much quieter it gets after that. */
  readonly quieter: number;
  /** True if the volume before doesn't matter, so that no fade can go on past this. */
  readonly stopsFade: boolean;
  readonly action: Action;
}

export type Action =
  | { readonly type: "note" | "tied-note"; readonly note: number }
  | { readonly type: "sample"; readonly id: number }
  | { readonly type: "rest" | "stop-sample" | "wait" };

const IS_SHORT = 0x80;
/** The program has the time as a signed number of 2 bytes, and doesn't wait at all for longer. */
const LONGEST = 0x7fff;
const SHORT = 0x100;
const waiting: Action = { type: "wait" };

export const waitStep = (tick: number): Step => ({
  tick,
  changes: [],
  quieter: 0,
  stopsFade: false,
  action: waiting,
});

interface Part {
  readonly start: number;
  readonly end: number;
  readonly game: GameCodes;
}

/**
 * Writes the instructions for the steps, up to `end`. Each instruction is an array, so that rows of
 * them that come back can be found.
 */
export function writeSteps(steps: readonly Step[], part: Part): number[][] {
  const { start, end, game } = part;
  const first = at(steps, 0)?.tick ?? end;
  const result = first > start ? writeAction(waiting, first - start) : [];
  const rests = steps.map((_, i) => restAfter(steps, i, part));
  let shortening: number | undefined;
  for (let i = 0; i < steps.length; i++) {
    const { tick, changes, quieter, action } = steps[i];
    result.push(...changes.map((change) => [...change]));
    if (quieter !== 0) result.push([codes.quieter, quieter & 0xff]);
    const rest = rests[i];
    const next = rests.slice(i + 1).find((_, j) => steps[i + 1 + j].action.type === "note");
    const isShort = rest !== undefined && (rest === shortening || rest === next);
    if (isShort && rest !== shortening) {
      result.push([game.setShortening ?? 0, rest]);
      shortening = rest;
    }
    // The rest is a part of the short note.
    if (isShort) i++;
    const length = (at(steps, i + 1)?.tick ?? end) - tick;
    result.push(...writeAction(action, length, isShort ? game.shortNote : codes.note));
  }
  return result;
}

/** How long the rest after a note is, if the two can be written together. */
function restAfter(steps: readonly Step[], i: number, { end, game }: Part): number | undefined {
  const isPossible = game.shortNote !== undefined && game.setShortening !== undefined;
  const rest = at(steps, i + 1);
  if (!isPossible || !rest || steps[i].action.type !== "note") return undefined;
  if (rest.action.type !== "rest" || rest.changes.length > 0 || rest.quieter !== 0) {
    return undefined;
  }
  const next = at(steps, i + 2)?.tick ?? end;
  const length = next - rest.tick;
  return length > 0 && length < SHORT && next - steps[i].tick <= LONGEST ? length : undefined;
}

function writeAction(action: Action, length: number, noteCode: number = codes.note): number[][] {
  if (length > LONGEST) {
    return [...writeAction(action, LONGEST), ...writeAction(waiting, length - LONGEST)];
  }
  switch (action.type) {
    case "note":
      return [writeNote(noteCode, action.note, length)];
    case "tied-note":
      return [writeNote(codes.tiedNote, action.note, length)];
    case "sample":
      return [[codes.startSample, action.id, ...word(length)]];
    case "stop-sample":
      return [[codes.stopSample, ...word(length)]];
    case "rest":
      return [length < SHORT ? [codes.shortRest, length] : [codes.rest, ...word(length)]];
    case "wait":
      return length === 0 ? [] : [[codes.wait, ...word(length)]];
  }
}

const writeNote = (code: number, note: number, length: number) =>
  length < SHORT ? [code, note | IS_SHORT, length] : [code, note, ...word(length)];
