import { expect, test } from "vitest";
import { renderTrack } from "../src/tracks/renderTrack.js";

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
