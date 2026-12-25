import { expect, test } from "vitest";
import { RomSound } from "../src/Pin2151Explorer.js";

test("a WAV file has the length and the samples", () => {
  const file = new RomSound("sampled", 0, new Uint8Array([0x81, 0x7f])).toWav();
  expect(file).toHaveLength(48);
  expect(new DataView(file.buffer).getUint32(24, true)).toBe(11186);
  expect([...file.subarray(44)]).toEqual([0, 1, 0, 255]);
});
