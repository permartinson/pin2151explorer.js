import { toInt16 } from "./notes.js";
import type { Side } from "./Side.js";

/** Where a loop goes back to, and how many passes are left. 0: it never ends. */
export interface Loop {
  readonly position: number;
  passes: number;
}

/** Something that a voice does a little at a time, for example a fade. */
export interface Gradual {
  /** Does the next step, and returns true if there are more. */
  readonly step: (voice: Voice) => boolean;
  /** All numbers that change, to recognize the same moment again. */
  readonly state: () => string;
}

/** The channel of a voice. An effect and the music can use the same one at the same time. */
export type VoiceChannel = Pick<Voice, "side" | "channel" | "ymChannel" | "channelBit">;

/**
 * Follows the instructions for one channel. A track has up to 10 at the same time, and another for
 * each fade.
 */
export class Voice {
  /** The part of the ROM that the instructions are in. */
  public bank: number;
  public position: number;
  /** When it has something to do again, in ticks. */
  public due: number;
  /**
   * The sound program needs some time to start each voice, so the last ones are always some ticks
   * after the first. This is how many.
   */
  public readonly lateness: number;
  /** True if it lets the other voices go on now, even if it has more to do in this tick. */
  public isWaiting = false;
  public readonly calls: number[] = [];
  /** What it does now, if that takes several steps. */
  public gradual: Gradual | undefined;
  /** True if it stops when that is done, because another voice goes on with the instructions. */
  public isGradualOnly = false;
  public isStopped = false;
  /** Since when it has only waited, in samples. */
  public quietSince: number | undefined;
  /** True if it only waits, over and over, and never will do anything else. */
  public isIdle = false;
  /** How many instructions it has done since it last came further in time than ever before. */
  public instructionCount = 0;
  private latestDue: number;
  private quietState: string | undefined;

  constructor(
    public side: Side,
    public readonly channel: number,
    start: { bank: number; position: number; due: number; lateness?: number },
    public readonly isSpeech = false,
  ) {
    this.bank = start.bank;
    this.position = start.position;
    this.due = start.due;
    this.latestDue = start.due;
    this.lateness = start.lateness ?? 0;
  }

  /** The channel of the YM2151 that it changes. Voices for sampled sounds can do that too. */
  public get ymChannel(): number {
    return this.channel & 7;
  }

  /** The bit for the channel, in the numbers that tell which channels the effects have taken. */
  public get channelBit(): number {
    return 1 << this.ymChannel;
  }

  /** True for the channels after those of the YM2151. */
  public get isSampled(): boolean {
    return this.channel >= 8;
  }

  /** The program has the time as a signed number of 2 bytes, so a very long wait is none at all. */
  public wait(ticks: number) {
    this.due += toInt16(ticks);
    if (this.due > this.latestDue) {
      this.latestDue = this.due;
      this.instructionCount = 0;
    }
    this.isWaiting = true;
  }

  /** Keeps track of whether the voice still does something. */
  public noteActivity(isQuiet: boolean, time: number) {
    this.quietSince = isQuiet ? (this.quietSince ?? time) : undefined;
    if (!isQuiet) this.quietState = undefined;
  }

  /** Goes back to something that it has done before, and would do over and over. */
  public repeatFrom(position: number) {
    const loops = this.side.loopsOf(this.channel);
    const state = JSON.stringify([position, this.bank, this.calls, loops]);
    this.isIdle = this.quietState === state;
    if (this.quietSince !== undefined) this.quietState = state;
    this.position = position;
  }

  public describeState(now: number): string {
    if (this.isIdle) return "idle";
    const { side, channel, bank, position, calls, gradual } = this;
    const wait = this.due - now;
    return `${side.name} ${channel} ${bank} ${position} ${wait} ${calls.join()} ${gradual?.state() ?? ""}`;
  }
}
