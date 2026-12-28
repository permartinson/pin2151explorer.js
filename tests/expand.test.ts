import { describe, expect, test } from "vitest";
import { Pin2151Explorer, Pin2151ExplorerError } from "../src/Pin2151Explorer.js";
import type { Chip, Rom } from "../src/Pin2151Explorer.js";
import {
  chooseInstrument,
  effect,
  end,
  makeRom,
  music,
  note,
  playSample,
} from "./helpers/madeUpRom.js";
import type { MadeUpRom } from "./helpers/madeUpRom.js";

const KB = 1024;
const SPEECH = 0;
const SAMPLED = 1;

const files = makeRom({
  commands: [
    [1, 0],
    [7, 0],
    [4, 0],
  ],
  music: [{ 0: music(chooseInstrument(), note(0x3e, 10), end()) }],
  effects: [{ 8: effect(playSample(0, 100), end()) }],
  samples: [Array<number>(1000).fill(0x90)],
  phrases: [Array<number>(800).fill(0x33)],
  speech: [[0]],
  empty: [[0xe800, 0xe900]],
});

const load = ({ u18, u15 }: MadeUpRom = files) => Pin2151Explorer.load([u18, u15]);

/** The game as it is after the changes have been saved, also with the ROMs that were added. */
function reload(rom: Rom, input: readonly Uint8Array[] = [files.u18, files.u15]): Rom {
  const saved = [...input];
  for (const { inputIndex, bytes } of rom.changedFiles) saved[inputIndex ?? saved.length] = bytes;
  return Pin2151Explorer.load(saved);
}

const sizes = (rom: Rom) => rom.files.map(({ chip, size }) => [chip, size / KB]);
const areValid = (rom: Rom) => rom.files.every(({ checksum }) => checksum.isValid);
const ramp = (length: number) => Int16Array.from({ length }, (_, i) => ((i % 200) - 100) * 0x100);
const replace = (rom: Rom, index: number, length: number) =>
  rom.sounds.edit(index, rom.sounds.encode(index, ramp(length)));

/** What the game plays and where its sounds are, but not in which position in the file. */
const contents = (rom: Rom) => [
  rom.tracks.toText(),
  ...[...rom.sounds].map((sound) => [sound?.address, sound?.samples]),
];

function codeOf(action: () => unknown): string {
  try {
    action();
  } catch (error) {
    if (error instanceof Pin2151ExplorerError) return error.code;
    throw error;
  }
  return "no error";
}

