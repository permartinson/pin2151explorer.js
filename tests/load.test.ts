import { describe, expect, test } from "vitest";
import { Pin2151Explorer, Pin2151ExplorerError } from "../src/Pin2151Explorer.js";
import { chooseInstrument, end, makeRom, music, note } from "./helpers/madeUpRom.js";

const { u18, u15 } = makeRom({
  commands: [
    [1, 0],
    [7, 0],
  ],
  music: [{ 0: music(chooseInstrument(), note(0x3e, 10), end()) }],
  phrases: [[1, 2, 3]],
  speech: [[0]],
});

/** The code of the error that `action` throws. */
function codeOf(action: () => unknown): string {
  try {
    action();
  } catch (error) {
    if (error instanceof Pin2151ExplorerError) return error.code;
    throw error;
  }
  return "no error";
}

const changed = (file: Uint8Array, position: number, ...bytes: number[]) => {
  const copy = file.slice();
  copy.set(bytes, position);
  return copy;
};

describe("load", () => {
  test("finds the files in any order and ignores the others", () => {
    const rom = Pin2151Explorer.load([new Uint8Array(0x80000), u15, new Uint8Array(3), u18]);
    expect(rom.files.map(({ chip, inputIndex }) => [chip, inputIndex])).toEqual([
      ["U18", 3],
      ["U15", 1],
    ]);
    expect(rom.files.every(({ checksum }) => checksum.isValid)).toBe(true);
    expect(rom.missing).toEqual([]);
    expect(rom.size).toBe(0x40000);
    expect(rom.game.name).toBeUndefined();
  });

  test("finds the list of checksums if the program reads it with another register", () => {
    const files = makeRom({ commands: [[1, 0]], music: [{}], usesY: true });
    const rom = Pin2151Explorer.load([files.u18, files.u15]);
    expect(rom.files.map(({ checksum }) => checksum.isValid)).toEqual([true, true]);
  });

  test("accepts the same file twice", () => {
    expect(Pin2151Explorer.load([u18, u15, u18, u15]).files).toHaveLength(2);
  });

  test("loads a changed file, and tells which part has the wrong checksum", () => {
    const rom = Pin2151Explorer.load([u18, changed(u15, 0x9000, 1)]);
    expect(rom.files.map(({ checksum }) => checksum)).toEqual([
      { isValid: true, invalidParts: [] },
      { isValid: false, invalidParts: [0x8000] },
    ]);
  });

  test("reads what it can when a file is missing", () => {
    const rom = Pin2151Explorer.load([u18]);
    expect(rom.missing).toEqual(["U15"]);
    expect(rom.tracks.get(0)?.notes).toHaveLength(1);
    expect(rom.sounds.get(0)).toBeNull();
    expect(rom.sounds.info(0)).toMatchObject({ chip: "U15", size: 3, offset: undefined });
    expect(
      rom.tracks
        .get(1)
        ?.toSamples()
        .every((sample) => sample === 0),
    ).toBe(true);
  });

  test("copies the files", () => {
    const own = u15.slice();
    const rom = Pin2151Explorer.load([u18, own]);
    const before = rom.sounds.get(0)?.samples;
    own.fill(0xff);
    expect(rom.sounds.get(0)?.samples).toEqual(before);
  });

  test("tells what is wrong with the files", () => {
    const withoutTempo = changed(u18, 0x1dd42, 0, 0, 0, 0);
    expect(codeOf(() => Pin2151Explorer.load([]))).toBe("not-a-sound-rom");
    expect(codeOf(() => Pin2151Explorer.load([new Uint8Array(0x20000)]))).toBe("not-a-sound-rom");
    expect(codeOf(() => Pin2151Explorer.load(u18 as unknown as Uint8Array[]))).toBe(
      "not-a-sound-rom",
    );
    expect(codeOf(() => Pin2151Explorer.load([u15]))).toBe("missing-u18");
    expect(codeOf(() => Pin2151Explorer.load([u18, changed(u18, 0x5000, 1)]))).toBe(
      "several-games",
    );
    expect(codeOf(() => Pin2151Explorer.load([u15, withoutTempo]))).toBe("unsupported-format");
  });
});
