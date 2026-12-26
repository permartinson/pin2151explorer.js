/**
 * Writes the notes of the music in every game in the ROM folder as new music, and compares. What the
 * games' own sound programs make of them has been tried by hand in an emulator.
 */
import { describe, expect, test } from "vitest";
import { Pin2151ExplorerError } from "../src/Pin2151Explorer.js";
import type { Rom, Track } from "../src/Pin2151Explorer.js";
import { toNewMusic } from "./helpers/newMusic.js";
import { games, loadGame, romDir } from "./helpers/roms.js";

const CHANNELS = 8;
/** Some music is long, and one time through it is enough. */
const LONGEST = 120;

/** The pitches of the first notes on each channel. The loop can start at another place. */
const pitchesOf = ({ notes }: Track, count: readonly number[]) =>
  count.map((length, channel) =>
    notes
      .filter((note) => note.channel === channel)
      .slice(0, length)
      .map(({ pitch }) => pitch),
  );

/** Returns false if there isn't room for the music. */
function rewrite(rom: Rom, track: Track): boolean {
  const newMusic = toNewMusic(rom, track);
  const encoded = rom.tracks.encode(track.number, newMusic);
  try {
    rom.tracks.edit(track.number, encoded);
  } catch (error) {
    if (error instanceof Pin2151ExplorerError && error.code === "no-room") return false;
    throw error;
  }
  return true;
}

describe("new music in a game", () => {
  if (games.length === 0) test.skip(`no games found in ${romDir}`, () => {});
  for (const game of games) {
    test(game, { timeout: 120_000 }, () => {
      const rom = loadGame(game);
      let written = 0;
      for (const track of rom.tracks) {
        if (track.kind !== "music" || track.isCut || track.duration > LONGEST) continue;
        if (track.notes.length === 0) continue;
        const { notes } = track;
        if (!rewrite(rom, track)) continue;
        const edited = rom.tracks.get(track.number);
        const count = Array.from({ length: CHANNELS }, (_, channel) => {
          const inChannel = (list: Track["notes"]) =>
            list.filter((note) => note.channel === channel).length;
          return Math.min(inChannel(notes), inChannel(edited?.notes ?? []));
        });
        expect(edited && pitchesOf(edited, count)).toEqual(pitchesOf(track, count));
        rom.tracks.revert();
        written++;
      }
      expect(written).toBeGreaterThan(0);
      expect(rom.changedFiles).toEqual([]);
    });
  }
});