describe("larger and more sound ROMs", () => {
  test("tells which sizes there are", () => {
    expect(load().expansions).toEqual([
      { chip: "U18", size: 128 * KB, sizes: [256 * KB, 512 * KB] },
      { chip: "U15", size: 128 * KB, sizes: [256 * KB, 512 * KB] },
      { chip: "U14", size: 0, sizes: [128 * KB, 256 * KB, 512 * KB] },
    ]);
    // Without the file, its size isn't known
    const withoutU15 = Pin2151Explorer.load([files.u18]);
    expect(withoutU15.expansions.map(({ chip }) => chip)).toEqual(["U18", "U14"]);
  });

  test.each<[Chip, number]>([
    ["U14", 512],
    ["U14", 128],
    ["U15", 512],
    ["U15", 256],
    ["U18", 512],
  ])("%s with %i kB leaves everything as it was, also in the saved files", (chip, size) => {
    const rom = load();
    const before = contents(rom);
    rom.expand(chip, size * KB);
    expect(sizes(rom)).toContainEqual([chip, size]);
    expect(rom.size).toBe(rom.files.reduce((sum, file) => sum + file.size, 0));
    expect(contents(rom)).toEqual(before);
    expect(areValid(rom)).toBe(true);

    const saved = reload(rom);
    expect(saved.missing).toEqual([]);
    expect(sizes(saved)).toEqual(sizes(rom));
    expect(areValid(saved)).toBe(true);
    expect(contents(saved)).toEqual(before);
    expect(saved.expansions).toEqual(rom.expansions);
  });

  test("only saves what has changed: U18 has the list of all parts", () => {
    const rom = load();
    rom.expand("U14", 512 * KB);
    expect(rom.changedFiles.map(({ chip, inputIndex }) => [chip, inputIndex])).toEqual([
      ["U18", 0],
      ["U14", undefined],
    ]);
  });

  test("checks the new parts", () => {
    const rom = load();
    rom.expand("U14", 512 * KB);
    const [u18, u14] = rom.changedFiles.map(({ bytes }) => bytes);
    u14[0x10000] ^= 1;
    const saved = Pin2151Explorer.load([u18, files.u15, u14]);
    expect(saved.files[2].checksum.invalidParts).toEqual([0x10000]);
  });

  test("gives room for a longer sound, and keeps the changes from before", () => {
    const rom = load();
    replace(rom, SPEECH, 4000);
    replace(rom, SAMPLED, 25_000);
    const before = contents(rom);
    rom.expand("U15", 512 * KB);
    expect(contents(rom)).toEqual(before);
    // The empty space where the sounds were is still in use, so another one can't be put on them
    rom.expand("U14", 256 * KB);
    expect(rom.sounds.info(SAMPLED)?.room).toBeGreaterThan(32_000);
    replace(rom, SAMPLED, 32_000);
    expect(rom.sounds.get(SAMPLED)?.samples).toEqual(ramp(32_000));
    expect(rom.sounds.get(SPEECH)?.samples).toHaveLength(4000);

    const saved = reload(rom);
    expect(areValid(saved)).toBe(true);
    expect([...saved.sounds].map((sound) => sound?.samples.length).sort()).toEqual([32_000, 4000]);
  });

  test("keeps new music, which can use the same empty space as the list of parts", () => {
    const rom = load();
    const { duration, instruments } = rom.tracks.get(0) ?? {};
    const notes = [60, 64, 67].map((pitch, i) => {
      return { type: "note" as const, time: i / 5, pitch, instrument: 0, volume: 127 };
    });
    const bytes = rom.instruments.get(instruments?.[0] ?? 0)?.bytes ?? new Uint8Array();
    const music = rom.tracks.encode(0, { duration: 1, channels: [notes], instruments: [bytes] });
    const pitches = (it: Rom) => it.tracks.get(0)?.notes.map(({ pitch }) => pitch);
    expect(duration).toBeLessThan(1);
    rom.tracks.edit(0, music);
    rom.expand("U14", 512 * KB);
    expect(pitches(rom)).toEqual([60, 64, 67]);
    rom.tracks.revert();
    rom.tracks.edit(0, music);
    rom.expand("U18", 512 * KB);
    const saved = reload(rom);
    expect(areValid(saved)).toBe(true);
    expect(pitches(saved)).toEqual([60, 64, 67]);
  });

  test("a loaded game that is already larger can be made even larger", () => {
    const first = load();
    first.expand("U14", 128 * KB);
    const second = reload(first);
    second.expand("U18", 512 * KB);
    const input = [first.changedFiles[0].bytes, files.u15, first.changedFiles[1].bytes];
    const saved = reload(second, input);
    expect(sizes(saved)).toEqual([
      ["U18", 512],
      ["U15", 128],
      ["U14", 128],
    ]);
    expect(areValid(saved)).toBe(true);
    expect(contents(saved)).toEqual(contents(load()));
    second.revert();
    expect(second.changedFiles).toEqual([]);
  });

  test("revert() puts back everything, also when it was changed before and after", () => {
    const rom = load();
    const before = contents(rom);
    replace(rom, SAMPLED, 5000);
    rom.expand("U14", 512 * KB);
    rom.expand("U18", 256 * KB);
    replace(rom, SPEECH, 9000);
    rom.updateChecksums();
    rom.revert();
    expect(rom.changedFiles).toEqual([]);
    expect(rom.files).toEqual(load().files);
    expect(rom.expansions).toEqual(load().expansions);
    expect(contents(rom)).toEqual(before);
    // And it can be done again
    rom.expand("U14", 512 * KB);
    expect(areValid(reload(rom))).toBe(true);
  });

  test("throws and changes nothing if it can't be done", () => {
    const rom = load();
    expect(codeOf(() => rom.expand("U15", 128 * KB))).toBe("invalid-size");
    expect(codeOf(() => rom.expand("U14", 1024 * KB))).toBe("invalid-size");
    expect(codeOf(() => rom.expand("U13" as Chip, 512 * KB))).toBe("invalid-size");
    const full = load(makeRom({ commands: [[1, 0]] }));
    expect(codeOf(() => full.expand("U14", 512 * KB))).toBe("no-room");
    expect([...rom.changedFiles, ...full.changedFiles]).toEqual([]);
  });
});

describe("updateChecksums", () => {
  const withError = () => {
    const u15 = files.u15.slice();
    u15[0x9000] ^= 1;
    return { u18: files.u18, u15 };
  };

  test("does nothing with files that are right", () => {
    const rom = load();
    rom.updateChecksums();
    expect(rom.changedFiles).toEqual([]);
  });

  test("makes a wrong checksum right, and only when it is asked to", () => {
    const rom = load(withError());
    replace(rom, SPEECH, 800);
    expect(rom.files[1].checksum.invalidParts).toEqual([0x8000]);
    rom.updateChecksums();
    expect(areValid(rom)).toBe(true);
    replace(rom, SAMPLED, 5000);
    rom.expand("U15", 512 * KB);
    expect(areValid(rom)).toBe(true);
    expect(areValid(reload(rom))).toBe(true);
    rom.revert();
    expect(rom.files[1].checksum.isValid).toBe(false);
  });

  test("an error stays when the ROM gets larger", () => {
    const rom = load(withError());
    rom.expand("U15", 256 * KB);
    expect(rom.files[1].checksum.invalidParts).toEqual([0x28000]);
  });
});
