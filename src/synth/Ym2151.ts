import { Channel } from "./Channel.js";
import { Lfo } from "./Lfo.js";

const CHANNEL_COUNT = 8;
const KEY_REGISTER = 0x08;
const DEPTH_REGISTER = 0x19;
const VIBRATO_DEPTH = 0x1a;
const PAN_REGISTERS = 0x20;
/** The channels are looked through at least this often, to leave out those that have died away. */
const PREPARE_INTERVAL = 4096;
const SAMPLES_PER_ENVELOPE_STEP = 3;

/**
 * The sound chip YM2151, also called OPM: eight channels of FM sound. A port of the parts of ymfm
 * by Aaron Giles that make sound, and gives the same samples. The timers are left out.
 */
export class Ym2151 {
  /** The last sample on the left output, 16 bits. */
  public left = 0;
  /** The last sample on the right output, 16 bits. */
  public right = 0;

  private readonly registers = new Uint8Array(0x100);
  private readonly channels: readonly Channel[];
  private readonly lfo = new Lfo();
  private isModified = true;
  private samplesSincePrepare = 0;
  private envelopeCounter = 0;
  private envelopeWait = SAMPLES_PER_ENVELOPE_STEP;

  constructor() {
    this.registers.fill(0xc0, PAN_REGISTERS, PAN_REGISTERS + CHANNEL_COUNT);
    this.channels = Array.from(
      { length: CHANNEL_COUNT },
      (_, number) => new Channel(this.registers, number),
    );
  }

  /** Writes to a register. It is heard from the next sample. */
  public write(register: number, value: number): void {
    // One register has the depth of both tremolo and vibrato. Bit 7 says which.
    if (register === DEPTH_REGISTER && value & 0x80) this.registers[VIBRATO_DEPTH] = value;
    else if (register !== VIBRATO_DEPTH) this.registers[register] = value;
    if (register === KEY_REGISTER) this.channels[value & 7].setKeys((value >> 3) & 0xf);
    this.isModified = true;
  }

  /** True if nothing is heard, and nothing will be until a key is pressed. */
  public get isSilent(): boolean {
    return !this.isModified && this.channels.every(({ isSilent }) => isSilent);
  }

  /** Goes one sample forward, which is 64 cycles of its clock, and sets `left` and `right`. */
  public clock(): void {
    if (this.isModified || this.samplesSincePrepare++ >= PREPARE_INTERVAL) {
      for (const channel of this.channels) channel.prepare();
      this.isModified = false;
      this.samplesSincePrepare = 0;
    }
    let envelopeCounter: number | undefined;
    if (--this.envelopeWait === 0) {
      this.envelopeWait = SAMPLES_PER_ENVELOPE_STEP;
      envelopeCounter = ++this.envelopeCounter;
    }
    this.lfo.clock(this.registers);

    let left = 0;
    let right = 0;
    for (let i = 0; i < CHANNEL_COUNT; i++) {
      const channel = this.channels[i];
      channel.clock(envelopeCounter, this.lfo);
      const pan = this.registers[PAN_REGISTERS + i];
      if (pan & 0x40) left += channel.output;
      if (pan & 0x80) right += channel.output;
    }
    this.left = toFloatAndBack(left);
    this.right = toFloatAndBack(right);
  }
}

/** The chip sends its samples to the converter as 10 bits and an exponent, so some bits are lost. */
function toFloatAndBack(value: number): number {
  if (value < -32768) return -32768;
  if (value > 32767) return 32767;
  const magnitude = value < 0 ? ~value : value;
  const lostBits = Math.max(0, 23 - Math.clz32(magnitude));
  return (value >> lostBits) << lostBits;
}
