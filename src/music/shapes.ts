import { codes } from "./codes.js";

/** An instruction, a call to a part that several places use, or a loop. */
export type Token =
  | { readonly type: "instruction"; readonly bytes: readonly number[] }
  | { readonly type: "call"; readonly part: number; readonly shift: number }
  | LoopToken;

export interface LoopToken {
  readonly type: "loop";
  readonly passes: number;
  body: readonly number[];
}

/** What a token has in common with the same notes in another key. */
export interface Shape {
  /** The same for tokens that are only different in how high they are. */
  readonly key: string;
  /** How high it is, in semitones, compared to others with the same key. */
  readonly height: number | undefined;
  /** True if it can't be played in another key. */
  readonly isFixed: boolean;
  /** True if a note is the first thing that takes time, and undefined if nothing does. */
  readonly startsWithNote: boolean | undefined;
}

const IS_SHORT = 0x80;
/** Those that take time, but aren't notes. */
const waits: readonly number[] = [
  codes.rest,
  codes.shortRest,
  codes.wait,
  codes.startSample,
  codes.stopSample,
];

/** Finds the shapes of tokens, which can change when parts of them are put somewhere else. */
export class Shapes {
  private readonly known = new Map<number, Shape>();

  constructor(
    private readonly tokens: readonly Token[],
    private readonly parts: readonly (readonly number[])[],
    private readonly noteCodes: ReadonlySet<number>,
    private readonly semitones: Uint8Array,
  ) {}

  public of(number: number): Shape {
    const known = this.known.get(number);
    if (known) return known;
    const shape = this.find(this.tokens[number]);
    this.known.set(number, shape);
    return shape;
  }

  /** The shape of several tokens in a row. */
  public ofRow(row: readonly number[]): Shape {
    const shapes = row.map((number) => this.of(number));
    const height = shapes.find((shape) => shape.height !== undefined)?.height;
    const relative = ({ key, height: own }: Shape) =>
      own === undefined || height === undefined ? key : `${key}@${own - height}`;
    return {
      key: shapes.map(relative).join("|"),
      height,
      isFixed: shapes.some(({ isFixed }) => isFixed),
      startsWithNote: shapes.find((shape) => shape.startsWithNote !== undefined)?.startsWithNote,
    };
  }

  private find(token: Token): Shape {
    if (token.type === "loop") {
      const body = this.ofRow(token.body);
      return { ...body, key: `loop ${token.passes} (${body.key})` };
    }
    if (token.type === "call") {
      const part = this.ofRow(this.parts[token.part]);
      const height = part.height === undefined ? undefined : token.shift;
      return { ...part, key: `call ${token.part}`, height };
    }
    const { bytes } = token;
    const [code, note, ...length] = bytes;
    if (this.noteCodes.has(code)) {
      return {
        key: [code, note & IS_SHORT, ...length].join(),
        height: this.semitones[note & ~IS_SHORT],
        isFixed: false,
        startsWithNote: true,
      };
    }
    return {
      key: bytes.join(),
      height: undefined,
      isFixed: code === codes.setTransposition,
      startsWithNote: waits.includes(code) ? false : undefined,
    };
  }
}
