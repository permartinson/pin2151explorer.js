import type { NewMusic } from "./NewMusic.js";

/** The sound program starts with the music a tick after it is asked for. */
export const START_DELAY = 1;

/** Where the music ends and its loop starts, in ticks. */
export interface MusicPart {
  readonly end: number;
  /** Undefined if the music doesn't repeat. */
  readonly loopStart: number | undefined;
}

/** Turns seconds into the ticks that the sound board counts, so that all steps are as long. */
export class TimeGrid implements MusicPart {
  public readonly end: number;
  public readonly loopStart: number | undefined;
  /** How many ticks a step is, or 1 if the music doesn't have steps. */
  public readonly step: number;
  private readonly ticksPerSecond: number;

  private readonly delay: number;

  /** With `exact`, the music has that length, to go together with channels of the old music. */
  constructor(music: NewMusic, tickDuration: number, exact?: MusicPart) {
    const { duration, loopStartTime, stepDuration } = music;
    const ticks = (stepDuration ?? 0) / tickDuration;
    // Steps that are shorter than a tick don't help.
    const hasSteps = stepDuration !== undefined && ticks >= 1;
    this.step = hasSteps ? Math.round(ticks) : 1;
    this.ticksPerSecond = hasSteps && !exact ? this.step / stepDuration : 1 / tickDuration;
    this.delay = exact ? START_DELAY : 0;
    this.end = exact?.end ?? Math.max(1, this.toTicks(duration));
    const loopStart = loopStartTime === undefined ? undefined : this.toTicks(loopStartTime);
    this.loopStart = exact ? exact.loopStart : loopStart && Math.min(this.end - 1, loopStart);
  }

  public toTicks(time: number): number {
    return Math.max(0, Math.round(time * this.ticksPerSecond) - this.delay);
  }

  /** The step that is closest. */
  public toStep(ticks: number): number {
    return Math.round(ticks / this.step) * this.step;
  }
}
