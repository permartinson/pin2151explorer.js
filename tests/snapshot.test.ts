/**
 * Compares what the library finds in every game in the ROM folder with a saved file in
 * tests/snapshots/, so that a change in the output is always noticed. The files have fingerprints,
 * never sounds or notes. To make them again after an intended change: npm run test:update
 */
import { createHash } from "node:crypto";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { formatAddress, formatTrackNumber } from "../src/Pin2151Explorer.js";
import type { Rom, Track } from "../src/Pin2151Explorer.js";
import { gameId, games, loadGame, romDir } from "./helpers/roms.js";

/** Playing every track takes minutes, so only the short ones are compared as audio. */
const LONGEST_PLAYED = 1;

const fingerprint = (data: Uint8Array | string) =>
  createHash("sha1").update(data).digest("hex").slice(0, 12);

function describeSound(rom: Rom, index: number): string {
  const info = rom.sounds.info(index);
  const sound = rom.sounds.get(index);
  if (!info || !sound) return `${index}: damaged`;
  const { kind, address, size, tracks } = info;
  const playedBy = `${tracks.length} tracks from ${formatTrackNumber(tracks[0])}`;
  return `${index}: ${kind} ${formatAddress(address)}, ${size} bytes, ${playedBy}: ${fingerprint(sound.toWav())}`;
}

function describeTrack(track: Track): string {
  const { number, kind, notes, sounds, duration, loop, isCut } = track;
  const parts = [
    kind,
    `${notes.length} notes`,
    `${sounds.length} sounds`,
    `${duration.toFixed(2)} s`,
    ...(loop ? [`loop from ${loop.startTime.toFixed(2)}`] : []),
    ...(isCut ? ["cut"] : []),
  ];
  const audio = duration < LONGEST_PLAYED ? ` ${fingerprint(track.toWav())}` : "";
  return `${formatTrackNumber(number)}: ${parts.join(", ")}: ${fingerprint(track.toText())}${audio}`;
}

function describeGame(rom: Rom): string {
  const files = rom.files.map(
    ({ chip, size, checksum }) => `${chip}: ${size} bytes, valid ${checksum.isValid}`,
  );
  const sounds = Array.from({ length: rom.sounds.count }, (_, i) => describeSound(rom, i));
  const instruments = [...rom.instruments].map(
    ({ number, tracks, bytes }) => `${number}: ${tracks.length} tracks: ${fingerprint(bytes)}`,
  );
  return [
    rom.game.name ?? "Unknown game",
    ...files,
    ...["", "# Sounds", ...sounds],
    ...["", "# Instruments", ...instruments],
    ...["", "# Tracks", ...[...rom.tracks].map(describeTrack)],
    "",
  ].join("\n");
}

describe("snapshot", () => {
  if (games.length === 0) test.skip(`no games found in ${romDir}`, () => {});
  for (const game of games) {
    test(game, { timeout: 60_000 }, async () => {
      const file = join(__dirname, "snapshots", `${gameId(game)}.txt`);
      await expect(describeGame(loadGame(game))).toMatchFileSnapshot(file);
    });
  }
});
