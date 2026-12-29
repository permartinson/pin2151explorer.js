/** What the instructions in the tracks do, in a made-up game. */
import { describe, expect, test } from "vitest";
import { Pin2151Explorer } from "../src/Pin2151Explorer.js";
import type { Track } from "../src/Pin2151Explorer.js";
import {
  chooseInstrument,
  effect,
  end,
  makeRom,
  music,
  note,
  playSample,
} from "./helpers/madeUpRom.js";
import type { MadeUpGame } from "./helpers/madeUpRom.js";

const C4 = 0x3e;
/** Glides count from the lowest note that the chip has, and not in the numbers of the notes. */
const C4_SEMITONES = 47;
const squareWave = Array.from({ length: 4000 }, (_, i) => (i % 40 < 20 ? 0 : 0xff));
const word = (value: number) => [(value >> 8) & 0xff, value & 0xff];
const semitones = (count: number) => word(count * 0x100);

interface Options extends Pick<MadeUpGame, "glideStep" | "hasSilentInstruments"> {
  readonly isEffect?: boolean;
}

function trackOf({ isEffect = false, ...program }: Options, ...instructions: number[][]): Track {
  const bytes = [chooseInstrument(), ...instructions, end()];
  const { u18, u15 } = makeRom({
    ...program,
    commands: [[isEffect ? 4 : 1, 0]],
    music: isEffect ? [] : [{ 0: music(...bytes) }],
    effects: isEffect ? [{ 0: effect(...bytes) }] : [],
    samples: [squareWave],
  });
  const track = Pin2151Explorer.load([u18, u15]).tracks.get(0);
  if (!track) throw new Error("There is no track.");
  return track;
}

const inMusic = (...instructions: number[][]) => trackOf({}, ...instructions);
const pitches = (track: Track) => track.notes.map(({ pitch }) => pitch);
const volumes = (track: Track) => track.notes.map(({ volume }) => volume);
describe("instructions", () => {
  test("transpose a channel, all music and all effects", () => {
    const play = note(C4, 5);
    expect(pitches(inMusic([0x29, ...semitones(2)], play, [0x27, ...semitones(-3)], play))).toEqual(
      [62, 59],
    );
    expect(pitches(inMusic([0x2d, ...semitones(12)], play, [0x2b, ...semitones(1)], play))).toEqual(
      [72, 73],
    );
    // An effect decides with an instruction if it is transposed with the others.
    const follow = [[0x2e, ...semitones(5)], play, [0x30], play, [0x31], play];
    expect(pitches(trackOf({ isEffect: true }, ...follow))).toEqual([60, 65, 60]);
  });

  test("keep the pitch of the music when it transposes the effects", () => {
    const { writes } = inMusic(note(C4, 5), [0x2e, ...semitones(5)], [0x2c, ...semitones(1)]);
    const keyCodes = writes.filter(({ register }) => register === 0x28).map(({ value }) => value);
    expect(keyCodes.length).toBeGreaterThan(1);
    expect(new Set(keyCodes).size).toBe(1);
  });

  test("silence the last note before another instrument, in effects only in some games", () => {
    const isSilenced = (options: Options) =>
      trackOf(options, note(C4, 5), chooseInstrument())
        .writes.slice(-40)
        .some(({ register, value }) => register === 0xe0 && value === 0x0f);
    expect(isSilenced({})).toBe(true);
    expect(isSilenced({ isEffect: true })).toBe(false);
    expect(isSilenced({ isEffect: true, hasSilentInstruments: true })).toBe(true);
  });

  test("change the tempo", () => {
    const { notes } = inMusic(note(C4, 20), [0x38, 0x20], note(C4, 20), [0x39, 0x20], note(C4, 20));
    const [first, second, third] = notes.map(({ duration }) => duration);
    expect(second / first).toBeCloseTo(0.5, 1);
    expect(third / first).toBeCloseTo(1, 1);
  });

  test("make notes shorter than their length", () => {
    const { notes } = inMusic(note(C4, 20), [0x3b, 10], [0x3a, C4, ...word(20)], note(C4, 5));
    expect(notes[1].duration / notes[0].duration).toBeCloseTo(0.5, 1);
    expect(notes[2].time - notes[1].time).toBeCloseTo(notes[0].duration, 1);
  });

  test("use the same length for many notes", () => {
    const { notes } = inMusic(
      ...[
        [0x24, ...word(10)],
        [0x25, C4],
        [0x26, ...word(10)],
        [0x25, C4],
      ],
      note(C4, 5),
    );
    expect(notes[1].duration / notes[0].duration).toBeCloseTo(2, 0);
  });

  test("lower the volume at once and in steps", () => {
    const [before, after] = volumes(inMusic(note(C4, 5), [0x0f, 20], note(C4, 5)));
    expect(before - after).toBe(20);
    // Four steps of 5, with 2 ticks after each, and then a last one of 1.
    const inSteps = inMusic([0x2f, 4, 5, ...word(2), 1], note(C4, 30), note(C4, 5));
    expect(volumes(inSteps)[1]).toBe(before - 21);
  });

  test("glide to another pitch", () => {
    // Ten steps of a tenth of a semitone, and then a last one to get to the next semitone.
    const glide = [0x1f, C4_SEMITONES, 0, ...word(10), 1, ...word(25), 1, ...word(6)];
    const track = inMusic(note(C4, 1), glide, [0x1b, ...word(80)]);
    const samples = track.toSamples().subarray(55930 / 2, (55930 / 2) * 2);
    const crossings = samples.filter((value, i) => i > 0 && value >= 0 && samples[i - 1] < 0);
    // Half a second of C#4, 277.2 Hz. C4 would be 131.
    expect(Math.abs(crossings.length - 138.6)).toBeLessThan(2);
  });

  test("glide with steps that take as long as the program says", () => {
    // 20 steps, and then a last one of a tick
    const glide = [0x1f, C4_SEMITONES, 0, ...word(20), ...word(10), 1, ...word(0)];
    const lengthWith = (glideStep: number) => {
      const { notes, tickDuration } = trackOf({ glideStep }, note(C4, 1), glide, note(C4, 1));
      return (notes[1].time - notes[0].time) / tickDuration;
    };
    expect(lengthWith(7)).toBeCloseTo(1 + 20 * 7 + 1, 0);
    expect(lengthWith(8)).toBeCloseTo(1 + 20 * 8 + 1, 0);
  });

  test("change the volume of the sampled sounds", () => {
    const loudness = (change: number) =>
      trackOf({ isEffect: true }, [0x22, change], playSample(0, 60))
        .toSamples()
        .subarray(0.15 * 55930, 0.3 * 55930)
        .reduce((highest, sample) => Math.max(highest, Math.abs(sample)), 0);
    expect(loudness(0x20)).toBeGreaterThan(0);
    expect(loudness(0x40) / loudness(0x20)).toBeCloseTo(2, 0);
  });
});
