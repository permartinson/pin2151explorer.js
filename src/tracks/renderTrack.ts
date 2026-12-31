import type { RecordingEvent } from "../player/events.js";
import type { Recording } from "../rom/RomContext.js";
import { decode } from "../sounds/RomSound.js";
import { Ym2151 } from "../synth/Ym2151.js";
import { SAMPLE_RATE, SAMPLED_PERIOD, SPEECH_PERIOD } from "../time.js";
import type { Playback } from "./followTrack.js";

/**
 * How loud the three sources are, from the resistors on the sound board, as in PinMAME. The two
 * sides of the YM2151 are mixed to one.
 */
const YM_LEVEL = 0.16;
const SAMPLED_LEVEL = 0.7;
/** From 8 bits without a sign to half of 16 bits. */
const SAMPLED_SCALE = SAMPLED_LEVEL * (0x101 / 2);
/** The sampled sounds don't have their middle at 0. This takes away what is below 10 Hz. */
const DC_FILTER = 1 - (2 * Math.PI * 10) / SAMPLE_RATE;
/** How long the last notes can fade after the end of a track. */
const MAX_FADE = 3 * SAMPLE_RATE;
/** The fade is over when nothing has been louder than this for that long. */
const INAUDIBLE = 2;
const SILENCE_AT_END = SAMPLE_RATE / 10;
const SAMPLED_SILENCE = 0x80;
/** A quarter of a second. */
const CHUNK_SIZE = Math.floor(SAMPLE_RATE / 4);

/** Reads the bytes of a recording, or undefined if they aren't in the loaded files. */
export type ReadRecording = (recording: Recording) => Uint8Array | undefined;

/** Plays a track with everything mixed: 55,930 samples per second. */
export function renderTrack(
  playback: Playback,
  passes: number,
  readRecording: ReadRecording,
): Int16Array {
  return join([...renderChunks(playback, passes, readRecording)]);
}

/**
 * The same samples a little at a time, all chunks but the last with `CHUNK_SIZE`. They are made
 * when they are asked for, so the first is there long before the whole track would be.
 */
export function* renderChunks(
  playback: Playback,
  passes: number,
  readRecording: ReadRecording,
): Generator<Int16Array, void, undefined> {
  const { loop } = playback;
  const end = loop ? loop.start + passes * (loop.end - loop.start) : playback.end;
  const longest = loop ? end : end + MAX_FADE;
  const nextSample = createMixer(playback, passes, readRecording);
  // What comes after the last sound that is heard isn't a part of the track, so it waits here
  // until something more is heard.
  const waiting = new Int16Array(CHUNK_SIZE + SILENCE_AT_END);
  let start = 0;
  let lastHeard = end;
  for (let i = 0; i < longest && i - lastHeard < SILENCE_AT_END; i++) {
    const sample = nextSample(i);
    waiting[i - start] = sample;
    if (i > end && Math.abs(sample) > INAUDIBLE) lastHeard = i;
    if (Math.min(i + 1, lastHeard) - start < CHUNK_SIZE) continue;
    yield waiting.slice(0, CHUNK_SIZE);
    waiting.copyWithin(0, CHUNK_SIZE);
    start += CHUNK_SIZE;
  }
  if (lastHeard > start) yield waiting.slice(0, lastHeard - start);
}

/** Gives the samples of a track one by one, from the first. */
function createMixer(playback: Playback, passes: number, readRecording: ReadRecording) {
  const writes = repeat(playback.writes, playback, passes);
  const events = repeat(playback.recordings, playback, passes);
  const chip = new Ym2151();
  const recordings = new RecordingMixer(readRecording);
  let nextWrite = 0;
  let nextEvent = 0;
  return (time: number): number => {
    for (; writes[nextWrite]?.time <= time; nextWrite++) {
      chip.write(writes[nextWrite].register, writes[nextWrite].value);
    }
    for (; events[nextEvent]?.time <= time; nextEvent++) recordings.apply(events[nextEvent]);
    chip.clock();
    const mixed = YM_LEVEL * (chip.left + chip.right) + recordings.next();
    return Math.max(-0x8000, Math.min(0x7fff, Math.round(mixed)));
  };
}

function join(chunks: readonly Int16Array[]): Int16Array {
  const samples = new Int16Array(chunks.reduce((sum, { length }) => sum + length, 0));
  chunks.forEach((chunk, i) => samples.set(chunk, i * CHUNK_SIZE));
  return samples;
}

/** The events of the intro, and then those in the loop once for each pass. */
function repeat<T extends { readonly time: number }>(
  events: readonly T[],
  { loop }: Playback,
  passes: number,
): readonly T[] {
  if (!loop || passes === 1) return events;
  const length = loop.end - loop.start;
  const inLoop = events.filter(({ time }) => time >= loop.start);
  const repeats = Array.from({ length: passes - 1 }, (_, i) =>
    inLoop.map((event) => ({ ...event, time: event.time + (i + 1) * length })),
  );
  return [...events, ...repeats.flat()];
}

/** A recording that is played a little at a time, with a straight line between its samples. */
class Playing {
  private position = 0;

  constructor(
    private readonly samples: ArrayLike<number>,
    private readonly period: number,
  ) {}

  /** Undefined after the end. */
  public next(): number | undefined {
    const index = Math.floor(this.position / this.period);
    if (index >= this.samples.length) return undefined;
    const fraction = this.position / this.period - index;
    this.position++;
    const value = this.samples[index];
    const next = index + 1 < this.samples.length ? this.samples[index + 1] : value;
    return value + fraction * (next - value);
  }
}

/** The sampled sounds and the speech. There is never more than one of each at a time. */
class RecordingMixer {
  private readonly decodedSpeech = new Map<string, Int16Array>();
  private sample: Playing | undefined;
  private speech: Playing | undefined;
  private volume = 0xff;
  /** The converter for the sampled sounds keeps the last value when nothing is played. */
  private level = SAMPLED_SILENCE;
  private lastLevel = SAMPLED_SILENCE;
  private filtered = 0;

  constructor(private readonly read: ReadRecording) {}

  public apply(event: RecordingEvent) {
    switch (event.type) {
      case "sample": {
        const bytes = this.read(event.recording);
        this.sample = bytes && new Playing(bytes, SAMPLED_PERIOD);
        break;
      }
      case "sample-stop":
        this.sample = undefined;
        break;
      case "sample-volume":
        this.volume = event.volume;
        break;
      case "speech":
        this.speech = this.startSpeech(event.recording);
        break;
      case "speech-stop":
        this.speech = undefined;
        break;
    }
  }

  public next(): number {
    const sampled = this.sample?.next();
    if (sampled === undefined) this.sample = undefined;
    else this.level = (sampled * this.volume) / 0x100;
    this.filtered = DC_FILTER * (this.filtered + this.level - this.lastLevel);
    this.lastLevel = this.level;
    const speech = this.speech?.next();
    if (speech === undefined) this.speech = undefined;
    return this.filtered * SAMPLED_SCALE + (speech ?? 0);
  }

  private startSpeech(recording: Recording): Playing | undefined {
    const bytes = this.read(recording);
    if (!bytes) return undefined;
    const { bank, start, end } = recording;
    const key = [bank, start, end].join();
    const samples = this.decodedSpeech.get(key) ?? decode("speech", bytes);
    this.decodedSpeech.set(key, samples);
    return new Playing(samples, SPEECH_PERIOD);
  }
}
