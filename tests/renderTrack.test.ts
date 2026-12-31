import { describe, expect, test } from "vitest";
import type { Playback } from "../src/tracks/followTrack.js";
import { renderChunks, renderTrack } from "../src/tracks/renderTrack.js";

test("speech that starts in the same place but has another length is played by itself", () => {
  const speech = (time: number, end: number) => ({
    ...{ type: "speech" as const, time, tick: 0 },
    recording: { bank: 0, start: 0, end, entry: 0 },
  });
  const isLoud = (samples: Int16Array) => samples.some((sample) => Math.abs(sample) > 100);
  const [short, long, later] = [10, 1000, 10_000];
  const samples = renderTrack(
    {
      ...{ writes: [], notes: [], noteEnds: [], end: 40_000, isCut: false, tickLength: 640 },
      ...{ loop: undefined, loopTicks: undefined, nextMusic: undefined },
      recordings: [speech(0, short), speech(later, long)],
    },
    1,
    ({ start, end }) => new Uint8Array(end - start).fill(0xff),
  );
  expect(isLoud(samples.subarray(later + 5000, later + 15_000))).toBe(true);
});

describe("chunks", () => {
  const play = (recordings: Playback["recordings"], end: number, loop?: Playback["loop"]) => {
    const playback = {
      ...{ writes: [], notes: [], noteEnds: [], isCut: false, tickLength: 640 },
      ...{ loop, loopTicks: undefined, nextMusic: undefined, end, recordings },
    };
    const read = () => Uint8Array.from({ length: 4000 }, (_, i) => (i & 16 ? 0xff : 0));
    return {
      whole: renderTrack(playback, 2, read),
      chunks: [...renderChunks(playback, 2, read)],
    };
  };
  const sample = (time: number) => ({
    ...{ type: "sample" as const, time, tick: 0 },
    recording: { bank: 0, start: 0, end: 4000, entry: 0 },
  });
  const quarter = 13_982;

  test("are a quarter of a second each, and together the whole track", () => {
    const { whole, chunks } = play([sample(100)], 40_000, { start: 10_000, end: 40_000 });
    expect(chunks.map(({ length }) => length)).toEqual([...Array<number>(5).fill(quarter), 90]);
    expect(chunks.flatMap((chunk) => [...chunk])).toEqual([...whole]);
  });

  test("have what is heard after the end, but not the silence after it", () => {
    const { whole, chunks } = play([sample(quarter - 100)], quarter);
    expect(whole.length).toBeGreaterThan(quarter + 15_000);
    expect(whole.length).toBeLessThan(quarter + 40_000);
    expect(chunks.slice(0, -1).every(({ length }) => length === quarter)).toBe(true);
    expect(chunks.flatMap((chunk) => [...chunk])).toEqual([...whole]);
  });

  test("are none for a track without anything", () => {
    expect(play([], 0).chunks).toEqual([]);
  });
});
