import { leak, move, nextHistory, nextStep, STEP_START } from "./decodeSpeech.js";
import { findNoiseWeights, HOP, NOTHING_HIDDEN, ORDER } from "./hideNoise.js";
import type { NoiseWeights } from "./hideNoise.js";
import { prepareSpeech } from "./prepareSpeech.js";
import { FILTER_FREQUENCY, filterSteps, unfilterSpeech } from "./speechFilter.js";
import type { FilterStep } from "./speechFilter.js";

/** How many ways to go on that are kept for each sample. More is slower, and a little better. */
const WIDTH = 64;
/** The filter remembers the last two values that go into each step, and that come out of it. */
const FILTER_MEMORY = 6;
/** Where in them the last value that came out is. */
const OUT = 4;
/** After those come the last values that were heard, and the same with the weights for noise. */
const HEARD = FILTER_MEMORY;
const WEIGHTED = HEARD + ORDER;
const MEMORY = WEIGHTED + ORDER;
/** How much of what the filter still has to let out counts when the ways are compared. */
const RINGING_WEIGHT = 0.3;
const RINGING_LENGTH = 60;
/** From 16 bits to the 10 bits of the chip. */
const SCALE = 1 / 64;
const LOW_PASS_SIZE = 50;

/** How speech is encoded. Both are on if nothing else is said, which is best for most voices. */
export interface SpeechOptions {
  /**
   * Puts the noise from the encoding at the frequencies where the voice is loud, so that it is
   * heard less. Without it there is as little noise as possible, but it is easier to hear.
   */
  readonly hideNoise?: boolean;
  /**
   * Changes the voice a little first, so that the chip can follow it better: the peaks are spread
   * out and the treble is taken down. Without it the sound is encoded as it is.
   */
  readonly prepareVoice?: boolean;
}

/** The state of the chip and of the filter for each way, and how wrong it has been so far. */
class Ways {
  public readonly history = new Uint8Array(2 * WIDTH);
  public readonly step = new Int32Array(2 * WIDTH).fill(STEP_START);
  public readonly value = new Int32Array(2 * WIDTH);
  public readonly cost = new Float64Array(2 * WIDTH);
  public readonly memory = new Float64Array(2 * WIDTH * MEMORY);
  public count = 1;

  public copyFrom(other: Ways, from: number, to: number, lowestCost: number): void {
    this.history[to] = other.history[from];
    this.step[to] = other.step[from];
    this.value[to] = other.value[from];
    this.cost[to] = other.cost[from] - lowestCost;
    for (let i = 0; i < MEMORY; i++) {
      this.memory[to * MEMORY + i] = other.memory[from * MEMORY + i];
    }
  }

  /** True if the chip is in the same state in both, so that it will do the same from there. */
  public areSame(a: number, b: number): boolean {
    return (
      this.value[a] === this.value[b] &&
      this.step[a] === this.step[b] &&
      this.history[a] === this.history[b]
    );
  }
}

/**
 * Encodes speech for the chip HC55536, one bit for each sample. A bit changes everything after it,
 * so this follows many ways at a time, and keeps those that are closest to the samples. It compares
 * what is heard after the filter on the sound board, which hides most of the noise.
 */
export function encodeSpeech(
  samples: Int16Array,
  sampleRate: number,
  { hideNoise = true, prepareVoice = true }: SpeechOptions = {},
): Uint8Array {
  const size = Math.ceil(samples.length / 8);
  const input = prepareVoice ? prepareSpeech(samples, sampleRate) : Float64Array.from(samples);
  const voice = lowPass(input, FILTER_FREQUENCY / sampleRate).map((value) => value * SCALE);
  const weights = hideNoise ? findNoiseWeights(voice) : [NOTHING_HIDDEN];
  const target = unfilterSpeech(voice, sampleRate);
  const bits = findBits(target, weights, 8 * size, filterSteps(sampleRate));
  const bytes = new Uint8Array(size);
  bits.forEach((bit, i) => (bytes[i >> 3] |= bit << (i & 7)));
  return bytes;
}

function findBits(
  target: ArrayLike<number>,
  weights: readonly NoiseWeights[],
  count: number,
  steps: readonly FilterStep[],
) {
  const ringing = findRinging(steps);
  // For each sample and each way: where it came from, times 2, and its bit.
  const origins = new Uint8Array(count * WIDTH);
  let ways = new Ways();
  let next = new Ways();
  const both = new Ways();
  const ranks = new Float64Array(2 * WIDTH);
  for (let i = 0; i < count; i++) {
    // A bit is heard in the next sample.
    const wanted = i + 1 < target.length ? target[i + 1] : 0;
    tryBothBits(ways, both, wanted, steps);
    weighNoise(ways, both, weights[Math.min(Math.floor(i / HOP), weights.length - 1)]);
    for (let way = 0; way < both.count; way++) {
      ranks[way] = both.cost[way] + RINGING_WEIGHT * ringingOf(both.memory, way, ringing);
    }
    keepBest(both, next, ranks, origins.subarray(i * WIDTH, (i + 1) * WIDTH));
    [ways, next] = [next, ways];
  }
  const bits = new Uint8Array(count);
  let way = 0;
  for (let i = count - 1; i >= 0; i--) {
    const origin = origins[i * WIDTH + way];
    bits[i] = origin & 1;
    way = origin >> 1;
  }
  return bits;
}

