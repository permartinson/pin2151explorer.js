import { describe, expect, test } from "vitest";
import { EncodedSound, Pin2151Explorer, Pin2151ExplorerError } from "../src/Pin2151Explorer.js";
import type { Rom } from "../src/Pin2151Explorer.js";
import { command, effect, end, makeRom, phrase } from "./helpers/madeUpRom.js";
import type { MadeUpGame, MadeUpRom } from "./helpers/madeUpRom.js";

const KB = 1024;
const PREFIX = [0x18, 0] as const;

const game: MadeUpGame = {
  commands: [[7, 0], PREFIX],
  extraCommands: [
    [7, 1],
    [4, 0],
    [7, 0],
  ],
  effects: [{ 8: effect(phrase(1), command(0), end()) }],
  phrases: [Array<number>(800).fill(0x33), Array<number>(400).fill(0x35)],
  speech: [[0], [1, 0]],
  empty: [[0xe800, 0xe900]],
};
const files = makeRom(game);

const load = ({ u18, u15 }: MadeUpRom = files) => Pin2151Explorer.load([u18, u15]);

/** The game as it is after the changes have been saved. */
function reload(rom: Rom): Rom {
  const saved = [files.u18, files.u15];
  for (const { inputIndex, bytes } of rom.changedFiles) saved[inputIndex ?? saved.length] = bytes;
  return Pin2151Explorer.load(saved);
}

const wave = (length: number) =>
  Int16Array.from({ length }, (_, i) => 8000 * Math.sin(i / 12) * Math.sin(i / 900));
const areValid = (rom: Rom) => rom.files.every(({ checksum }) => checksum.isValid);
const played = (rom: Rom, number: number) => {
  const [sound] = rom.tracks.get(number)?.sounds ?? [];
  return rom.sounds.get(sound.sound)?.samples;
};
const oldTracks = (rom: Rom) =>
  [0, 0x7a00, 0x7a01, 0x7a02].map((it) => rom.tracks.get(it)?.toText());

function codeOf(action: () => unknown): string {
  try {
    action();
  } catch (error) {
    if (error instanceof Pin2151ExplorerError) return error.code;
    throw error;
  }
  return "no error";
}

describe("added speech", () => {
  test("gets a number of its own, and leaves everything else as it was", () => {
    const rom = load();
    const before = oldTracks(rom);
    expect(rom.tracks.unusedNumbers.slice(0, 2)).toEqual([0x7a03, 0x7a04]);
    const sounds = [4000, 6000].map((length) => rom.sounds.encodeNew(wave(length)));
    const indexes = sounds.map((sound) => rom.sounds.add(sound));
    expect(indexes).toEqual([2, 3]);
    expect(rom.sounds.info(2)).toMatchObject({
      kind: "speech",
      originalAddress: 0x1000000,
      size: 500,
      isEdited: true,
      tracks: [0x7a03],
    });
    expect(rom.sounds.info(3)?.tracks).toEqual([0x7a04]);
    expect(rom.tracks.unusedNumbers[0]).toBe(0x7a05);
    expect(rom.tracks.get(0x7a04)?.kind).toBe("speech");
    for (const it of [rom, reload(rom)]) {
      expect(areValid(it)).toBe(true);
      expect(it.tracks.numbers).toEqual([0, 0x7a00, 0x7a01, 0x7a02, 0x7a03, 0x7a04]);
      expect(oldTracks(it)).toEqual(before);
      expect(played(it, 0x7a03)).toEqual(sounds[0].samples);
      expect(played(it, 0x7a04)).toEqual(sounds[1].samples);
    }
  });

  test("can be replaced, and stays when others are put back, until everything is", () => {
    const rom = load();
    const index = rom.sounds.add(rom.sounds.encodeNew(wave(4000)));
    const longer = rom.sounds.encode(index, wave(8000));
    rom.sounds.edit(index, longer);
    rom.sounds.revert(index);
    rom.sounds.revert();
    expect(rom.sounds.get(index)?.samples).toEqual(longer.samples);
    expect(played(reload(rom), 0x7a03)).toEqual(longer.samples);
    rom.revert();
    expect([rom.sounds.count, rom.tracks.count, rom.changedFiles]).toEqual([2, 4, []]);
    expect(rom.sounds.add(longer)).toBe(2);
  });

  test("stays when a ROM is added or made larger, before and after", () => {
    const rom = load();
    const [first, second] = [4000, 5000].map((length) => rom.sounds.encodeNew(wave(length)));
    rom.sounds.add(first);
    rom.expand("U15", 256 * KB);
    rom.expand("U14", 128 * KB);
    rom.sounds.add(second);
    rom.expand("U18", 256 * KB);
    for (const it of [rom, reload(rom)]) {
      expect(areValid(it)).toBe(true);
      expect(played(it, 0x7a03)).toEqual(first.samples);
      expect(played(it, 0x7a04)).toEqual(second.samples);
    }
  });

  test("needs empty space for the sound and the lists", () => {
    const rom = load();
    expect(rom.sounds.largestNewRoom).toBeGreaterThan(30 * KB);
    expect(codeOf(() => rom.sounds.encodeNew(wave(300_000)))).toBe("no-room");
    const small = rom.sounds.encodeNew(wave(800));
    let count = 0;
    while (rom.sounds.largestNewRoom > 0) {
      rom.sounds.add(small);
      count++;
    }
    expect(count).toBeGreaterThan(5);
    const [before] = rom.changedFiles;
    expect(codeOf(() => rom.sounds.add(small))).toBe("no-room");
    expect(rom.changedFiles[0].bytes).toEqual(before.bytes);
    expect(rom.sounds.count).toBe(2 + count);
    expect(played(reload(rom), 0x7a03)).toEqual(small.samples);
  });

  test("leaves everything as it was if only the lists have room", () => {
    const rom = load();
    rom.sounds.add(rom.sounds.encodeNew(wave(800)));
    const [before] = rom.changedFiles;
    const tooLong = new EncodedSound("speech", 0, new Uint8Array(40 * KB).fill(0x33));
    expect(codeOf(() => rom.sounds.add(tooLong))).toBe("no-room");
    expect([rom.sounds.count, rom.tracks.count]).toEqual([3, 5]);
    expect(rom.changedFiles[0].bytes).toEqual(before.bytes);
  });

  test("can't be a sampled sound, or be added where the game has no such numbers", () => {
    const rom = load();
    const sampled = new EncodedSound("sampled", 0, new Uint8Array(100));
    expect(codeOf(() => rom.sounds.add(sampled))).toBe("invalid-sound");
    const without = load(makeRom({ ...game, commands: [[7, 0]], extraCommands: undefined }));
    expect(without.sounds.largestNewRoom).toBe(0);
    expect(without.tracks.unusedNumbers).toEqual([]);
    expect(codeOf(() => without.sounds.encodeNew(wave(800)))).toBe("no-room");
  });
});
