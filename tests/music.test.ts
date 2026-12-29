/** New music in a made-up game. */
import { describe, expect, test } from "vitest";
import { EncodedMusic, Pin2151Explorer, Pin2151ExplorerError } from "../src/Pin2151Explorer.js";
import type { NewMusic, NewMusicEvent, Rom, Track } from "../src/Pin2151Explorer.js";
import { joinFades } from "../src/music/fades.js";
import { waitStep } from "../src/music/Step.js";
import {
  call,
  command,
  chooseInstrument,
  effect,
  end,
  endLoop,
  instrument,
  loop,
  makeRom,
  music,
  note,
  playSample,
  rest,
  returnFromCall,
  tellGame,
  wait,
  waitingMusic,
} from "./helpers/madeUpRom.js";
import type { MadeUpRom } from "./helpers/madeUpRom.js";
import { toNewMusic } from "./helpers/newMusic.js";

const C4 = 0x3e;
const MUSIC = 0;
const OTHER = 1;
const EFFECT = 2;
const FULL = 127;
/** The time between two ticks with the tempo of the made-up game. */
const TICK = 640 / 55930;

/** The address of the return in the first music. New music only has calls if the old does. */
const RETURN = 0x4102;

const old = (pitch: number) => ({
  0: music(end(), returnFromCall()),
  1: music(
    chooseInstrument(),
    call(RETURN),
    loop(0),
    note(pitch, 100),
    note(pitch + 1, 100),
    endLoop(),
  ),
  8: music(loop(0), playSample(0, 100), rest(100), endLoop()),
  9: music(loop(0), waitingMusic(1, 0), rest(100), tellGame(7), rest(100), endLoop()),
});

const makeFiles = (
  empty: readonly (readonly [number, number])[] = [[0xc000, 0xd000]],
  hasNestedCalls = true,
) =>
  makeRom({
    hasNestedCalls,
    commands: [
      [1, 0],
      [1, 1],
      [4, 0],
    ],
    music: [old(C4), old(C4 + 8)],
    effects: [{ 0: effect(chooseInstrument(), note(C4, 20), end()) }],
    samples: [Array<number>(300).fill(0x90)],
    empty,
  });

const load = ({ u18, u15 }: MadeUpRom) => Pin2151Explorer.load([u18, u15]);

function trackOf(rom: Rom, number = MUSIC): Track {
  const track = rom.tracks.get(number);
  if (!track) throw new Error("There is no track.");
  return track;
}

/** Puts the music in the ROM, and returns the track as it is after the file has been saved. */
function replace(newMusic: NewMusic, files = makeFiles()): Track {
  const rom = load(files);
  rom.tracks.edit(MUSIC, rom.tracks.encode(MUSIC, newMusic));
  expect(rom.changedFiles.map(({ chip }) => chip)).toEqual(["U18"]);
  const saved = load({ ...files, u18: rom.changedFiles[0].bytes });
  expect(saved.files[0].checksum.isValid).toBe(true);
  expect(trackOf(saved, OTHER).notes).toEqual(trackOf(load(files), OTHER).notes);
  return trackOf(saved);
}

const instruments = [Uint8Array.from(instrument)];
const play = (step: number, pitch: number, volume = FULL): NewMusicEvent => ({
  type: "note",
  time: step * TICK,
  pitch,
  instrument: 0,
  volume,
});
const change = (step: number, changes: object): NewMusicEvent => ({
  type: "change",
  time: step * TICK,
  ...changes,
});
const off = (step: number): NewMusicEvent => ({ type: "off", time: step * TICK });

const song = (channel: readonly NewMusicEvent[], ticks: number, more: object = {}): NewMusic => ({
  duration: ticks * TICK,
  channels: [channel],
  instruments,
  ...more,
});

const pitches = ({ notes }: Track) => notes.map(({ pitch }) => pitch);
/** When something happens, in ticks after the first note. */
const ticksOf = (events: readonly { readonly time: number }[]) =>
  events.map(({ time }) => Math.round((time - events[0].time) / TICK));

function codeOf(action: () => unknown): string {
  try {
    action();
  } catch (error) {
    if (error instanceof Pin2151ExplorerError) return error.code;
    throw error;
  }
  return "no error";
}

