const WAVE_LENGTH = 256;
const NOISE_WAVE = 3;

/** The slow oscillator that makes vibrato and tremolo, and the noise generator. From ymfm. */
export class Lfo {
  /** 0 or 1. */
  public noise = 0;
  /** The current tremolo, from 0 to 255. */
  public tremolo = 0;
  /** The current vibrato, from -128 to 127. */
  public vibrato = 0;

  private counter = 0;
  private noiseBits = 1;
  private noiseCounter = 0;
  private readonly tremoloWaves = makeWaves(tremoloShapes);
  private readonly vibratoWaves = makeWaves(vibratoShapes);

  /** Goes one sample forward. `registers` are those of the chip, with vibrato depth in 0x1A. */
  public clock(registers: Uint8Array): void {
    this.clockNoise((registers[0x0f] & 0x1f) ^ 0x1f);

    const rate = registers[0x18];
    this.counter = (this.counter + ((0x10 | (rate & 0xf)) << (rate >> 4))) >>> 0;
    const isHeld = (registers[0x01] & 2) !== 0;
    if (isHeld) this.counter = 0;
    const position = (this.counter >>> 22) & 0xff;

    // The noise wave is filled in one step ahead, so that a value stays the same while it is used.
    const next = NOISE_WAVE * WAVE_LENGTH + ((position + 1) & 0xff);
    const noise = (this.noiseBits >>> 17) & 0xff;
    this.tremoloWaves[next] = noise;
    this.vibratoWaves[next] = noise;

    const index = (registers[0x1b] & 3) * WAVE_LENGTH + position;
    this.tremolo = (this.tremoloWaves[index] * (registers[0x19] & 0x7f)) >> 7;
    this.vibrato = (((this.vibratoWaves[index] << 24) >> 24) * (registers[0x1a] & 0x7f)) >> 7;
  }

  private clockNoise(period: number): void {
    for (let i = 0; i < 2; i++) {
      const bits = this.noiseBits << 1;
      this.noiseBits = bits | (((bits >>> 17) ^ (bits >>> 14) ^ 1) & 1);
      if (this.noiseCounter++ >= period) {
        this.noiseCounter = 0;
        this.noise = (this.noiseBits >>> 17) & 1;
      }
    }
  }
}

/** Sawtooth, square and triangle. The fourth wave is noise, and changes all the time. */
const tremoloShapes = [
  (i: number) => i ^ 0xff,
  (i: number) => (i & 0x80 ? 0 : 0xff),
  (i: number) => (i & 0x80 ? i << 1 : (i ^ 0xff) << 1) & 0xff,
];
const vibratoShapes = [
  (i: number) => i,
  (i: number) => tremoloShapes[1](i) ^ 0x80,
  (i: number) => (i & 0x40 ? tremoloShapes[2](i) : ~tremoloShapes[2](i)) & 0xff,
];

function makeWaves(shapes: readonly ((i: number) => number)[]): Uint8Array {
  const waves = new Uint8Array(4 * WAVE_LENGTH);
  shapes.forEach((shape, wave) => {
    for (let i = 0; i < WAVE_LENGTH; i++) waves[wave * WAVE_LENGTH + i] = shape(i);
  });
  return waves;
}
