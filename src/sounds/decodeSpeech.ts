const HISTORY = 7;
/** The step that the chip starts with. */
export const STEP_START = 0x7f;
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
    history = nextHistory(history, bit);
    step = nextStep(step, history);
    value = leak(value);
    samples[i] = (value << 6) | (((value & 0x3ff) ^ 0x200) >> 4);
    value = move(value, step, bit);
  }
  return samples;
}

/** The last three bits. */
export const nextHistory = (history: number, bit: number) => ((history << 1) | bit) & HISTORY;

export function nextStep(step: number, history: number): number {
  const isSteep = history === 0 || history === HISTORY;
  return (step + ((~step & STEP_FALL_MASK) >> 7) + (isSteep ? 0 : STEP_RISE)) & STEP_MASK;
}

/** The value leaks towards 0. */
export const leak = (value: number) => limit(value + toInt10((~value >> 5) + 1));

export function move(value: number, step: number, bit: number): number {
  const change = Math.max(MIN_STEP, step >> 6);
  return limit(bit ? value - change : value + change);
}

const limit = (value: number) => Math.max(-MAX_VALUE - 1, Math.min(MAX_VALUE, value));

const toInt10 = (value: number) => (value << 22) >> 22;
