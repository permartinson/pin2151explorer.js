/**
 * Replaces sounds and makes the ROMs larger in every game in the ROM folder, and reads the changed
 * files again. What the games' own sound programs make of them has been tried by hand in an
 * emulator.
 */
import { describe, expect, test } from "vitest";
import { Pin2151Explorer } from "../src/Pin2151Explorer.js";
import type { Rom, SoundKind } from "../src/Pin2151Explorer.js";
import { games, loadGame, readFiles, romDir } from "./helpers/roms.js";

const SAMPLES_PER_BYTE = { sampled: 1, speech: 8 };

function reload(rom: Rom, game: string): Rom {
  const files = readFiles(game);
  for (const { inputIndex, bytes } of rom.changedFiles) files[inputIndex ?? files.length] = bytes;
  return Pin2151Explorer.load(files);
}

/** Every sound, with the tracks that play it, in an order that doesn't depend on its place. */
const contents = (rom: Rom) =>
  Array.from({ length: rom.sounds.count }, (_, index) => {
    const samples = rom.sounds.get(index)?.samples ?? [];
    const sum = samples.reduce((hash, sample) => (Math.imul(hash, 31) + sample) | 0, 0);
    return `${rom.sounds.info(index)?.tracks.join()}: ${samples.length} ${sum}`;
  }).sort();

const addressesOf = (rom: Rom) =>
  Array.from({ length: rom.sounds.count }, (_, index) => rom.sounds.info(index)?.address);

const countWrongParts = (rom: Rom) =>
  rom.files.reduce((sum, { checksum }) => sum + checksum.invalidParts.length, 0);

/** Replaces the first sound of the kind with one that is as long as there is room for, or 1 s. */
function replaceFirst(rom: Rom, kind: SoundKind): void {
  const index = [...rom.sounds].findIndex((sound) => sound?.kind === kind);
  const info = rom.sounds.info(index);
  if (!info) throw new Error(`no ${kind} sound`);
  const length = Math.min(info.room * SAMPLES_PER_BYTE[kind], info.sampleRate);
  const samples = Int16Array.from({ length }, (_, i) => 9000 * Math.sin(i / 8));
  rom.sounds.edit(index, rom.sounds.encode(index, samples));
}

describe("editing the sounds of a game", () => {
  if (games.length === 0) test.skip(`no games found in ${romDir}`, () => {});
  for (const game of games) {
    test(game, { timeout: 60_000 }, () => {
      const rom = loadGame(game);
      const before = contents(rom);
      replaceFirst(rom, "sampled");
      replaceFirst(rom, "speech");
      const saved = reload(rom, game);
      expect(saved.game).toEqual(rom.game);
      expect(saved.missing).toEqual([]);
      expect(saved.files).toEqual(rom.files);
      const after = contents(saved);
      expect(after.filter((sound) => !before.includes(sound))).toHaveLength(2);
      rom.sounds.revert();
      expect(rom.changedFiles).toEqual([]);
    });
  }
});

describe("making the sound ROMs of a game larger", () => {
  if (games.length === 0) test.skip(`no games found in ${romDir}`, () => {});
  for (const game of games) {
    test(game, { timeout: 60_000 }, () => {
      const rom = loadGame(game);
      const before = [rom.tracks.toText(), ...contents(rom)];
      const addresses = addressesOf(rom);
      const wrongParts = countWrongParts(rom);
      for (const { chip, sizes } of rom.expansions) rom.expand(chip, Math.max(...sizes));
      expect([rom.tracks.toText(), ...contents(rom)]).toEqual(before);
      expect(rom.files.map(({ size }) => size)).toEqual([0x80000, 0x80000, 0x80000]);

      const saved = reload(rom, game);
      expect(saved.game).toEqual(rom.game);
      expect(saved.files.map(({ chip, size }) => [chip, size])).toEqual(
        rom.files.map(({ chip, size }) => [chip, size]),
      );
      expect(addressesOf(saved)).toEqual(addresses);
      expect([saved.tracks.toText(), ...contents(saved)]).toEqual(before);
      expect(countWrongParts(saved)).toBe(wrongParts);
      expect(saved.expansions).toEqual([]);

      rom.updateChecksums();
      expect(countWrongParts(reload(rom, game))).toBe(0);
      rom.revert();
      expect(rom.changedFiles).toEqual([]);
    });
  }
});
