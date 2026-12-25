const HISTORY = 7;
const STEP_START = 0x7f;
const STEP_MASK = 0xfff;
const STEP_FALL_MASK = 0xf80;
const STEP_RISE = 0xfe1;
const MIN_STEP = 2;
const MAX_VALUE = 0x1ff;

/**
 * Decodes speech for the chip HC55536, which has one bit for each sample, lowest bit first. The bit
 * says if the sound goes up or down, and the step grows when several in a row are the same. This is
 * a port of the decoder in PinMAME.
 */
export function decodeSpeech(bytes: Uint8Array): Int16Array {
  const samples = new Int16Array(bytes.length * 8);
  let history = 0;
  let step = STEP_START;
  let value = 0;
  for (let i = 0; i < samples.length; i++) {
    const bit = (bytes[i >> 3] >> (i & 7)) & 1;
    history = ((history << 1) | bit) & HISTORY;
    step += (~step & STEP_FALL_MASK) >> 7;
    if (history !== 0 && history !== HISTORY) step += STEP_RISE;
    step &= STEP_MASK;
    // The value leaks towards 0.
    value = limit(value + toInt10((~value >> 5) + 1));
    samples[i] = (value << 6) | (((value & 0x3ff) ^ 0x200) >> 4);
    const change = Math.max(MIN_STEP, step >> 6);
    value = limit(bit ? value - change : value + change);
  }
  return samples;
}

const limit = (value: number) => Math.max(-MAX_VALUE - 1, Math.min(MAX_VALUE, value));

const toInt10 = (value: number) => (value << 22) >> 22;

/** The filter after the chip on the sound board: two steps that take away what is above 3.6 kHz. */
const FILTER_FREQUENCY = 3595;
const FILTER_QUALITIES = [0.69, 0.554];

/** Takes away the noise from the decoding, as the sound board does. */
export function filterSpeech(samples: Int16Array, sampleRate: number): Int16Array {
  return Int16Array.from(
    FILTER_QUALITIES.reduce<ArrayLike<number>>(
      (input, quality) => lowPass(input, FILTER_FREQUENCY / sampleRate, quality),
      samples,
    ),
    (value) => Math.max(-0x8000, Math.min(0x7fff, Math.round(value))),
  );
}

function lowPass(input: ArrayLike<number>, frequency: number, quality: number): Float64Array {
  const omega = Math.tan(Math.PI * frequency);
  const scale = 1 / (1 + omega / quality + omega * omega);
  const gain = omega * omega * scale;
  const feedback1 = 2 * (1 - omega * omega) * scale;
  const feedback2 = (omega / quality - 1 - omega * omega) * scale;
  const output = new Float64Array(input.length);
  let [in1, in2, out1, out2] = [0, 0, 0, 0];
  for (let i = 0; i < input.length; i++) {
    const value = gain * (input[i] + 2 * in1 + in2) + feedback1 * out1 + feedback2 * out2;
    [in2, in1, out2, out1] = [in1, input[i], out1, value];
    output[i] = value;
  }
  return output;
}