describe("new music", () => {
  test("has the same notes in the ROM, and its loop", () => {
    const events = [play(0, 60), off(20), play(30, 61.5, 100), play(50, 72), off(90)];
    const track = replace(song(events, 100, { loopStartTime: 30 * TICK }));
    // The library finds the loop when it comes back to it, so it is played at least twice.
    expect(pitches(track).slice(0, 5)).toEqual([60, 61.5, 72, 61.5, 72]);
    expect(ticksOf(track.notes).slice(0, 5)).toEqual([0, 30, 50, 100, 120]);
    const [first, second] = track.notes.map(({ volume }) => volume);
    expect(first - second).toBe(27);
    expect(track.notes[0].duration / TICK).toBeCloseTo(20, 0);
    const { startTime = 0, endTime = 0 } = track.loop ?? {};
    expect((endTime - startTime) / TICK).toBeCloseTo(70, 1);
    expect(track.sounds).toEqual([]);
  });

  test("can be silent for longer than an instruction can wait", () => {
    const track = replace(song([play(0, 60), off(20), play(40000, 64), off(40020)], 40050));
    expect(pitches(track)).toEqual([60, 64]);
    expect(ticksOf(track.notes)).toEqual([0, 40000]);
  });

  test("ends if it has no loop", () => {
    const track = replace(song([play(0, 60), off(20)], 30));
    expect(track.loop).toBeUndefined();
    expect(track.notes).toHaveLength(1);
  });

  test("can change the pitch, the volume and the instrument during a note", () => {
    const other = Uint8Array.from(instrument);
    other[0] = 0xc4;
    other[6] = 0x30;
    const events = [
      play(0, 60),
      change(10, { pitch: 60.25 }),
      change(20, { volume: 90 }),
      change(30, { instrument: 1 }),
      off(40),
    ];
    const { notes, writes } = replace(song(events, 50, { instruments: [instruments[0], other] }));
    expect(notes.filter(({ isTied }) => !isTied)).toHaveLength(1);
    const last = (register: number, tick: number) =>
      writes.filter((write) => write.register === register && write.time < tick * TICK).pop()
        ?.value;
    // 16/64 of a semitone, in the highest bits.
    expect(last(0x30, 9)).toBe(0);
    expect(last(0x30, 19)).toBe(0x40);
    expect((last(0x78, 29) ?? 0) - (last(0x78, 19) ?? 0)).toBe(FULL - 90);
    expect((last(0x20, 39) ?? 0) & 7).toBe(4);
    expect(last(0x60, 39)).toBe(0x30);
  });

  test("puts a regular fade in one instruction", () => {
    const fade = (from: number) =>
      Array.from({ length: 20 }, (_, i) => change(from + 5 * i, { volume: FULL - i }));
    const rom = load(makeFiles());
    const events = [play(0, 60), ...fade(5), off(120)];
    const { size } = rom.tracks.encode(MUSIC, song(events, 130));
    expect(size).toBeLessThan(
      rom.tracks.encode(MUSIC, song([play(0, 60), off(120)], 130)).size + 15,
    );
    const levels = replace(song(events, 130)).writes.filter(({ register }) => register === 0x78);
    const [last] = levels.slice(-1);
    expect(last.value).toBe(0x08 + 19);
  });

  test("can play sampled sounds", () => {
    const track = replace(
      song([play(0, 60), off(20)], 100, {
        sounds: [
          { time: 10 * TICK, sound: 0, volume: 200 },
          { time: 40 * TICK, sound: 0 },
          { time: 41 * TICK, sound: null },
        ],
      }),
    );
    expect(track.sounds.map(({ volume }) => volume)).toEqual([200, 255]);
    expect(ticksOf(track.sounds)).toEqual([0, 30]);
    expect(track.sounds[1].duration).toBeLessThan(track.sounds[0].duration);
  });

  test("has the same volume of the sampled sounds each time through the loop", () => {
    const { loop: part, sounds } = replace(
      song([], 100, {
        loopStartTime: 50 * TICK,
        sounds: [
          { time: 0, sound: 0, volume: 200 },
          { time: 20 * TICK, sound: null },
          { time: 50 * TICK, sound: 0, volume: 150 },
        ],
      }),
    );
    expect(part && part.endTick - part.startTick).toBe(50);
    expect(sounds.map(({ volume }) => volume).slice(0, 2)).toEqual([200, 150]);
    expect(new Set(sounds.slice(1).map(({ volume }) => volume))).toEqual(new Set([150]));
  });

  test("still starts the other music that the old one does", () => {
    const files = makeRom({
      commands: [
        [1, 0],
        [1, 1],
      ],
      music: [
        { 0: music(chooseInstrument(), note(C4, 100), end()), 9: music(wait(100), command(1)) },
        { 0: music(chooseInstrument(), note(C4 + 8, 20), end()) },
      ],
      empty: [[0xc000, 0xd000]],
    });
    const { nextTrack } = trackOf(load(files));
    const { duration } = trackOf(load(files));
    const track = replace(song([play(0, 50), play(50, 52), play(150, 54)], duration / TICK), files);
    expect(track.nextTrack).toEqual(nextTrack);
    // The last note would be in the other music.
    expect(pitches(track)).toEqual([50, 52, 66]);
  });

  test("keeps the places that the game waits for", () => {
    const rom = load(makeFiles());
    const encoded = rom.tracks.encode(
      MUSIC,
      song([play(0, 60), off(20)], 600, { loopStartTime: 200 * TICK }),
    );
    const bytes = encoded.blocks.flatMap(({ chunks }) =>
      chunks.flatMap((chunk) => ("bytes" in chunk ? chunk.bytes : [])),
    );
    const text = bytes.join();
    // Half way through the loop, which is twice as long as in the old music.
    const row = [waitingMusic(1, 0), wait(200), tellGame(7)];
    expect(text).toContain(music(...row).join());
  });
});

