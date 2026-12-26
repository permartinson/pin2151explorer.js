import { at } from "../at.js";
import { undefinedIfDamaged } from "../Pin2151ExplorerError.js";
import { SAMPLES_PER_INTERRUPT } from "../player/Board.js";
import type { Loop } from "../player/Voice.js";
import { commandTypes, LIST_BANK } from "../rom/RomContext.js";
import type { RomContext } from "../rom/RomContext.js";
import { SAMPLE_RATE } from "../time.js";
import { START_DELAY } from "./TimeGrid.js";
import type { MusicPart } from "./TimeGrid.js";
import { followTrack } from "../tracks/followTrack.js";
import type { Code, Instruction, InstructionReader } from "../tracks/instructions.js";

const CONTROL_CHANNEL = 9;
/** A channel that does more than this has no end. */
const MAX_INSTRUCTIONS = 100_000;
/** More than 10 minutes with the fastest tempo that the games have. */
const MAX_TICKS = 1_000_000;

const waitCodes: ReadonlySet<Code> = new Set<Code>(["wait", "rest", "short-rest"]);
const endCodes: ReadonlySet<Code> = new Set<Code>(["command-and-end", "end", "unknown"]);

/** The instructions that the game needs, and that aren't a part of how the music sounds. */
const markCodes: ReadonlySet<Code> = new Set<Code>([
  "place-for-waiting-music",
  "place-for-waiting-effect",
  "place-for-waiting-command",
  "tell-game",
  "command",
  "command-and-end",
]);

/** An instruction that the new music needs to have too. */
export interface Mark {
  readonly tick: number;
  readonly bytes: readonly number[];
}

/** What new music has to know about the music that it replaces. */
export interface OriginalMusic {
  readonly tempo: number;
  /** False if the music goes on with the tempo that there is. */
  readonly setsTempo: boolean;
  /** In seconds. */
  readonly tickDuration: number;
  /** Where the part that repeats starts, in ticks. It ends at `end`. */
  readonly loop: { readonly start: number } | undefined;
  readonly end: number;
  /** True if it starts other music at its end. */
  readonly startsOther: boolean;
  readonly marks: readonly Mark[];
}

export function readOriginal(
  ctx: RomContext,
  reader: InstructionReader,
  number: number,
): OriginalMusic {
  const voice = ctx.musicVoices(number).find(({ channel }) => channel === CONTROL_CHANNEL);
  const position = voice?.position ?? 0;
  const steps = undefinedIfDamaged(() => readControl(ctx, reader, position)) ?? [];
  const tempos = steps.filter(({ code }) => code === "set-tempo");
  const tempo = at(tempos, -1)?.bytes[1] ?? ctx.program.tempo;
  const command = { type: commandTypes.music, value: number };
  const { loopTicks, end, nextMusic } = followTrack(ctx, reader, command);
  const samplesPerTick = (tempo || 0x100) * SAMPLES_PER_INTERRUPT;
  const ticks = loopTicks ?? { start: undefined, end: Math.round(end / samplesPerTick) };
  // The music that it starts at its end isn't a part of it.
  const range = nextMusic ? { start: undefined, end: nextMusic.tick } : ticks;
  const own: MusicPart = {
    loopStart: range.start && Math.max(0, range.start - START_DELAY),
    end: Math.max(1, range.end - START_DELAY),
  };
  return {
    tempo,
    setsTempo: tempos.length > 0,
    tickDuration: samplesPerTick / SAMPLE_RATE,
    loop: own.loopStart === undefined ? undefined : { start: Math.min(own.end - 1, own.loopStart) },
    end: own.end,
    startsOther: nextMusic !== undefined,
    // What comes when the loop ends is the start of it, one more time.
    marks: steps.filter(
      ({ code, tick }) =>
        markCodes.has(code) && (own.loopStart === undefined ? tick <= own.end : tick < own.end),
    ),
  };
}

interface ControlStep extends Mark {
  readonly code: Code;
}

/** Goes through the control channel until it ends, or for as long as anything can take. */
function readControl(ctx: RomContext, reader: InstructionReader, start: number): ControlStep[] {
  const steps: ControlStep[] = [];
  const place: Place = { bank: LIST_BANK, position: start, calls: [], loops: [] };
  let tick = 0;
  for (let i = 0; i < MAX_INSTRUCTIONS && tick < MAX_TICKS; i++) {
    const { bank, position } = place;
    const instruction = reader.read(bank, position);
    const { code, operands } = instruction;
    steps.push({ tick, code, bytes: bytesOf(ctx, bank, position, instruction) });
    if (waitCodes.has(code)) tick += operands[0];
    if (endCodes.has(code)) break;
    goOn(place, instruction);
  }
  return steps;
}

interface Place {
  bank: number;
  position: number;
  readonly calls: number[];
  readonly loops: Loop[];
}

/** Moves to the instruction that comes after this one. */
function goOn(place: Place, { code, operands: [first, second], next }: Instruction): void {
  const { calls, loops } = place;
  place.position = next;
  switch (code) {
    case "loop-start":
      loops.push({ position: next, passes: first });
      break;
    case "loop-start-at":
      loops.push({ position: first, passes: second });
      break;
    case "loop-end":
      place.position = nextPass(loops) ?? next;
      break;
    case "call":
      calls.push(next);
      place.position = first;
      break;
    case "return":
      place.position = calls.pop() ?? next;
      break;
    case "jump":
      place.position = first;
      break;
    case "jump-to-bank":
      place.bank = first;
      place.position = second;
      break;
  }
}

function nextPass(loops: Loop[]): number | undefined {
  const loop = at(loops, -1);
  if (!loop) return undefined;
  if (loop.passes === 1) {
    loops.pop();
    return undefined;
  }
  if (loop.passes > 1) loop.passes--;
  return loop.position;
}

const bytesOf = (
  { banks }: RomContext,
  bank: number,
  position: number,
  { next }: Instruction,
): number[] =>
  Array.from({ length: next - position }, (_, i) => banks.readByte(bank, position + i));
