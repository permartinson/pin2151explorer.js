import type { Code, Instruction, InstructionReader } from "./instructions.js";
import { undefinedIfDamaged } from "../Pin2151ExplorerError.js";

const lastCodes: ReadonlySet<Code> = new Set<Code>([
  "end",
  "end-effect",
  "end-sampled-effect",
  "command-and-end",
  "unknown",
]);

/** An instruction in a track, and where it is. */
export interface Visit {
  readonly bank: number;
  readonly position: number;
  readonly instruction: Instruction;
  /** How many calls it is inside. */
  readonly calls: number;
}

interface Path {
  readonly bank: number;
  readonly position: number;
  /** The passes of the loops that it is in. */
  readonly loops: readonly number[];
  readonly calls: number;
}

/** What has been read, with the ways that each place was come to. */
export type Visited = Map<number, Set<string>>;

/**
 * Reads all instructions that a voice can come to, without playing it. Skips those that are in
 * `visited`, and adds the others to it. What comes after an instruction can depend on how the voice
 * came there, so some are followed more than once, but `visit` gets each of them only once.
 */
export function walk(
  reader: InstructionReader,
  start: Pick<Path, "bank" | "position">,
  visited: Visited,
  visit: (visit: Visit) => void,
): void {
  const paths: Path[] = [{ ...start, loops: [], calls: 0 }];
  for (let path = paths.pop(); path; path = paths.pop()) {
    const current = path;
    const more = undefinedIfDamaged(() => followPath(reader, current, visited, visit));
    if (more) paths.push(...more);
  }
}

/** Follows a path until it ends, or comes to something known. Returns the paths from it. */
function followPath(
  reader: InstructionReader,
  { bank, position, loops, calls }: Path,
  visited: Visited,
  visit: (visit: Visit) => void,
): Path[] {
  const others: Path[] = [];
  let next = position;
  let passes = loops;
  for (;;) {
    const instruction = reader.read(bank, next);
    const place = (bank << 16) | next;
    const isKnown = visited.has(place);
    if (!addWay(visited, place, wayTo(calls, passes))) return others;
    if (!isKnown) visit({ bank, position: next, instruction, calls });
    const [first, second] = instruction.operands;
    next = instruction.next;
    switch (instruction.code) {
      case "jump":
        next = first;
        break;
      case "jump-to-bank":
        return [...others, { bank: first, position: second, loops: passes, calls }];
      case "call":
        others.push({ bank, position: first, loops: passes, calls: calls + 1 });
        break;
      case "loop-start":
        passes = [...passes, first];
        break;
      case "loop-start-at":
        passes = [...passes, second];
        // Later passes can start with something else than the first.
        others.push({ bank, position: first, loops: passes, calls });
        break;
      case "loop-end":
        if (passes[passes.length - 1] === 0) return others;
        passes = passes.slice(0, -1);
        break;
      case "return":
        // Without a call to return from, the program goes on with what comes next.
        if (calls > 0) return others;
        break;
      default:
        if (lastCodes.has(instruction.code)) return others;
    }
  }
}

/** Whether a return and the end of a loop go back, or go on with what comes next. */
const wayTo = (calls: number, passes: readonly number[]) =>
  `${calls > 0} ${passes[passes.length - 1] === 0}`;

/** Returns false if the place has been come to in the same way before. */
function addWay(visited: Visited, place: number, way: string): boolean {
  const ways = visited.get(place) ?? new Set();
  if (ways.has(way)) return false;
  visited.set(place, ways.add(way));
  return true;
}
