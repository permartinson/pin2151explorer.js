import { describe, expect, test } from "vitest";
import { formatAddress, Pin2151Explorer } from "../src/Pin2151Explorer.js";
import {
  chooseInstrument,
  command,
  effect,
  end,
  instrument,
  makeRom,
  music,
  note,
  phrase,
  playSample,
} from "./helpers/madeUpRom.js";

const SILENCE = 0x55;
const { u18, u15 } = makeRom({
  commands: [
    [4, 0],
    [7, 0],
    [4, 1],
  ],
  effects: [
    { 8: effect(playSample(0, 10), command(1), end()) },
    { 1: effect(note(0x3e, 5), end()) },
  ],
  samples: [[0x80, 0xff, 0x00]],
  phrases: [Array<number>(100).fill(0xff), [SILENCE, SILENCE], Array<number>(100).fill(0)],
  speech: [[2, 1, 0]],
});
const rom = Pin2151Explorer.load([u18, u15]);

describe("sounds", () => {
  test("are those that the tracks play, without silence, in the order of their addresses", () => {
    const sounds = Array.from({ length: rom.sounds.count }, (_, index) => rom.sounds.info(index));
    expect(sounds.map((info) => info && [info.kind, formatAddress(info.address)])).toEqual([
      ["speech", "BC:4002"],
      ["speech", "BC:406A"],
      ["sampled", "BC:40CF"],
    ]);
    // The first effect starts the speech with a command.
    expect(sounds.map((info) => info?.tracks)).toEqual([[0, 1], [0, 1], [0]]);
    expect(sounds[2]).toMatchObject({ chip: "U15", offset: 0xcf, size: 3, sampleRate: 11186 });
    expect(rom.sounds.info(3)).toBeNull();
    expect(rom.sounds.get(3)).toBeNull();
  });

  test("give the samples of sampled sounds", () => {
    const sound = rom.sounds.get(2);
    expect([...(sound?.samples ?? [])]).toEqual([0, 0x7f00, -0x8000]);
    expect(sound?.duration).toBeCloseTo(3 / 11186);
  });

  test("decode speech, where bits that are 1 go down", () => {
    const [down, up] = [rom.sounds.get(0), rom.sounds.get(1)];
    expect(down?.samples).toHaveLength(800);
    expect(down?.sampleRate).toBe(22372);
    expect(Math.min(...(down?.samples ?? []))).toBeLessThan(-20000);
    expect(Math.max(...(up?.samples ?? []))).toBeGreaterThan(20000);
  });

  test("can be used in a loop", () => {
    expect([...rom.sounds].map((sound) => sound?.kind)).toEqual(["speech", "speech", "sampled"]);
  });
});

describe("instruments", () => {
  const { instruments } = Pin2151Explorer.load(
    Object.values(
      makeRom({
        commands: [[1, 0]],
        music: [{ 0: music(chooseInstrument(), note(0x3e, 5), phrase(0), end()) }],
        phrases: [[1]],
      }),
    ),
  );

  test("are those that the tracks use", () => {
    expect(instruments.count).toBe(1);
    expect(instruments.numbers).toEqual([0]);
    expect(instruments.get(1)).toBeNull();
    expect([...instruments]).toHaveLength(1);
  });

  test("have names for the settings", () => {
    const found = instruments.get(0);
    expect(found).toMatchObject({ algorithm: 7, feedback: 0, tracks: [0] });
    expect([...(found?.bytes ?? [])]).toEqual(instrument);
    // The third in the registers is the second in the algorithms.
    expect(found?.operators.map(({ multiple }) => multiple)).toEqual([1, 2, 1, 1]);
    expect(found?.operators.map(({ totalLevel }) => totalLevel)).toEqual([0x20, 0x10, 0x10, 8]);
    expect(found?.operators[0]).toMatchObject({
      attackRate: 0x1f,
      sustainLevel: 1,
      releaseRate: 8,
    });
  });
});
