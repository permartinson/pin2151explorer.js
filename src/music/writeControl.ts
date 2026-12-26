import { registers } from "../synth/registers.js";
import { codes } from "./codes.js";
import type { GameCodes } from "./codes.js";
import type { NewMusic } from "./NewMusic.js";
import type { OriginalMusic } from "./OriginalMusic.js";
import { waitStep, writeSteps } from "./Step.js";
import type { Step } from "./Step.js";
import type { MusicPart, TimeGrid } from "./TimeGrid.js";
import type { ChannelCode } from "./writeChannel.js";
import { fieldsOf } from "./voices.js";

const IS_VIBRATO = 0x80;
const NEAR_TICKS = [0, -1, 1, -2, 2];

type Timeline = ReadonlyMap<number, readonly (readonly number[])[]>;

/**
 * The last channel, which has no notes. It has the places where the game can go on to other music,
 * and tells the game when the music comes to something. The tremolo and the vibrato are also put
 * here, since they are for all channels.
 */
export interface Control {
  /** The changes of the tremolo and the vibrato at each tick. */
  readonly settings: Timeline;
  /** What the game waits for at each tick. */
  readonly marks: Timeline;
  /** What to do when the music has ended, or has been played once. */
  readonly atEnd: readonly (readonly number[])[];
}

/**
 * The game waits for the marks in the old music, so the new music has all of them at the same
 * places, relative to its length.
 */
export function placeControl(
  { writes = [] }: Pick<NewMusic, "writes">,
  original: OriginalMusic,
  grid: TimeGrid,
): Control {
  const settings = new Map<number, (readonly number[])[]>();
  for (const { time, register, value } of writes) {
    add(settings, grid.toTicks(time), setRegister(register, value));
  }
  const marks = new Map<number, (readonly number[])[]>();
  const atEnd: (readonly number[])[] = [];
  for (const { tick, bytes } of original.marks) {
    if (!original.loop && tick >= original.end) atEnd.push(bytes);
    else add(marks, findMark(tick, original, grid, marks), [bytes]);
  }
  return { settings, marks, atEnd };
}

function add(
  timeline: Map<number, (readonly number[])[]>,
  tick: number,
  instructions: readonly (readonly number[])[],
) {
  timeline.set(tick, [...(timeline.get(tick) ?? []), ...instructions]);
}

/** Puts a mark exactly one loop after the same mark in the intro, so that none comes twice. */
function findMark(tick: number, original: OriginalMusic, grid: TimeGrid, known: Timeline): number {
  const moved = Math.min(grid.end - 1, moveMark(tick, original, grid));
  const { end, loopStart = end } = grid;
  const near = NEAR_TICKS.map((change) => moved + change);
  const before = near.find((other) => known.has(other - (end - loopStart)) && other < end);
  return before ?? moved;
}

/** Finds where a mark is in the new music, at the start of a step. */
function moveMark(tick: number, { loop, end }: OriginalMusic, grid: TimeGrid): number {
  const oldStart = loop?.start ?? 0;
  const newStart = loop ? (grid.loopStart ?? 0) : 0;
  if (tick < oldStart) return grid.toStep((tick / oldStart) * newStart);
  const place = (tick - oldStart) / (end - oldStart);
  return newStart + grid.toStep(place * (grid.end - newStart));
}

/** Everything that is done at each tick, in the order of time. */
export function joinTimelines({ settings, marks }: Control): Timeline {
  const timeline = new Map<number, (readonly number[])[]>();
  for (const [tick, list] of [...marks, ...settings]) add(timeline, tick, list);
  return new Map([...timeline].sort(([a], [b]) => a - b));
}

export function writeControl(
  control: Control,
  original: OriginalMusic,
  { part, game }: { part: MusicPart; game: GameCodes },
): ChannelCode {
  const { end } = part;
  // If the music ends, the game can still wait for a place after that.
  const loopStart = part.loopStart ?? (original.loop ? 0 : end);
  const values = new Map<number, string>();
  const { atEnd } = control;
  const timeline = joinTimelines(control);
  const write = (from: number, to: number) =>
    [...timeline]
      .filter(([tick]) => tick >= from && tick < to)
      .map(([tick, list]) => ({
        ...waitStep(tick),
        changes: list.filter((instruction) => isNew(instruction, values)),
      }))
      .filter(({ changes }) => changes.length > 0);
  const intro: Step[] = write(0, loopStart);
  // The loop has to work after itself too.
  values.clear();
  const loop = write(loopStart, end);
  const writeAll = (steps: readonly Step[], from: number, to: number) =>
    writeSteps(steps, { start: from, end: to, game });
  const start = original.setsTempo ? [[codes.setTempo, original.tempo]] : [];
  return {
    intro: [...start, ...writeAll(intro, 0, loopStart)],
    loop: loop.length > 0 ? [...writeAll(loop, loopStart, end), ...atEnd] : atEnd,
    isHeld: true,
  };
}

/** False for a setting that already has the value. */
function isNew(instruction: readonly number[], values: Map<number, string>): boolean {
  const [code, field] = instruction;
  if (code !== codes.setField) return true;
  const text = instruction.join();
  if (values.get(field) === text) return false;
  values.set(field, text);
  return true;
}

/** The instructions that give a register a value. */
function setRegister(register: number, value: number): number[][] {
  const isVibrato = register === registers.tremoloDepth && (value & IS_VIBRATO) !== 0;
  const fields = fieldsOf(isVibrato ? registers.vibratoDepth : register);
  return fields.map(({ number, mask }) => [codes.setField, number, value & mask]);
}
