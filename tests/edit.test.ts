import { describe, expect, test } from "vitest";
import { EncodedSound, Pin2151Explorer, Pin2151ExplorerError } from "../src/Pin2151Explorer.js";
import type { Rom } from "../src/Pin2151Explorer.js";
import type { SpeechOptions } from "../src/Pin2151Explorer.js";
import { prepareSpeech } from "../src/sounds/prepareSpeech.js";
import { balance, command, effect, end, makeRom, playSample } from "./helpers/madeUpRom.js";
import type { MadeUpRom } from "./helpers/madeUpRom.js";

const RATE = 22372;
const SPEECH = 0;
const FIRST = 1;
const LAST = 2;

/** A phrase, two sampled sounds, and then empty space. Two tracks play the first of them. */
const files = makeRom({
  commands: [
    [4, 0],
    [7, 0],
    [4, 1],
  ],
  effects: [
    { 8: effect(playSample(0, 100), command(1), end()) },
    { 8: effect(playSample(0, 100), playSample(2, 100), end()) },
  ],
  samples: [Array<number>(1000).fill(0x90), [], Array<number>(500).fill(0x70)],
  phrases: [Array<number>(800).fill(0x33)],
  speech: [[0]],
});

const load = ({ u18, u15 }: MadeUpRom = files) => Pin2151Explorer.load([u18, u15]);

/** The game as it is after the changes have been saved. */
function reload(rom: Rom): Rom {
  const input = [files.u18, files.u15];
  for (const { inputIndex, bytes } of rom.changedFiles) input[inputIndex] = bytes;
  return Pin2151Explorer.load(input);
}

const ramp = (length: number) => Int16Array.from({ length }, (_, i) => ((i % 200) - 100) * 0x100);

/** Something like a voice: a tone with overtones that gets louder and softer. */
const voice = (seconds: number) =>
  Int16Array.from({ length: seconds * RATE }, (_, i) => {
    const phase = (2 * Math.PI * 150 * i) / RATE;
    const loudness = 6000 * Math.sin((Math.PI * i) / (seconds * RATE));
    return loudness * [1, 3, 6, 11].reduce((sum, k) => sum + Math.sin(k * phase) / Math.sqrt(k), 0);
  });

function codeOf(action: () => unknown): string {
  try {
    action();
  } catch (error) {
    if (error instanceof Pin2151ExplorerError) return error.code;
    throw error;
  }
  return "no error";
}

function replace(rom: Rom, index: number, samples: Int16Array): EncodedSound {
  const sound = rom.sounds.encode(index, samples);
  rom.sounds.edit(index, sound);
  return sound;
}

describe("editing sounds", () => {
  test("puts a shorter sound in the same place, and changes nothing before edit()", () => {
    const rom = load();
    const sound = rom.sounds.encode(FIRST, ramp(700));
    expect(sound).toMatchObject({ kind: "sampled", size: 700, sampleRate: 11186 });
    expect(rom.changedFiles).toEqual([]);

    const { address } = rom.sounds.info(FIRST) ?? {};
    rom.sounds.edit(FIRST, sound);
    expect(rom.sounds.info(FIRST)).toMatchObject({ address, size: 700, isEdited: true });
    expect(rom.sounds.get(FIRST)?.samples).toEqual(ramp(700));
  });

  test("leaves the lists as they are when the length is the same", () => {
    const rom = load();
    replace(rom, FIRST, ramp(1000));
    expect(rom.changedFiles.map(({ chip }) => chip)).toEqual(["U15"]);
  });

  test("moves a longer sound to empty space, for all tracks that play it", () => {
    const rom = load();
    const before = rom.sounds.info(FIRST);
    const speech = rom.sounds.get(SPEECH);
    const { samples } = replace(rom, FIRST, ramp(5000));

    expect(rom.sounds.info(FIRST)?.address).not.toBe(before?.address);
    expect(rom.sounds.info(FIRST)?.originalAddress).toBe(before?.address);
    expect(rom.changedFiles.map(({ chip }) => chip)).toEqual(["U18", "U15"]);
    const saved = reload(rom);
    expect(saved.files.every(({ checksum }) => checksum.isValid)).toBe(true);
    for (const number of [0, 2]) {
      const [played] = saved.tracks.get(number)?.sounds ?? [];
      expect(saved.sounds.get(played.sound)?.samples).toEqual(samples);
    }
    const others = [...saved.sounds].filter((sound) => sound?.kind === "speech");
    expect(others.map((sound) => sound?.samples)).toEqual([speech?.samples]);
  });

  test("lets a sound grow into the empty space after it", () => {
    const rom = load();
    const { address } = rom.sounds.info(LAST) ?? {};
    replace(rom, LAST, ramp(5000));
    expect(rom.sounds.info(LAST)).toMatchObject({ address, size: 5000 });
  });

  test("shows the change in tracks that were read before", () => {
    const rom = load();
    const track = rom.tracks.get(0);
    expect(track?.sounds[0].duration).toBeLessThan(0.1);
    replace(rom, FIRST, ramp(1100));
    expect(track?.sounds[0]).toMatchObject({ sound: FIRST });
    expect(track?.sounds[0].address).toBe(rom.sounds.info(FIRST)?.address);
  });

  test("can be undone, one at a time or all at once", () => {
    const rom = load();
    const before = [...rom.sounds].map((sound) => sound?.samples);
    replace(rom, FIRST, ramp(5000));
    replace(rom, LAST, ramp(3000));
    rom.sounds.revert(FIRST);
    expect(rom.sounds.info(FIRST)).toMatchObject({ isEdited: false, size: 1000 });
    expect(rom.sounds.get(LAST)?.samples).toEqual(ramp(3000));
    rom.sounds.revert();
    expect([...rom.sounds].map((sound) => sound?.samples)).toEqual(before);
    expect(rom.changedFiles).toEqual([]);
  });

  test("keeps a checksum that was wrong from the start", () => {
    const u15 = files.u15.slice();
    u15[0x7000] ^= 1;
    const rom = load({ ...files, u15 });
    replace(rom, FIRST, ramp(700));
    const [u18, changed] = rom.changedFiles;
    const { checksum } = Pin2151Explorer.load([u18.bytes, changed.bytes]).files[1];
    expect(checksum.invalidParts).toEqual([0]);
  });
});

