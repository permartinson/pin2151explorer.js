import { RomSound, sampleRates, SAMPLED_SILENCE } from "./RomSound.js";
import type { SoundKind } from "./RomSound.js";
import { encodeSpeech } from "./encodeSpeech.js";
import type { SpeechOptions } from "./encodeSpeech.js";

/**
 * A new sound in the game's own format, ready for `rom.sounds.edit()`. The samples are what the
 * game will play, so this is what to listen to before changing anything.
 */
export class EncodedSound extends RomSound {
  constructor(
    kind: SoundKind,
    address: number,
    /** The sound as it is stored in the ROM. */
    public readonly bytes: Uint8Array,
  ) {
    super(kind, address, bytes);
  }

  /** How many bytes it takes. */
  public get size(): number {
    return this.bytes.length;
  }
}

export const encode = (
  kind: SoundKind,
  samples: Int16Array,
  options?: SpeechOptions,
): Uint8Array =>
  kind === "speech"
    ? encodeSpeech(samples, sampleRates.speech, options)
    : Uint8Array.from(samples, (sample) =>
        Math.min(0xff, Math.round(sample / 0x100) + SAMPLED_SILENCE),
      );
