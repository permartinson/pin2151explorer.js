import { registers } from "../synth/registers.js";

/** A part of a register that a track can change without the rest. */
export interface Field {
  /** For a register with one for each channel: the first. */
  readonly register: number;
  readonly mask: number;
}

const CONTROL = 0x14;
const TIMERS = [
  [0x10, 0xff],
  [0x11, 0x03],
  [0x12, 0xff],
  [0x12, 0x03],
] as const;
const detuneAndMultiple = registers.multiple;
const { level } = registers;
const attack = 0x80;
const firstDecay = 0xa0;
const secondDecay = 0xc0;
const { release } = registers;

/** The same part of the registers for the four operators of a channel. */
const operators = (register: number, mask: number) =>
  [0x00, 0x08, 0x10, 0x18].map((offset) => [register + offset, mask] as const);

/** The tracks have places in this list, which is the same in all games. */
const fields: readonly Field[] = [
  [registers.key, 0x07] as const,
  [registers.key, 0x78] as const,
  [registers.noise, 0x1f] as const,
  [registers.noise, 0x80] as const,
  ...TIMERS,
  [CONTROL, 0x0c] as const,
  [CONTROL, 0x30] as const,
  [CONTROL, 0x80] as const,
  [registers.lfoRate, 0xff] as const,
  [registers.tremoloDepth, 0xff] as const,
  [registers.lfoWaveform, 0x03] as const,
  [registers.lfoWaveform, 0xc0] as const,
  [registers.connection, 0x07] as const,
  [registers.connection, 0x38] as const,
  [registers.connection, 0xc0] as const,
  [registers.keyCode, 0x7f] as const,
  [registers.keyFraction, 0xfc] as const,
  [registers.lfoSensitivity, 0x03] as const,
  [registers.lfoSensitivity, 0x70] as const,
  ...operators(detuneAndMultiple, 0x0f),
  ...operators(detuneAndMultiple, 0x70),
  ...operators(level, 0x7f),
  ...operators(attack, 0x1f),
  ...operators(attack, 0xc0),
  ...operators(firstDecay, 0x1f),
  ...operators(firstDecay, 0x80),
  ...operators(secondDecay, 0x1f),
  ...operators(secondDecay, 0xc0),
  ...operators(release, 0x0f),
  ...operators(release, 0xf0),
  [registers.test, 0x02] as const,
  [registers.test, 0xfc] as const,
  [registers.vibratoDepth, 0xff] as const,
].map(([register, mask]) => ({ register, mask }));

/** Where a field is for a channel. A number after the end of the list is a mistake in the ROM. */
export function findField(number: number, channel: number): Field | undefined {
  const field = fields[number];
  if (field === undefined || field.register < registers.connection) return field;
  return { register: field.register + channel, mask: field.mask };
}

/** Adds to a field with the mistakes of the program, which are heard in some tracks. */
export function addToField(value: number, mask: number, amount: number): number {
  const sum = (value & mask) + amount;
  if (sum > 0xff) return (value & mask) | (sum & 0xff) | (~mask & 0xff);
  return (value & ~mask) | sum | (sum & ~mask ? mask : 0);
}

export function subtractFromField(value: number, mask: number, amount: number): number {
  const difference = (value & mask) - amount;
  // Too low is 0, but then the program keeps the wrong part of the register.
  return difference < 0 ? value & mask : (value & ~mask) | difference;
}
