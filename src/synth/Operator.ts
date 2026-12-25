import { phaseStep, readPitch } from "./pitch.js";
import { envelopeIncrements, sineWave, volumes } from "./tables.js";

const SILENT = 0x3ff;
/** From here on an operator is so quiet that the chip leaves it out. */
const QUIET = 0x380;
/** From this rate, the attack takes no time at all. */
const INSTANT_ATTACK = 62;
const MAX_RATE = 63;
const NEGATIVE = 0x8000;

const envelopeStates = { attack: 0, decay: 1, sustain: 2, release: 3 } as const;

/** One of the 32 operators: a sine wave with an envelope. From ymfm. */
export class Operator {
  private phase = 0;
  private attenuation = SILENT;
  private state: number = envelopeStates.release;
  private isKeyOn = false;
  private wantsKeyOn = false;

  // Worked out from the registers each time one of them has changed.
  private step = 0;
  private hasVibrato = false;
  private hasTremolo = false;
  private totalLevel = 0;
  private sustainLevel = 0;
  private readonly rates = new Uint8Array(4);

  /** `index` is the last part of its register numbers, from 0 to 31. */
  constructor(
    private readonly registers: Uint8Array,
    private readonly channel: number,
    private readonly index: number,
  ) {}

  public setKey(isOn: boolean): void {
    this.wantsKeyOn = isOn;
  }

  /** Reads the registers. Returns false if the operator is silent and stays that way. */
  public prepare(): boolean {
    const { registers, channel, index, rates } = this;
    const vibratoDepth = registers[0x1a] & 0x7f;
    this.hasVibrato = vibratoDepth !== 0 && (registers[0x38 + channel] & 0x70) !== 0;
    if (!this.hasVibrato) this.step = phaseStep(registers, channel, index, 0);
    this.hasTremolo = (registers[0xa0 + index] & 0x80) !== 0;
    this.totalLevel = (registers[0x60 + index] & 0x7f) << 3;
    const sustain = registers[0xe0 + index] >> 4;
    this.sustainLevel = (sustain === 0xf ? 0x1f : sustain) << 5;

    const keyScale = (readPitch(registers, channel) >> 8) >> (3 - (registers[0x80 + index] >> 6));
    const scaled = (rate: number) => (rate === 0 ? 0 : Math.min(rate + keyScale, MAX_RATE));
    rates[envelopeStates.attack] = scaled((registers[0x80 + index] & 0x1f) * 2);
    rates[envelopeStates.decay] = scaled((registers[0xa0 + index] & 0x1f) * 2);
    rates[envelopeStates.sustain] = scaled((registers[0xc0 + index] & 0x1f) * 2);
    rates[envelopeStates.release] = scaled((registers[0xe0 + index] & 0xf) * 4 + 2);

    if (this.wantsKeyOn !== this.isKeyOn) this.changeKey();
    return this.state !== envelopeStates.release || this.attenuation < QUIET;
  }

  private changeKey(): void {
    this.isKeyOn = this.wantsKeyOn;
    if (!this.isKeyOn) {
      this.state = envelopeStates.release;
    } else if (this.state !== envelopeStates.attack) {
      this.state = envelopeStates.attack;
      this.phase = 0;
      if (this.rates[envelopeStates.attack] >= INSTANT_ATTACK) this.attenuation = 0;
    }
  }

  /** Goes one sample forward. */
  public clockPhase(vibrato: number): void {
    const step = this.hasVibrato
      ? phaseStep(this.registers, this.channel, this.index, vibrato)
      : this.step;
    this.phase = (this.phase + step) >>> 0;
  }

  /** Goes one step forward in the envelope, which is every third sample. */
  public clockEnvelope(counter: number): void {
    if (this.state === envelopeStates.attack && this.attenuation === 0) {
      this.state = envelopeStates.decay;
    }
    if (this.state === envelopeStates.decay && this.attenuation >= this.sustainLevel) {
      this.state = envelopeStates.sustain;
    }
    const rate = this.rates[this.state];
    const shift = rate >> 2;
    const position = counter << shift;
    if ((position & 0x7ff) !== 0) return;
    const step = (position >>> Math.max(shift, 11)) & 7;
    const increment = envelopeIncrements[rate * 8 + step];
    if (this.state !== envelopeStates.attack) {
      this.attenuation = Math.min(this.attenuation + increment, SILENT);
    } else if (rate < INSTANT_ATTACK) {
      this.attenuation += (~this.attenuation * increment) >> 4;
    }
  }

  /** The current value of the wave, 14 bits with sign. */
  public output(modulation: number, tremolo: number): number {
    if (this.attenuation > QUIET) return 0;
    const sine = sineWave[((this.phase >>> 10) + modulation) & 0x3ff];
    const volume = volumes[(sine & 0x7fff) + (this.totalAttenuation(tremolo) << 2)];
    return sine & NEGATIVE ? -volume : volume;
  }

  /** The last operator can play noise instead. */
  public noiseOutput(noise: number, tremolo: number): number {
    const volume = (this.totalAttenuation(tremolo) ^ SILENT) << 1;
    return noise ? -volume : volume;
  }

  private totalAttenuation(tremolo: number): number {
    const sum = this.attenuation + this.totalLevel + (this.hasTremolo ? tremolo : 0);
    return sum < SILENT ? sum : SILENT;
  }
}
