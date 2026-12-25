import type { Lfo } from "./Lfo.js";
import { Operator } from "./Operator.js";

const MAX_OUTPUT = 32767;

/**
 * How the four operators are connected, for each algorithm. `inputs` says which outputs change the
 * phase of operators 2, 3 and 4, and `sum` which of 1, 2 and 3 are heard. The last is always heard.
 * 0 is nothing, 1-3 the operators, 5 is 1 + 2, 6 is 1 + 3 and 7 is 2 + 3.
 */
const algorithms = [
  { inputs: [1, 2, 3], sum: [] },
  { inputs: [0, 5, 3], sum: [] },
  { inputs: [0, 2, 6], sum: [] },
  { inputs: [1, 0, 7], sum: [] },
  { inputs: [1, 0, 3], sum: [2] },
  { inputs: [1, 1, 1], sum: [2, 3] },
  { inputs: [1, 0, 0], sum: [2, 3] },
  { inputs: [0, 0, 0], sum: [1, 2, 3] },
];

/** One of the eight channels: four operators that together make one tone. From ymfm. */
export class Channel {
  /** The last sample, before it is sent to the left, the right or both. */
  public output = 0;

  private readonly operators: readonly Operator[];
  private isActive = true;
  private newestFeedback = 0;
  private olderFeedback = 0;
  private oldestFeedback = 0;
  private readonly outputs = new Int16Array(8);

  constructor(
    private readonly registers: Uint8Array,
    private readonly number: number,
  ) {
    // The operators are numbered M1, C1, M2, C2 here, but the registers have M1, M2, C1, C2.
    this.operators = [0, 16, 8, 24].map(
      (offset) => new Operator(registers, number, offset + number),
    );
  }

  /** `keys` has one bit per operator, in the order M1, C1, M2, C2. */
  public setKeys(keys: number): void {
    this.operators.forEach((operator, i) => operator.setKey(((keys >> i) & 1) === 1));
  }

  /** Reads the registers after a change. */
  public prepare(): void {
    this.isActive = false;
    for (const operator of this.operators) {
      if (operator.prepare()) this.isActive = true;
    }
  }

  /** True if nothing is heard, and nothing will be until a key is pressed. */
  public get isSilent(): boolean {
    return !this.isActive;
  }

  /** Goes one sample forward. `envelopeCounter` is undefined between the steps of the envelope. */
  public clock(envelopeCounter: number | undefined, lfo: Lfo): void {
    this.oldestFeedback = this.olderFeedback;
    this.olderFeedback = this.newestFeedback;
    for (const operator of this.operators) {
      if (envelopeCounter !== undefined) operator.clockEnvelope(envelopeCounter);
      operator.clockPhase(lfo.vibrato);
    }
    this.output = this.isActive ? this.mix(lfo) : 0;
  }

  private mix(lfo: Lfo): number {
    const { registers, number, outputs } = this;
    const [first, second, third, last] = this.operators;
    const control = registers[0x20 + number];
    const sensitivity = registers[0x38 + number] & 3;
    const tremolo = sensitivity === 0 ? 0 : lfo.tremolo << (sensitivity - 1);

    const feedback = (control >> 3) & 7;
    const modulation =
      feedback === 0 ? 0 : (this.oldestFeedback + this.olderFeedback) >> (10 - feedback);
    this.newestFeedback = first.output(modulation, tremolo);
    if (control >> 6 === 0) return 0;

    const { inputs, sum } = algorithms[control & 7];
    outputs[1] = this.newestFeedback;
    outputs[2] = second.output(outputs[inputs[0]] >> 1, tremolo);
    outputs[5] = outputs[1] + outputs[2];
    outputs[3] = third.output(outputs[inputs[1]] >> 1, tremolo);
    outputs[6] = outputs[1] + outputs[3];
    outputs[7] = outputs[2] + outputs[3];

    const isNoise = number === 7 && (registers[0x0f] & 0x80) !== 0;
    let result = isNoise
      ? last.noiseOutput(lfo.noise, tremolo)
      : last.output(outputs[inputs[2]] >> 1, tremolo);
    for (const operator of sum) result = clip(result + outputs[operator]);
    return result;
  }
}

const clip = (value: number) => Math.max(-MAX_OUTPUT - 1, Math.min(MAX_OUTPUT, value));
