/**
 * Compares the sound chip with ymfm, sample by sample. The fingerprints were made with ymfm from
 * the same made-up numbers.
 */
import { createHash } from "node:crypto";
import { expect, test } from "vitest";
import { Ym2151 } from "../src/synth/Ym2151.js";
import { makeRegisterWrites } from "./helpers/madeUpRegisters.js";

const LENGTH = 100_000;
const fingerprints = [
  "f97c4a87695d0656",
  "5eefc4426debde87",
  "a4ea7330480c8719",
  "ba2e116c1e107007",
  "dc7a7ca86d9d1cc0",
  "f10e00f9f4cc1724",
];

function play(seed: number): Int16Array {
  const writes = makeRegisterWrites(seed, LENGTH);
  const chip = new Ym2151();
  const samples = new Int16Array(LENGTH * 2);
  let next = 0;
  for (let i = 0; i < LENGTH; i++) {
    for (; writes[next]?.time <= i; next++) chip.write(writes[next].register, writes[next].value);
    chip.clock();
    samples[2 * i] = chip.left;
    samples[2 * i + 1] = chip.right;
  }
  return samples;
}

test.each(fingerprints.map((fingerprint, i) => [i + 1, fingerprint]))(
  "the sound chip gives the same samples as ymfm, sequence %i",
  (seed, fingerprint) => {
    const hash = createHash("sha256")
      .update(play(Number(seed)))
      .digest("hex");
    expect(hash.slice(0, 16)).toBe(fingerprint);
  },
);