describe("the space that new music takes", () => {
  const phrase = (from: number, key: number) =>
    [0, 4, 7, 12, 7, 4, 9, 2].map((pitch, i) => play(from + 10 * i, key + pitch));

  test("is small for what comes again, also in another key", () => {
    const rom = load(makeFiles());
    const sizeOf = (keys: readonly number[]) =>
      rom.tracks.encode(
        MUSIC,
        song(
          keys.flatMap((key, i) => phrase(80 * i, key)),
          80 * keys.length,
        ),
      ).size;
    const one = sizeOf([60]);
    expect(sizeOf([60, 60, 60, 60, 60, 60, 60, 60]) - one).toBeLessThan(12);
    expect(sizeOf([60, 65, 60, 67]) - one).toBeLessThan(2 * 8 * 3);
  });

  test("never has a call inside a call if the game can't come back from it", () => {
    // Loops with the same notes in two keys, and the notes after them too.
    const row = [8, 6, 10, 8, 8, 3, 9, 1, 1, 3, 4, 0, 0, 10];
    const pass = [-10, ...row];
    const inKey = (key: number) =>
      [...pass, ...pass, ...pass, 0, ...row, 0].map((pitch, i) => play(10 * i, key + pitch));
    const channels = [inKey(63), inKey(60)];
    const files = makeFiles(undefined, false);
    const track = replace({ duration: 610 * TICK, channels, instruments }, files);
    for (const [channel, key] of [63, 60].entries()) {
      const notes = track.notes.filter((other) => other.channel === channel).slice(0, 61);
      expect(notes.map(({ pitch }) => pitch)).toEqual(
        inKey(key).map((event) => ("pitch" in event ? event.pitch : 0)),
      );
    }
  });

  test.each([true, false])("never changes what is played, with calls in calls: %s", (nested) => {
    let state = 1;
    const random = (limit: number) => {
      state = (Math.imul(state, 1103515245) + 12345) & 0x7fffffff;
      return (state >> 8) % limit;
    };
    for (let round = 0; round < 40; round++) {
      const phrases = Array.from({ length: 4 }, () =>
        Array.from({ length: 2 + random(6) }, () => random(12)),
      );
      const channels = Array.from({ length: 3 }, () => {
        const events: NewMusicEvent[] = [];
        while (events.length < 60) {
          const key = 48 + random(4) * 5;
          const volume = FULL - random(2) * 10;
          for (const pitch of phrases[random(4)]) {
            events.push(play(10 * events.length, key + pitch, volume));
          }
        }
        return events.slice(0, 60);
      });
      const loopStartTime = 10 * random(30) * TICK;
      const track = replace(
        { duration: 600 * TICK, loopStartTime, channels, instruments },
        makeFiles(undefined, nested),
      );
      channels.forEach((events, channel) => {
        const notes = track.notes.filter((other) => other.channel === channel).slice(0, 60);
        const loudness = ({ volume }: { volume: number }) => volume - notes[0].volume;
        expect(notes.map(({ pitch }) => pitch)).toEqual(
          events.map((event) => ("pitch" in event ? event.pitch : 0)),
        );
        const wanted = events.map((event) => ({
          volume: ("volume" in event && event.volume) || 0,
        }));
        expect(notes.map(loudness)).toEqual(wanted.map(({ volume }) => volume - wanted[0].volume));
      });
    }
  });

  test("can be in several places", () => {
    const events = Array.from({ length: 60 }, (_, i) => play(10 * i, 40 + ((i * i * 7) % 41)));
    const files = makeFiles([
      [0xc000, 0xc080],
      [0xc100, 0xc180],
      [0xc200, 0xc280],
    ]);
    expect(pitches(replace(song(events, 600), files))).toEqual(
      events.map((event) => ("pitch" in event ? event.pitch : 0)),
    );
  });

  test("must be there, or nothing is changed", () => {
    const rom = load(makeFiles([]));
    const events = Array.from({ length: 200 }, (_, i) => play(10 * i, 40 + ((i * i * 7) % 41)));
    const encoded = rom.tracks.encode(MUSIC, song(events, 2000));
    expect(encoded.size).toBeGreaterThan(trackOf(rom).room);
    expect(codeOf(() => rom.tracks.edit(MUSIC, encoded))).toBe("no-room");
    expect(rom.changedFiles).toEqual([]);
    expect(trackOf(rom).isEdited).toBe(false);
  });
});

