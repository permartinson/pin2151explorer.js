import { undefinedIfDamaged } from "../Pin2151ExplorerError.js";
import { commandTypes, LIST_BANK } from "../rom/RomContext.js";
import type { Command, Recording, RomContext } from "../rom/RomContext.js";
import type { Instruction, InstructionReader } from "./instructions.js";
import { walk } from "./walk.js";
import type { Visited } from "./walk.js";

const END_OF_SPEECH = 0xff;

/** What a track uses, on all its paths and in what it starts. */
export interface Uses {
  readonly samples: readonly Recording[];
  readonly phrases: readonly Recording[];
  /** The numbers of the instruments. */
  readonly instruments: readonly number[];
}

/** Reads all instructions that a track can come to, without playing it. */
export class UseFinder {
  private readonly samples = new Map<number, Recording>();
  private readonly phrases = new Map<number, Recording>();
  private readonly instruments = new Set<number>();
  private readonly visited: Visited = new Map();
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
      walk(this.reader, { bank: LIST_BANK, position }, this.visited, ({ instruction }) => {
        this.noteUse(instruction);
      });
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
