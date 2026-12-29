/** Damaged files must give a Pin2151ExplorerError or null, never another error or an endless loop. */
import { describe, expect, test } from "vitest";
import { Pin2151Explorer, Pin2151ExplorerError } from "../src/Pin2151Explorer.js";
import {
  call,
  chooseInstrument,
  command,
  effect,
  end,
  endLoop,
  jump,
  loop,
  makeRom,
  music,
  note,
  phrase,
  playSample,
  rest,
} from "./helpers/madeUpRom.js";
import type { MadeUpRom } from "./helpers/madeUpRom.js";

const ROUNDS = 300;

/** Numbers that look random but are the same every time. */
function* randomNumbers(seed: number): Generator<number, never> {
  for (let value = seed; ;) {
    value = (Math.imul(value, 1103515245) + 12345) & 0x7fffffff;
    yield value >> 8;
  }
}

/** `withAudio` also plays the short tracks, which takes longer. */
function readEverything({ u18, u15 }: MadeUpRom, withAudio = true): string {
  try {
    const rom = Pin2151Explorer.load([u18, u15]);
    for (let i = 0; i < rom.sounds.count; i++) rom.sounds.info(i);
    for (const sound of rom.sounds) sound?.toWav();
    expect([...rom.instruments].length).toBeLessThanOrEqual(rom.instruments.count);
    for (const track of rom.tracks) {
      track.toText();
      if (withAudio && track.duration < 1) track.toWav();
    }
    return "read";
  } catch (error) {
    if (error instanceof Pin2151ExplorerError) return error.code;
    throw error;
  }
}

describe("damaged ROMs", () => {
  test("with random bytes in the lists, the tracks and the sounds", () => {
    const { u18, u15 } = makeRom({
      commands: [
        [1, 0],
        [4, 0],
        [7, 0],
      ],
      music: [
        {
          0: music(
            chooseInstrument(),
            loop(0),
            note(0x3e, 10),
            loop(2),
            rest(5),
            endLoop(),
            endLoop(),
          ),
          8: music(loop(0), playSample(0, 20), endLoop()),
        },
      ],
      effects: [{ 3: effect(chooseInstrument(), note(0x50, 5), command(2), phrase(0), end()) }],
      samples: [[1, 2, 3]],
      phrases: [[1, 2, 3, 4]],
      speech: [[0, 0]],
    });
    const random = randomNumbers(1);
    const outcomes = new Set<string>();
    for (let round = 0; round < ROUNDS; round++) {
      const damaged = { u18: u18.slice(), u15: u15.slice() };
      const [start, size] = round % 5 === 0 ? [0, 0x20] : [0x100, 0xe0];
      damaged.u18[start + (random.next().value % size)] = random.next().value & 0xff;
      outcomes.add(readEverything(damaged, round % 10 === 0));
    }
    expect(outcomes).toContain("read");
  });

  test("with a loop that takes no time", () => {
    for (const voice of [music(loop(0), endLoop()), music(jump(0x4100)), music(call(0x4100))]) {
      const rom = makeRom({ commands: [[1, 0]], music: [{ 0: voice }] });
      expect(readEverything(rom)).toBe("read");
    }
  });

  test("with a loop that goes backwards in time", () => {
    // The program has times as signed numbers, so FFF0 is 16 ticks back
    const voice = music(chooseInstrument(), loop(0), note(0x3e, 5), rest(0xfff0), endLoop());
    const { u18, u15 } = makeRom({ commands: [[1, 0]], music: [{ 0: voice }] });
    const track = Pin2151Explorer.load([u18, u15]).tracks.get(0);
    expect(track?.duration).toBeLessThan(5);
    expect(track?.isCut).toBe(false);
  });

  test("with commands that start themselves", () => {
    const start = music(chooseInstrument(), note(0x3e, 1), command(0), end());
    expect(readEverything(makeRom({ commands: [[1, 0]], music: [{ 0: start }] }))).toBe("read");
  });

  test("with so many loops inside each other that the track would take years", () => {
    const loops = Array.from({ length: 4 }, () => loop(255));
    const ends = Array.from({ length: 4 }, () => endLoop());
    const voice = music(chooseInstrument(), ...loops, note(0x3e, 90), ...ends, end());
    const { u18, u15 } = makeRom({ commands: [[1, 0]], music: [{ 0: voice }] });
    const track = Pin2151Explorer.load([u18, u15]).tracks.get(0);
    expect(track?.isCut).toBe(true);
    expect(track?.duration).toBeGreaterThan(590);
  });
});
