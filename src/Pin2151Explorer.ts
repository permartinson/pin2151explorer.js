import { Rom } from "./rom/Rom.js";

export { formatAddress, formatTrackNumber } from "./hex.js";
export type { Instrument, Instruments, Operator } from "./instruments/Instruments.js";
export { EncodedMusic } from "./music/EncodedMusic.js";
export type { NewMusic, NewMusicEvent, NewMusicSound } from "./music/NewMusic.js";
export { Pin2151ExplorerError } from "./Pin2151ExplorerError.js";
export type { Pin2151ExplorerErrorCode } from "./Pin2151ExplorerError.js";
export type { Chip } from "./rom/banks.js";
export { Rom } from "./rom/Rom.js";
export type { ChangedFile, GameInfo } from "./rom/Rom.js";
export type { Expansion } from "./rom/expansion.js";
export type { RomChecksum, RomFile } from "./rom/RomFile.js";
export { EncodedSound } from "./sounds/EncodedSound.js";
export { RomSound } from "./sounds/RomSound.js";
export type { SpeechOptions } from "./sounds/encodeSpeech.js";
export type { SoundKind } from "./sounds/RomSound.js";
export type { SoundInfo, Sounds } from "./sounds/Sounds.js";
export { SAMPLE_RATE } from "./time.js";
export type {
  NextTrack,
  Track,
  TrackAudioOptions,
  TrackLoop,
  TrackNote,
  TrackSound,
  TrackWavOptions,
  TrackWrite,
} from "./tracks/Track.js";
export type { TrackKind } from "./tracks/TrackCatalog.js";
export type { Tracks } from "./tracks/Tracks.js";

export class Pin2151Explorer {
  private constructor() {}

  /**
   * Reads the sound ROMs of a game: U18, and U15 and U14 if the game has them, in any order. Other
   * files are ignored. Copies the data, and throws a Pin2151ExplorerError if U18 is missing or
   * can't be read.
   */
  public static load(files: readonly Uint8Array[]): Rom {
    return Rom.load(files);
  }
}
