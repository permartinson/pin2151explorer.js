import { undefinedIfDamaged } from "../Pin2151ExplorerError.js";
import { commandTypes, LIST_BANK } from "../rom/RomContext.js";
import type { Command, Recording, RomContext } from "../rom/RomContext.js";
import type { Code, Instruction, InstructionReader } from "./instructions.js";

const END_OF_SPEECH = 0xff;
const lastCodes: ReadonlySet<Code> = new Set<Code>([
  "return",
  "end",
  "end-effect",
  "end-sampled-effect",
  "command-and-end",
  "unknown",
]);

/** What a track uses, on all its paths and in what it starts. */
export interface Uses {
  readonly samples: readonly Recording[];
  readonly phrases: readonly Recording[];
  /** The numbers of the instruments. */
  readonly instruments: readonly number[];
}

interface Path {
  readonly bank: number;
  readonly position: number;
  /** The passes of the loops that it is in. */
  readonly loops: readonly number[];
}

/** Reads all instructions that a track can come to, without playing it. */
export class UseFinder {
  private readonly samples = new Map<number, Recording>();
  private readonly phrases = new Map<number, Recording>();
  private readonly instruments = new Set<number>();
  private readonly visited = new Set<number>();
  private readonly startedCommands = new Set<number>();

  constructor(
    private readonly ctx: RomContext,
    private readonly reader: InstructionReader,
  ) {}

  public find(command: Command): Uses {
    this.follow(command);
    return {
      samples: [...this.samples.values()],
      phrases: [...this.phrases.values()],
      instruments: [...this.instruments].sort((a, b) => a - b),
    };
  }

  private follow({ type, value }: Command) {
    const { ctx } = this;
    const starts = undefinedIfDamaged(() => {
      switch (type) {
        case commandTypes.music:
          return ctx.musicVoices(value);
        case commandTypes.waitingMusic:
          return ctx.musicVoices(ctx.waitingMusic(0, 0, value - 1));
        case commandTypes.effect:
          return ctx.effectVoices(value);
        case commandTypes.waitingEffect:
          return ctx.effectVoices(value - 1);
        default:
          return [];
      }
    });
    if (type === commandTypes.speech) undefinedIfDamaged(() => this.followSpeech(value));
    for (const { position } of starts ?? []) {
      this.followAll({ bank: LIST_BANK, position, loops: [] });
    }
  }

  private followSpeech(number: number) {
    let position = this.ctx.speechList(number);
    for (;;) {
      const phrase = this.ctx.banks.readByte(LIST_BANK, position++);
      if (phrase === END_OF_SPEECH) return;
      this.phrases.set(phrase, this.ctx.phrase(phrase));
    }
  }

  private followAll(start: Path) {
    const paths = [start];
    for (let path = paths.pop(); path; path = paths.pop()) {
      const current = path;
      const more = undefinedIfDamaged(() => this.followPath(current));
      if (more) paths.push(...more);
    }
  }

  /** Follows a path until it ends, or comes to something known. Returns the paths from it. */
  private followPath({ bank, position, loops }: Path): Path[] {
    const others: Path[] = [];
    let next = position;
    let passes = loops;
    for (;;) {
      const key = (bank << 16) | next;
      if (this.visited.has(key)) return others;
      this.visited.add(key);
      const instruction = this.reader.read(bank, next);
      this.noteUse(instruction);
      const [first, second] = instruction.operands;
      next = instruction.next;
      switch (instruction.code) {
        case "jump":
          next = first;
          break;
        case "jump-to-bank":
          return [...others, { bank: first, position: second, loops: passes }];
        case "call":
          others.push({ bank, position: first, loops: passes });
          break;
        case "loop-start":
          passes = [...passes, first];
          break;
        case "loop-start-at":
          passes = [...passes, second];
          break;
        case "loop-end":
          if (passes[passes.length - 1] === 0) return others;
          passes = passes.slice(0, -1);
          break;
        default:
          if (lastCodes.has(instruction.code)) return others;
      }
    }
  }

  private noteUse({ code, operands: [number] }: Instruction) {
    if (code === "instrument") this.instruments.add(number);
    else if (code === "sample-start") {
      undefinedIfDamaged(() => this.samples.set(number, this.ctx.sample(number)));
    } else if (code === "phrase") {
      undefinedIfDamaged(() => this.phrases.set(number, this.ctx.phrase(number)));
    } else if (code === "command" || code === "command-and-end") {
      if (this.startedCommands.has(number)) return;
      this.startedCommands.add(number);
      const command = undefinedIfDamaged(() => this.ctx.readCommand(number));
      if (command) this.follow(command);
    }
  }
}
