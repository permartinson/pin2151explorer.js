/** The speech chip follows the treble of a voice badly, so it is taken down a little. */
const TREBLE = { frequency: 2500, gain: 10 ** (-3 / 40) };
/** What is below is hardly heard on the sound board, but takes a part of what the chip can do. */
const LOWEST = { frequency: 90, quality: Math.SQRT1_2 };
/** Steps that only delay some of the frequencies, so that the peaks of the voice are spread out. */
const DELAYS = [
  { frequency: 150, quality: 0.7 },
  { frequency: 300, quality: 0.8 },
  { frequency: 500, quality: 1 },
  { frequency: 800, quality: 1.2 },
  { frequency: 1200, quality: 1.4 },
  { frequency: 1800, quality: 1.6 },
];

/** What the last three values that go in, and the last two that came out, are multiplied by. */
interface Step {
  readonly inputs: readonly [number, number, number];
  readonly outputs: readonly [number, number];
}

/** Makes speech easier for the chip to follow. It sounds almost the same, but not to a computer. */
export function prepareSpeech(samples: Int16Array, sampleRate: number): Float64Array {
  const steps = [
    shelfAbove(TREBLE.frequency / sampleRate, TREBLE.gain),
    highPass(LOWEST.frequency / sampleRate, LOWEST.quality),
    ...DELAYS.map(({ frequency, quality }) => delay(frequency / sampleRate, quality)),
  ];
  return steps.reduce(run, Float64Array.from(samples));
}

function run(samples: Float64Array, { inputs, outputs }: Step): Float64Array {
  const [now, before, twoBefore] = inputs;
  let [in1, in2, out1, out2] = [0, 0, 0, 0];
  return samples.map((value) => {
    const out =
      now * value + before * in1 + twoBefore * in2 - outputs[0] * out1 - outputs[1] * out2;
    [in2, in1, out2, out1] = [in1, value, out1, out];
    return out;
  });
}

function anglesOf(frequency: number, quality: number) {
  const angle = 2 * Math.PI * frequency;
  return { cos: Math.cos(angle), width: Math.sin(angle) / (2 * quality) };
}

const step = (inputs: Step["inputs"], [first, ...outputs]: readonly [number, number, number]) => ({
  inputs: inputs.map((value) => value / first) as unknown as Step["inputs"],
  outputs: outputs.map((value) => value / first) as unknown as Step["outputs"],
});

function highPass(frequency: number, quality: number): Step {
  const { cos, width } = anglesOf(frequency, quality);
  return step([(1 + cos) / 2, -1 - cos, (1 + cos) / 2], [1 + width, -2 * cos, 1 - width]);
}

function delay(frequency: number, quality: number): Step {
  const { cos, width } = anglesOf(frequency, quality);
  return step([1 - width, -2 * cos, 1 + width], [1 + width, -2 * cos, 1 - width]);
}

/** Changes how loud everything above the frequency is. The gain is the square root of the change. */
function shelfAbove(frequency: number, gain: number): Step {
  const { cos, width } = anglesOf(frequency, Math.SQRT1_2);
  const [sum, difference] = [gain + 1, gain - 1];
  const slope = 2 * Math.sqrt(gain) * width;
  return step(
    [
      gain * (sum + difference * cos + slope),
      -2 * gain * (difference + sum * cos),
      gain * (sum + difference * cos - slope),
    ],
    [sum - difference * cos + slope, 2 * (difference - sum * cos), sum - difference * cos - slope],
  );
}
