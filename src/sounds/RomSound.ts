import { SAMPLE_RATE, SAMPLED_PERIOD, SPEECH_PERIOD } from "../time.js";
import { decodeSpeech } from "./decodeSpeech.js";
import { filterSpeech } from "./speechFilter.js";
import { writeWav } from "./wav.js";

/** `sampled` for instruments and effects, and `speech` for speech, which has a chip of its own. */
export type SoundKind = "sampled" | "speech";

export const sampleRates: Readonly<Record<SoundKind, number>> = {
  sampled: SAMPLE_RATE / SAMPLED_PERIOD,
  speech: SAMPLE_RATE / SPEECH_PERIOD,
};

export const SAMPLED_SILENCE = 0x80;

/** The samples of a sound from its bytes in the ROM. */
export const decode = (kind: SoundKind, bytes: Uint8Array): Int16Array =>
  kind === "speech"
    ? filterSpeech(decodeSpeech(bytes), sampleRates.speech)
    : Int16Array.from(bytes, (byte) => (byte - SAMPLED_SILENCE) << 8);

/** A decoded sound: mono, at full volume. */
export class RomSound {
  /** From -32768 to 32767. */
  public readonly samples: Int16Array;
  /** Samples per second: 11186 for sampled sounds, and 22372 for speech. */
  public readonly sampleRate: number;

  constructor(
    public readonly kind: SoundKind,
    /** Where the sound is in the ROM: its bank and address. `formatAddress()` gives it as text. */
    public readonly address: number,
    bytes: Uint8Array,
  ) {
    this.samples = decode(kind, bytes);
    this.sampleRate = sampleRates[kind];
  }

  /** The length in seconds. */
  public get duration(): number {
    return this.samples.length / this.sampleRate;
  }

  /** A complete WAV file: mono, 16 bits. */
  public toWav(): Uint8Array {
    const { samples, sampleRate } = this;
    return writeWav({ samples, sampleRate });
  }
}