describe("editing music", () => {
  test("can be undone", () => {
    const rom = load(makeFiles());
    const before = [MUSIC, OTHER].map((number) => trackOf(rom, number).notes);
    for (const number of [MUSIC, OTHER]) {
      rom.tracks.edit(number, rom.tracks.encode(number, song([play(0, 70)], 50)));
      expect(trackOf(rom, number).isEdited).toBe(true);
      expect(pitches(trackOf(rom, number))).toEqual([70]);
    }
    rom.tracks.revert(MUSIC);
    expect(trackOf(rom).notes).toEqual(before[0]);
    expect(pitches(trackOf(rom, OTHER))).toEqual([70]);
    rom.tracks.revert();
    expect(trackOf(rom, OTHER).notes).toEqual(before[1]);
    expect(rom.changedFiles).toEqual([]);
  });

  test("changes which tracks use the sounds and the instruments", () => {
    const rom = load(makeFiles());
    const users = () => [rom.sounds.info(0)?.tracks, rom.instruments.get(0)?.tracks];
    const before = users();
    expect(before).toEqual([
      [MUSIC, OTHER],
      [MUSIC, OTHER, EFFECT],
    ]);
    const track = trackOf(rom);
    rom.tracks.edit(MUSIC, rom.tracks.encode(MUSIC, song([], 50)));
    expect(users()).toEqual([[OTHER], [OTHER, EFFECT]]);
    expect(track.instruments).toEqual([]);
    rom.tracks.edit(OTHER, rom.tracks.encode(OTHER, song([], 50)));
    // The sound keeps its index even if no track plays it
    expect(users()).toEqual([[], [EFFECT]]);
    expect(rom.sounds.count).toBe(1);
    rom.tracks.revert();
    expect(users()).toEqual(before);
    expect(track.instruments).toEqual([0]);
  });

  test("can be stored, and made again", () => {
    const rom = load(makeFiles());
    const encoded = rom.tracks.encode(MUSIC, song([play(0, 70)], 50));
    rom.tracks.edit(MUSIC, encoded);
    const { changedFiles } = rom;
    const { music, blocks, keptChannels } = structuredClone({ ...encoded });
    rom.tracks.revert();
    rom.tracks.edit(MUSIC, new EncodedMusic(music, blocks, keptChannels));
    expect(changedFiles).toHaveLength(1);
    expect(rom.changedFiles).toEqual(changedFiles);
  });

  test("can keep channels as they are", () => {
    const rom = load(makeFiles());
    const track = trackOf(rom);
    const { duration, loop: oldLoop, notes, sounds } = track;
    const newMusic = {
      ...song([play(1, 72), off(50)], 1, { duration, loopStartTime: oldLoop?.startTime }),
      keptChannels: [1, 8],
    };
    rom.tracks.edit(MUSIC, rom.tracks.encode(MUSIC, newMusic));
    const edited = trackOf(rom);
    const old = edited.notes.filter(({ channel }) => channel === 1);
    expect(old.map(({ pitch }) => pitch).slice(0, notes.length)).toEqual(
      notes.map(({ pitch }) => pitch),
    );
    expect(pitches(edited)).toContain(72);
    expect(edited.sounds.length).toBeGreaterThanOrEqual(sounds.length);
    const longer = { ...newMusic, duration: duration * 2 };
    expect(codeOf(() => rom.tracks.encode(MUSIC, longer))).toBe("invalid-music");
  });

  test("goes together with editing sounds", () => {
    const rom = load(makeFiles());
    rom.tracks.edit(MUSIC, rom.tracks.encode(MUSIC, toNewMusic(rom, trackOf(rom))));
    const size = 5000;
    rom.sounds.edit(0, rom.sounds.encode(0, new Int16Array(size)));
    for (const number of [MUSIC, OTHER]) {
      const [{ sound, duration }] = trackOf(rom, number).sounds;
      expect(sound).toBe(0);
      expect(duration).toBeGreaterThan(300 / 11186);
    }
    rom.tracks.revert();
    expect(rom.sounds.info(0)?.isEdited).toBe(true);
    rom.sounds.revert();
    expect(rom.changedFiles).toEqual([]);
  });

  test("only takes music that can be played", () => {
    const rom = load(makeFiles());
    const codeFor = (newMusic: NewMusic, number = MUSIC) =>
      codeOf(() => rom.tracks.encode(number, newMusic));
    const good = song([play(0, 60)], 50);
    expect(codeFor(good)).toBe("no error");
    const wrong: Partial<NewMusic>[] = [
      { duration: 0 },
      { duration: 601 },
      { loopStartTime: good.duration },
      { stepDuration: 0 },
      { channels: Array.from({ length: 9 }, () => []) },
      { channels: [[play(0, 12)]] },
      { channels: [[play(0, 109)]] },
      { channels: [[play(0, 60, 128)]] },
      { channels: [[play(5, 60), play(0, 60)]] },
      { instruments: [] },
      { instruments: [new Uint8Array(25)] },
      { keptChannels: [9] },
      { sounds: [{ time: 0, sound: 0, volume: 256 }] },
      { sounds: [{ time: 0, sound: 99 }] },
      { writes: [{ time: 0, register: 0x08, value: 0 }] },
    ];
    for (const part of wrong) expect(codeFor({ ...good, ...part })).toBe("invalid-music");
    for (const missing of ["channels", "instruments"]) {
      expect(codeFor({ ...good, [missing]: undefined })).toBe("invalid-music");
    }
    expect(codeFor(good, EFFECT)).toBe("invalid-music");
    expect(trackOf(rom, EFFECT).room).toBe(0);
    const encoded = rom.tracks.encode(MUSIC, good);
    expect(codeOf(() => rom.tracks.edit(OTHER, encoded))).toBe("invalid-music");
  });
});

test("a fade has its last step by itself if the program would do it on another channel", () => {
  const steps = [0, 10, 20, 30].map((tick) => ({ ...waitStep(tick), quieter: 2 }));
  const quieter = (hasWrongLastStep: boolean) =>
    joinFades(steps, hasWrongLastStep).map((step) => step.quieter);
  expect(quieter(false)).toEqual([0]);
  expect(quieter(true)).toEqual([0, 2]);
});
