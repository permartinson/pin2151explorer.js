/** How many values before a sample that the voice is described with. */
export const ORDER = 10;
/** The voice is described again this often, in samples, from a piece around that is longer. */
export const HOP = 112;
const PIECE = 560;
/** Lets noise be louder where the voice is loud, and the closer to 0 this is, the more so. */
const HIDING = 0.8;
/** Always some noise, so that silence and pure tones can be described too. */
const LEAST_NOISE = 0.01;
const LEAST_ENERGY = 2 * PIECE;

/** What the noise is multiplied by, and the noise after that, from one sample before to `ORDER`. */
export interface NoiseWeights {
  readonly noise: Float64Array;
  readonly weighted: Float64Array;
}

/** For all noise to count the same. */
export const NOTHING_HIDDEN: NoiseWeights = {
  noise: new Float64Array(ORDER),
  weighted: new Float64Array(ORDER),
};

/**
 * Noise at the frequencies where a voice is strong is hidden by it. This finds a filter for each
 * part of the samples that takes away the frequencies of the voice, so that what is left of the
 * noise after the filter is what can be heard. The samples are as loud as the values of the chip.
 */
export const findNoiseWeights = (samples: ArrayLike<number>): NoiseWeights[] =>
  Array.from({ length: Math.ceil(samples.length / HOP) }, (_, i) => {
    const voice = describeVoice(energiesOf(samples, i * HOP + HOP / 2 - PIECE / 2));
    return { noise: voice, weighted: voice.map((value, before) => value * HIDING ** (before + 1)) };
  });

/** How much a piece is like itself a number of samples later. */
function energiesOf(samples: ArrayLike<number>, start: number): number[] {
  const piece = Array.from({ length: PIECE }, (_, i) => {
    const window = 0.5 - 0.5 * Math.cos((2 * Math.PI * (i + 0.5)) / PIECE);
    const position = start + i;
    return position >= 0 && position < samples.length ? samples[position] * window : 0;
  });
  const energies = Array.from({ length: ORDER + 1 }, (_, later) => {
    let sum = 0;
    for (let i = later; i < PIECE; i++) sum += piece[i] * piece[i - later];
    return sum;
  });
  energies[0] = energies[0] * (1 + LEAST_NOISE) + LEAST_ENERGY;
  return energies;
}

/** Linear prediction, with the method of Levinson and Durbin. */
function describeVoice(energies: readonly number[]): Float64Array {
  let weights: number[] = [];
  let [left] = energies;
  for (let i = 1; i <= ORDER; i++) {
    const known = weights;
    const sum = known.reduce((total, value, j) => total + value * energies[i - 1 - j], energies[i]);
    const next = -sum / left;
    weights = [...known.map((value, j) => value + next * known[known.length - 1 - j]), next];
    left *= 1 - next * next;
  }
  return Float64Array.from(weights);
}
