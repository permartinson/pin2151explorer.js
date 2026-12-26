/**
 * Replaces sounds in every game in the ROM folder, and reads the changed files again. What the
 * games' own sound programs make of them has been tried by hand in an emulator.
 */
import { describe, expect, test } from "vitest";
import { Pin2151Explorer } from "../src/Pin2151Explorer.js";
import type { Rom, SoundKind } from "../src/Pin2151Explorer.js";
import { games, loadGame, readFiles, romDir } from "./helpers/roms.js";

const SAMPLES_PER_BYTE = { sampled: 1, speech: 8 };

function reload(rom: Rom, game: string): Rom {
  const files = readFiles(game);
  for (const { inputIndex, bytes } of rom.changedFiles) files[inputIndex] = bytes;
  return Pin2151Explorer.load(files);
}

/** Every sound, with the tracks that play it, in an order that doesn't depend on its place. */
const contents = (rom: Rom) =>
  Array.from({ length: rom.sounds.count }, (_, index) => {
    const samples = rom.sounds.get(index)?.samples ?? [];
    const sum = samples.reduce((hash, sample) => (Math.imul(hash, 31) + sample) | 0, 0);
    return `${rom.sounds.info(index)?.tracks.join()}: ${samples.length} ${sum}`;
  }).sort();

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
