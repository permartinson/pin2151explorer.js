/** The filter after the speech chip: two steps that take away what is above 3.6 kHz. */
export const FILTER_FREQUENCY = 3595;
const FILTER_QUALITIES = [0.69, 0.554];

/** How near the edge of what is stable the opposite filter is. At 1 it would never stop ringing. */
const INVERSE_DAMPING = 0.9;

/** One step: `gain * (in + 2 * in1 + in2) + feedback1 * out1 + feedback2 * out2`. */
export interface FilterStep {
  readonly gain: number;
  readonly feedback1: number;
  readonly feedback2: number;
}

export const filterSteps = (sampleRate: number): readonly FilterStep[] =>
  FILTER_QUALITIES.map((quality) => {
    const omega = Math.tan((Math.PI * FILTER_FREQUENCY) / sampleRate);
    const scale = 1 / (1 + omega / quality + omega * omega);
    return {
      gain: omega * omega * scale,
      feedback1: 2 * (1 - omega * omega) * scale,
      feedback2: (omega / quality - 1 - omega * omega) * scale,
    };
  });

/** Takes away the noise from the decoding, as the sound board does. */
export function filterSpeech(samples: Int16Array, sampleRate: number): Int16Array {
  return Int16Array.from(
    filterSteps(sampleRate).reduce<ArrayLike<number>>(lowPass, samples),
    (value) => Math.max(-0x8000, Math.min(0x7fff, Math.round(value))),
  );
}

/** The opposite of the filter, for sound with nothing above its frequency. */
export function unfilterSpeech(samples: ArrayLike<number>, sampleRate: number): ArrayLike<number> {
  return filterSteps(sampleRate).reduce(raiseTreble, samples);
}

function lowPass(input: ArrayLike<number>, step: FilterStep): Float64Array {
  const { gain, feedback1, feedback2 } = step;
  const output = new Float64Array(input.length);
  let [in1, in2, out1, out2] = [0, 0, 0, 0];
  for (let i = 0; i < input.length; i++) {
    const value = gain * (input[i] + 2 * in1 + in2) + feedback1 * out1 + feedback2 * out2;
    [in2, in1, out2, out1] = [in1, input[i], out1, value];
    output[i] = value;
  }
  return output;
}

function raiseTreble(input: ArrayLike<number>, step: FilterStep): Float64Array {
  const { gain, feedback1, feedback2 } = step;
  const damping = INVERSE_DAMPING;
  const scale = (1 + damping) ** 2 / (4 * gain);
  const output = new Float64Array(input.length);
  let [in1, in2, out1, out2] = [0, 0, 0, 0];
  for (let i = 0; i < input.length; i++) {
    const raised = scale * (input[i] - feedback1 * in1 - feedback2 * in2);
    const value = raised - 2 * damping * out1 - damping * damping * out2;
    [in2, in1, out2, out1] = [in1, input[i], out1, value];
    output[i] = value;
  }
  return output;
}