function tryBothBits(from: Ways, to: Ways, wanted: number, steps: readonly FilterStep[]) {
  to.count = 2 * from.count;
  for (let way = 0; way < to.count; way++) {
    const origin = way >> 1;
    const bit = way & 1;
    const history = nextHistory(from.history[origin], bit);
    const step = nextStep(from.step[origin], history);
    const value = leak(move(from.value[origin], step, bit));
    filterNext(steps, value - wanted, from.memory, origin, to.memory, way);
    to.history[way] = history;
    to.step[way] = step;
    to.value[way] = value;
  }
}

/** Adds how much of the noise that can be heard, also behind the voice. */
function weighNoise(from: Ways, to: Ways, { noise, weighted }: NoiseWeights) {
  for (let way = 0; way < to.count; way++) {
    const origin = way >> 1;
    const old = origin * MEMORY;
    const put = way * MEMORY;
    const heard = to.memory[put + OUT];
    let sum = heard;
    for (let i = 0; i < ORDER; i++) {
      sum +=
        noise[i] * from.memory[old + HEARD + i] - weighted[i] * from.memory[old + WEIGHTED + i];
    }
    for (let i = ORDER - 1; i > 0; i--) {
      to.memory[put + HEARD + i] = from.memory[old + HEARD + i - 1];
      to.memory[put + WEIGHTED + i] = from.memory[old + WEIGHTED + i - 1];
    }
    to.memory[put + HEARD] = heard;
    to.memory[put + WEIGHTED] = sum;
    to.cost[way] = from.cost[origin] + sum * sum;
  }
}

/** Puts one value through the filter, from one memory to another. */
function filterNext(
  [first, second]: readonly FilterStep[],
  value: number,
  from: Float64Array,
  way: number,
  to: Float64Array,
  newWay: number,
): void {
  const at = way * MEMORY;
  const [in1, in2, middle1, middle2] = [from[at], from[at + 1], from[at + 2], from[at + 3]];
  const middle =
    first.gain * (value + 2 * in1 + in2) + first.feedback1 * middle1 + first.feedback2 * middle2;
  const out1 = from[at + OUT];
  const out =
    second.gain * (middle + 2 * middle1 + middle2) +
    second.feedback1 * out1 +
    second.feedback2 * from[at + 5];
  const put = newWay * MEMORY;
  to[put] = value;
  to[put + 1] = in1;
  to[put + 2] = middle;
  to[put + 3] = middle1;
  to[put + OUT] = out;
  to[put + 5] = out1;
}

/** Of the ways where the chip is in the same state, only the best is worth following. */
function keepBest(from: Ways, to: Ways, ranks: Float64Array, origins: Uint8Array): void {
  const order = Array.from({ length: from.count }, (_, way) => way);
  order.sort((a, b) => ranks[a] - ranks[b]);
  const kept: number[] = [];
  for (const way of order) {
    if (kept.length === WIDTH) break;
    if (kept.some((other) => from.areSame(way, other))) continue;
    origins[kept.length] = way;
    to.copyFrom(from, way, kept.length, from.cost[order[0]]);
    kept.push(way);
  }
  to.count = kept.length;
}

/**
 * How much is still heard after a state of the filter if nothing more goes in, as the numbers that
 * each pair of remembered values is multiplied by.
 */
function findRinging(steps: readonly FilterStep[]): Float64Array {
  const responses = Array.from({ length: FILTER_MEMORY }, (_, remembered) => {
    const memory = new Float64Array(FILTER_MEMORY);
    memory[remembered] = 1;
    return Array.from({ length: RINGING_LENGTH }, () => {
      filterNext(steps, 0, memory, 0, memory, 0);
      return memory[OUT];
    });
  });
  const products = responses.flatMap((a) =>
    responses.map((b) => a.reduce((sum, value, i) => sum + value * b[i], 0)),
  );
  return Float64Array.from(products);
}

function ringingOf(memory: Float64Array, way: number, ringing: Float64Array): number {
  const at = way * MEMORY;
  let sum = 0;
  for (let i = 0; i < FILTER_MEMORY; i++) {
    let row = (ringing[i * FILTER_MEMORY + i] * memory[at + i]) / 2;
    for (let j = i + 1; j < FILTER_MEMORY; j++)
      row += ringing[i * FILTER_MEMORY + j] * memory[at + j];
    sum += 2 * row * memory[at + i];
  }
  return sum;
}

/** Takes away everything above the frequency, which the speech chip can't play. */
function lowPass(samples: Float64Array, frequency: number): Float64Array {
  const weights = Array.from({ length: 2 * LOW_PASS_SIZE + 1 }, (_, i) => {
    const distance = i - LOW_PASS_SIZE;
    const angle = (Math.PI * i) / LOW_PASS_SIZE;
    const window = 0.42 - 0.5 * Math.cos(angle) + 0.08 * Math.cos(2 * angle);
    const wave = Math.sin(2 * Math.PI * frequency * distance) / (Math.PI * distance);
    return window * (distance === 0 ? 2 * frequency : wave);
  });
  const total = weights.reduce((sum, weight) => sum + weight, 0);
  return Float64Array.from(samples, (_, i) => {
    let sum = 0;
    for (let j = 0; j < weights.length; j++) {
      sum += weights[j] * (samples[i + j - LOW_PASS_SIZE] ?? 0);
    }
    return sum / total;
  });
}
