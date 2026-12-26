import type { Recording } from "../rom/RomContext.js";

/** One number written to the YM2151. Times are in samples: 55,930 per second. */
export interface RegisterWrite {
  readonly time: number;
  /** The tick that it was meant for. */
  readonly tick: number;
  readonly register: number;
  readonly value: number;
}

/** Something that happens to the sampled sounds or the speech. */
export type RecordingEvent = { readonly tick: number } & (
  | { readonly time: number; readonly type: "sample"; readonly recording: Recording }
  | { readonly time: number; readonly type: "sample-stop" }
  /** From 0 to 255. */
  | { readonly time: number; readonly type: "sample-volume"; readonly volume: number }
  | { readonly time: number; readonly type: "speech"; readonly recording: Recording }
  | { readonly time: number; readonly type: "speech-stop" }
);

export interface NoteEvent {
  readonly time: number;
  readonly channel: number;
  /** In semitones, where 60 is C4 (middle C), and 69 is A4, 440 Hz. */
  readonly pitch: number;
  /** True for a note that continues from the one before without a new attack. */
  readonly isTied: boolean;
  /** The number of the instrument, if the track has chosen one. */
  readonly instrument: number | undefined;
  /** From 0 to 127. */
  readonly volume: number;
}

/** The end of the last note on a channel. */
export interface NoteEnd {
  readonly time: number;
  readonly channel: number;
}
