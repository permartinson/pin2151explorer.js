/**
 * Compares the music and the effects with the games' own sound programs. The files in
 * tests/reference/ were made by running each game's program for a minute in an emulator, and
 * writing down what it did with the YM2151. They have a line for each track: its number, and for
 * each channel the number of notes and a fingerprint of them. A note is its key code, and how the
 * operators are connected and tuned when it starts. How loud they are isn't compared: when it is
 * changed little by little, a note can start one step before or after.
 */
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import type { RegisterWrite } from "../src/player/events.js";
import { Banks } from "../src/rom/banks.js";
import { chooseFiles } from "../src/rom/chooseFiles.js";
import { RomContext } from "../src/rom/RomContext.js";
import { readSoundProgram } from "../src/rom/soundProgram.js";
import { registers } from "../src/synth/registers.js";
import { SAMPLE_RATE } from "../src/time.js";
import { followTrack } from "../src/tracks/followTrack.js";
import type { Playback } from "../src/tracks/followTrack.js";
import { InstructionReader } from "../src/tracks/instructions.js";
import { gameId, games, readFiles, romDir } from "./helpers/roms.js";

/** What was played in the emulator, in samples. */
const LONGEST = 60 * SAMPLE_RATE;
const ALL_OPERATORS = 0x78;
const CONNECTION_MASK = 0x3f;
const { key, keyCode, connection, multiple } = registers;

/** What the registers of a channel are when each of its notes starts. */
function findNotes(writes: readonly RegisterWrite[]): string[][] {
  const values = new Uint8Array(0x100);
  const notes: string[][] = Array.from({ length: 8 }, () => []);
  for (const { register, value } of writes) {
    if (register !== key) values[register] = value;
    else if ((value & ALL_OPERATORS) === ALL_OPERATORS) {
      const channel = value & 7;
      const settings = [0, 8, 16, 24].map((operator) => values[multiple + operator + channel]);
      const note = [
        values[keyCode + channel],
        values[connection + channel] & CONNECTION_MASK,
        ...settings,
      ];
      notes[channel].push(note.map((number) => number.toString(16)).join(" "));
    }
  }
  return notes;
}

function loadContext(game: string): RomContext {
  const { data } = chooseFiles(readFiles(game));
  const program = readSoundProgram(data.get("U18") ?? new Uint8Array());
  if (!program) throw new Error("The sound program can't be read.");
  return new RomContext(new Banks(data), program);
}

/** The writes, with the part that repeats as many times as it takes to play for a minute. */
function playLong({ writes, loop }: Playback): RegisterWrite[] {
  if (!loop) return [...writes];
  const repeated = writes.filter(({ time }) => time >= loop.start);
  const passes = Math.ceil(LONGEST / (loop.end - loop.start));
  return [...writes, ...Array.from({ length: passes }, () => repeated).flat()];
}

/** Finds the same number of notes on each channel as in the line from the reference. */
function describeAs(line: string, notes: readonly string[][]): string {
  const [number, ...channels] = line.split(" ");
  const found = channels.map((text) => {
    const [channel, count] = text.split(":").map(Number);
    const compared = notes[channel].slice(0, count);
    const hash = createHash("sha256").update(compared.join("\n")).digest("hex").slice(0, 8);
    return `${channel}:${compared.length}:${hash}`;
  });
  return [number, ...found].join(" ");
}

describe("reference", () => {
  if (games.length === 0) test.skip(`no games found in ${romDir}`, () => {});
  for (const game of games) {
    const file = join(__dirname, "reference", `${gameId(game)}.txt`);
    test.skipIf(!existsSync(file))(`${game} plays the same notes as the game itself`, () => {
      const ctx = loadContext(game);
      const reader = new InstructionReader(ctx);
      const lines = readFileSync(file, "utf8").trim().split("\n");
      const commands = ctx.readCommands();
      const found = lines.map((line) => {
        const command = commands.get(parseInt(line, 16));
        const writes = command ? playLong(followTrack(ctx, reader, command)) : [];
        return describeAs(line, findNotes(writes));
      });
      expect(found).toEqual(lines);
    });
  }
});