describe("room", () => {
  test("is what is left in the largest empty space", () => {
    const rom = load();
    const { room } = rom.sounds.info(FIRST) ?? { room: 0 };
    // A whole part, without its first two bytes, its last byte, the margin and what isn't played.
    expect(room).toBe(0x8000 - 3 - 16 - 1);
    // Three parts of U15 are empty, so there is still one after two sounds have been moved.
    for (const index of [FIRST, LAST]) replace(rom, index, ramp(room));
    replace(rom, SPEECH, ramp(8 * 200));
    expect(rom.sounds.info(SPEECH)?.room).toBe(room);
  });

  test("is needed, and nothing changes without it", () => {
    const rom = load();
    const { room } = rom.sounds.info(FIRST) ?? { room: 0 };
    expect(codeOf(() => rom.sounds.encode(FIRST, ramp(room + 1)))).toBe("no-room");
    const large = rom.sounds.encode(FIRST, ramp(room));
    const other = makeRom({
      commands: [[4, 0]],
      effects: [{ 8: effect(playSample(0, 10), end()) }],
      samples: [Array<number>(1000).fill(0x90)],
    });
    // Without a single empty byte.
    other.u15.forEach((byte, i) => byte === 0xff && (other.u15[i] = 0xfe));
    const u15 = balance(other.u15, [0xbc, 0xbd, 0xbe, 0xbf]);
    const full = load({ ...other, u15 });
    expect(full.sounds.info(0)?.room).toBe(1000);
    expect(codeOf(() => full.sounds.edit(0, large))).toBe("no-room");
    expect(full.changedFiles).toEqual([]);
  });
});

describe("encoding", () => {
  test("rounds sampled sounds to 8 bits", () => {
    const { bytes } = load().sounds.encode(FIRST, Int16Array.of(0, 0x7f, 0x80, 0x7fff, -0x8000));
    expect([...bytes]).toEqual([0x80, 0x80, 0x81, 0xff, 0]);
  });

  test("makes speech that sounds like the samples", () => {
    const samples = voice(0.5);
    const sound = load().sounds.encode(SPEECH, samples);
    expect(sound.size).toBe(Math.ceil(samples.length / 8));
    const energyOf = (values: Float64Array) => values.reduce((sum, value) => sum + value ** 2, 0);
    const wanted = prepareSpeech(samples, RATE);
    // Only the treble is a little lower.
    const loudness = energyOf(wanted) / energyOf(Float64Array.from(samples));
    expect(loudness).toBeGreaterThan(0.85);
    expect(loudness).toBeLessThan(1);
    const wrong = energyOf(wanted.map((value, i) => value - sound.samples[i]));
    // The noise is 16 dB below the sound.
    expect(10 * Math.log10(energyOf(wanted) / wrong)).toBeGreaterThan(16);
  });

  test("can leave out the changes that are made for a voice", () => {
    const samples = voice(0.5);
    const { sounds } = load();
    const noiseOf = (options: SpeechOptions) => {
      const played = sounds.encode(SPEECH, samples, options).samples;
      return samples.reduce((sum, value, i) => sum + (value - played[i]) ** 2, 0);
    };
    const hidden = noiseOf({ prepareVoice: false });
    expect(noiseOf({ hideNoise: false, prepareVoice: false })).toBeLessThan(0.9 * hidden);
    // The prepared voice has the same frequencies, but at other times.
    expect(noiseOf({ hideNoise: false })).toBeGreaterThan(2 * hidden);

    const { bytes } = sounds.encode(SPEECH, samples, { hideNoise: true, prepareVoice: true });
    expect(bytes).toEqual(sounds.encode(SPEECH, samples).bytes);
  });

  test("tells what is wrong", () => {
    const { sounds } = load();
    expect(codeOf(() => sounds.encode(FIRST, new Int16Array()))).toBe("invalid-sound");
    expect(codeOf(() => sounds.encode(FIRST, [1] as unknown as Int16Array))).toBe("invalid-sound");
    expect(codeOf(() => sounds.encode(9, ramp(10)))).toBe("damaged");
    const speech = sounds.encode(SPEECH, ramp(80));
    expect(codeOf(() => sounds.edit(FIRST, speech))).toBe("invalid-sound");
    const withoutU15 = Pin2151Explorer.load([files.u18]);
    expect(withoutU15.sounds.info(FIRST)?.room).toBe(0);
    expect(codeOf(() => withoutU15.sounds.encode(FIRST, ramp(10)))).toBe("damaged");
  });
});
