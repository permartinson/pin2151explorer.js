/**
 * A sound that isn't from the loaded ROM has no old address to be called by, so it gets one that is
 * too high for a real bank.
 */
const FIRST_ADDRESS = 0x1000000;

export const newSoundAddress = (index: number): number => FIRST_ADDRESS + index;
