/** The registers of the YM2151 that the sound program uses by themselves. */
export const registers = {
  test: 0x01,
  key: 0x08,
  noise: 0x0f,
  lfoRate: 0x18,
  tremoloDepth: 0x19,
  /** Doesn't exist: the chip has it in 19, together with the tremolo. */
  vibratoDepth: 0x1a,
  lfoWaveform: 0x1b,
  /** From here on, the lowest 3 bits are the channel. */
  connection: 0x20,
  keyCode: 0x28,
  keyFraction: 0x30,
  lfoSensitivity: 0x38,
  /** From here on, there are 4 operators for each channel, 8 apart. */
  multiple: 0x40,
  level: 0x60,
  release: 0xe0,
} as const;
