import type { Loop } from "./Voice.js";

const CHANNELS = 16;
const REGISTERS = 0x100;
const MAX_LOOPS = 8;

/**
 * The sound program has two sets of everything: one for the music and one for the effects. An
 * effect can take a channel from the music, which then goes on without being heard. Its registers
 * are kept here until the effect gives the channel back.
 */
export class Side {
  /** What the registers would be without the other side. 28-2F have notes and not key codes. */
  public readonly registers = new Uint8Array(REGISTERS);
  /** How much the notes are moved for each channel, in 1/256 semitones. */
  public readonly transpositions = new Int16Array(CHANNELS);
  /** The same for all channels. */
  public transposition = 0;
  /** How much earlier short notes end. */
  public readonly shortening = new Uint8Array(CHANNELS);
  /** The number of the instrument that each channel has. */
  public readonly instruments: (number | undefined)[] = [];
  private loops: Loop[][] = Array.from({ length: CHANNELS }, () => []);

  constructor(public readonly name: "music" | "effects") {}

  public loopsOf(channel: number): Loop[] {
    return this.loops[channel];
  }

  public startLoop(channel: number, loop: Loop) {
    const loops = this.loops[channel];
    // The program doesn't have room for more.
    if (loops.length === MAX_LOOPS) loops.shift();
    loops.push(loop);
  }

  public clearLoops() {
    this.loops = this.loops.map(() => []);
  }

  public describeState(): string {
    const loops = this.loops.map((list) =>
      list.map(({ position, passes }) => `${position}:${passes}`).join(),
    );
    const { registers, transpositions, transposition, shortening } = this;
    return [registers, transpositions, transposition, shortening, loops.join("|")].join(";");
  }
}
