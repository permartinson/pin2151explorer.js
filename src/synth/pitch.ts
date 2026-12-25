import { detuneSteps, phaseSteps } from "./tables.js";

const STEPS_PER_OCTAVE = 768;
const HIGHEST_OCTAVE = 7;

/** The coarse detune: 0, 600, 781 or 950 cents, in 64ths of a semitone. */
const coarseDetunes = [0, 384, 500, 608];

/** The pitch of a channel: 3 bits of octave, 4 bits of note and 6 bits of fraction. */
export const readPitch = (registers: Uint8Array, channel: number) =>
  ((registers[0x28 + channel] & 0x7f) << 6) | (registers[0x30 + channel] >> 2);

/** How far the phase of an operator moves per sample. */
export function phaseStep(
  registers: Uint8Array,
  channel: number,
  operator: number,
  vibrato: number,
): number {
  const pitch = readPitch(registers, channel);
  const sensitivity = (registers[0x38 + channel] >> 4) & 7;
  let offset = coarseDetunes[registers[0xc0 + operator] >> 6];
  if (sensitivity >= 6) offset += vibrato << (sensitivity - 5);
  else if (sensitivity > 0) offset += vibrato >> (6 - sensitivity);

  const multiple = (registers[0x40 + operator] & 0xf) * 2 || 1;
  const step = pitchToStep(pitch, offset) + fineDetune(registers[0x40 + operator] >> 4, pitch >> 8);
  return (Math.imul(step, multiple) >>> 1) >>> 0;
}

function fineDetune(detune: number, keyCode: number): number {
  const steps = detuneSteps[keyCode * 4 + (detune & 3)];
  return detune & 4 ? -steps : steps;
}

function pitchToStep(pitch: number, offset: number): number {
  // The 12 notes of an octave have the numbers 0-2, 4-6, 8-10 and 12-14.
  const note = ((pitch >> 6) & 0xf) - ((pitch >> 8) & 3);
  const position = ((note << 6) | (pitch & 0x3f)) + offset;
  const octave = (pitch >> 10) + Math.floor(position / STEPS_PER_OCTAVE);
  if (octave < 0) return phaseSteps[0] >> HIGHEST_OCTAVE;
  if (octave > HIGHEST_OCTAVE) return phaseSteps[STEPS_PER_OCTAVE - 1];
  const step = phaseSteps[(position + STEPS_PER_OCTAVE) % STEPS_PER_OCTAVE];
  return step >> (HIGHEST_OCTAVE - octave);
}
