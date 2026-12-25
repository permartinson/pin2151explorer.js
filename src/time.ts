/**
 * Everything on the sound board follows the clock of the YM2151, 3.58 MHz, which gives 55,930
 * samples per second. All times in the library are counted in those samples.
 */
export const SAMPLE_RATE = 55930;

/** How many of them a sampled sound and the speech need for one of their own samples. */
export const SAMPLED_PERIOD = 5;
export const SPEECH_PERIOD = 2.5;

export const toSeconds = (samples: number) => samples / SAMPLE_RATE;
