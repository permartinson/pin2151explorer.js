import { describe, expect, test } from "vitest";
import { Pin2151Explorer } from "../src/Pin2151Explorer.js";
import type { Track } from "../src/Pin2151Explorer.js";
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
  playSample,
  rest,
  returnFromCall,
  tiedNote,
} from "./helpers/madeUpRom.js";
import type { MadeUpGame } from "./helpers/madeUpRom.js";

const C4 = 0x3e;
const A4 = 0x4a;

function load(game: MadeUpGame) {
  const { u18, u15 } = makeRom(game);
  return Pin2151Explorer.load([u18, u15]).tracks;
}

function musicWith(...instructions: number[][]): Track {
  return musicOf(music(chooseInstrument(), ...instructions));
}

function musicOf(...voices: number[][]): Track {
  const track = load({ commands: [[1, 0]], music: [Object.fromEntries(voices.entries())] }).get(0);
  if (!track) throw new Error("There is no track.");
  return track;
}

describe("tracks", () => {
  test("have the numbers of the commands that play something", () => {
    const tracks = load({
      commands: [
        [0, 0],
        [1, 0],
        [2, 1],
        [4, 0],
        [7, 0],
        [1, 1],
      ],
      music: [{ 0: music(chooseInstrument(), note(C4, 5), end()) }, {}],
      effects: [{ 8: effect(playSample(0, 5), end()) }],
      samples: [[1, 2, 3]],
      phrases: [[4, 5, 6]],
      speech: [[0]],
    });
    expect(tracks.count).toBe(4);
    expect(tracks.numbers).toEqual([1, 2, 3, 4]);
    expect([...tracks].map(({ kind }) => kind)).toEqual(["music", "music", "effect", "speech"]);
    expect([...tracks].map(({ isDeferred }) => isDeferred)).toEqual([false, true, false, false]);
    expect(tracks.get(0)).toBeNull();
    expect(tracks.get(2)?.notes).toEqual(tracks.get(1)?.notes);
  });

  test("tell which ticks things are meant for, the same in all channels", () => {
    const voice = music(chooseInstrument(), loop(0), note(C4, 20), endLoop());
    const track = load({
      commands: [[1, 0]],
      music: [{ 0: voice, 7: voice, 8: music(loop(0), playSample(0, 20), endLoop()) }],
      samples: [[1, 2, 3]],
    }).get(0);
    const { writes = [], sounds = [], tickDuration = 0, loop: part, notes = [] } = track ?? {};
    const isStart = ({ register, value }: { register: number; value: number }) =>
      register === 8 && value > 8;
    const starts = writes.filter(isStart);
    expect(starts.map(({ value }) => value & 7).slice(0, 4)).toEqual([7, 0, 7, 0]);
    expect(starts.map(({ tick }) => tick).slice(0, 4)).toEqual([1, 1, 21, 21]);
    expect(sounds.map(({ tick }) => tick).slice(0, 2)).toEqual([1, 21]);
    expect(tickDuration).toBeCloseTo(640 / 55930);
    expect(starts[0].tick * tickDuration).toBeCloseTo(notes[0].time, 1);
    expect(part && part.endTick - part.startTick).toBe(20);
  });

  test("tell which music they start when they are done", () => {
    const tracks = load({
      commands: [
        [1, 0],
        [1, 1],
      ],
      music: [
        { 0: music(chooseInstrument(), note(C4, 50), command(1), end()) },
        { 0: music(chooseInstrument(), note(A4, 20), end()) },
      ],
    });
    const { notes = [], nextTrack } = tracks.get(0) ?? {};
    expect(notes.map(({ pitch }) => pitch)).toEqual([60, 69]);
    expect(nextTrack?.number).toBe(1);
    expect(nextTrack?.time).toBeCloseTo(notes[1].time, 1);
    expect(tracks.get(1)?.nextTrack).toBeUndefined();
  });

  test("have notes with their time and pitch", () => {
    const { notes, duration, loop: noLoop } = musicWith(note(C4, 20), tiedNote(A4, 10), end());
    expect(notes.map(({ pitch, isTied }) => [pitch, isTied])).toEqual([
      [60, false],
      [69, true],
    ]);
    expect(notes[0].duration).toBeCloseTo(2 * notes[1].duration, 1);
    expect(notes[1].time).toBeCloseTo(notes[0].time + notes[0].duration);
    expect(notes[0]).toMatchObject({ channel: 0, instrument: 0 });
    expect(duration).toBeGreaterThan(notes[1].time);
    expect(noLoop).toBeUndefined();
  });

  test("have the part that repeats", () => {
    const track = musicWith(note(A4, 30), loop(0), note(C4, 10), rest(10), endLoop());
    const { startTime = 0, endTime = 0 } = track.loop ?? {};
    const inLoop = track.notes.filter(({ time }) => time >= startTime);
    expect(track.duration).toBe(endTime);
    expect(track.isCut).toBe(false);
    expect(inLoop.map(({ pitch }) => pitch)).toEqual([60]);
    expect(track.notes[0].pitch).toBe(69);
  });

  test("repeat from where the music does, also if another channel only waits by then", () => {
    const { loop: part, notes } = musicOf(
      music(chooseInstrument(), note(A4, 30), loop(0), note(C4, 10), endLoop()),
      music(rest(5), loop(0), rest(500), endLoop()),
    );
    // The first time, the channel still has other settings than later.
    expect(notes.map(({ pitch }) => pitch)).toEqual([69, 60, 60]);
    expect(part && part.endTick - part.startTick).toBe(10);
  });

  test("have an intro that ends where the voices jump back to", () => {
    const jumpBack = 0x4101 + music(chooseInstrument(), note(A4, 30)).length;
    const { loop: part, notes } = musicOf(
      music(chooseInstrument(), note(A4, 30), note(C4, 10), note(C4, 20), jump(jumpBack)),
    );
    expect(notes.map(({ pitch }) => pitch)).toEqual([69, 60, 60, 60]);
    expect(part).toMatchObject({ endTick: (part?.startTick ?? 0) + 30 });
  });

  test("repeat as many times as the loop says", () => {
    const track = musicWith(loop(3), loop(2), note(C4, 5), endLoop(), endLoop(), end());
    expect(track.notes).toHaveLength(6);
    expect(track.loop).toBeUndefined();
  });

  test("have no loop when they end with silence without end", () => {
    const track = musicWith(note(C4, 10), rest(5), loop(0), rest(50), endLoop());
    expect(track.loop).toBeUndefined();
    expect(track.notes).toHaveLength(1);
  });

  test("tell which sounds they play", () => {
    const track = load({
      commands: [[4, 0]],
      effects: [{ 8: effect(playSample(0, 20), playSample(1, 20), end()) }],
      samples: [
        [1, 2, 3],
        [4, 5],
      ],
    }).get(0);
    expect(track?.sounds.map(({ kind, sound }) => [kind, sound])).toEqual([
      ["sampled", 0],
      ["sampled", 1],
    ]);
  });

  test("tell which instruments they use, also after a return without a call", () => {
    // The first voice starts at 4101, and the second calls the end of it.
    const inside = 0x4101 + music(chooseInstrument()).length;
    const { instruments, notes } = musicOf(
      music(chooseInstrument(), note(C4, 5), returnFromCall(), chooseInstrument(1), end()),
      music(call(inside), chooseInstrument(2), note(C4, 5), end()),
    );
    expect(notes).toHaveLength(3);
    expect(instruments).toEqual([0, 1, 2]);
  });

  test("lose the way back from a call inside a call in some games", () => {
    // The first part starts at 4101, and the second, which calls it, comes after it.
    const inner = music(note(C4, 5), returnFromCall());
    const outer = music(chooseInstrument(), call(0x4101), returnFromCall(), note(C4 + 3, 5), end());
    const pitchesOf = (hasNestedCalls: boolean) =>
      load({
        commands: [[1, 0]],
        music: [
          {
            0: [...inner, ...outer],
            1: music(call(0x4101 + inner.length), note(C4 + 2, 5), end()),
          },
        ],
        hasNestedCalls,
      })
        .get(0)
        ?.notes.filter(({ channel }) => channel === 1)
        .map(({ pitch }) => pitch);
    expect(pitchesOf(true)).toEqual([60, 61]);
    expect(pitchesOf(false)).toEqual([60, 62]);
  });

  test("tell how long and how loud the sounds are", () => {
    const track = load({
      commands: [[4, 0]],
      effects: [{ 8: effect(playSample(0, 1), playSample(1, 200), end()) }],
      samples: [new Array<number>(4000).fill(1), new Array<number>(100).fill(2)],
    }).get(0);
    const [cut, whole] = track?.sounds ?? [];
    expect(cut.duration).toBeCloseTo(whole.time - cut.time);
    expect(whole.duration).toBeCloseTo(100 / 11186);
    expect(whole.volume).toBe(255);
  });

  test("have everything that they write to the sound chip", () => {
    const track = musicWith(note(A4, 30), end());
    const { writes, notes } = track;
    // Register 08 starts a note when any of the operators in bits 3-6 is on.
    const starts = writes.filter(({ register, value }) => register === 0x08 && value & 0x78);
    expect(starts).toHaveLength(1);
    expect(starts[0].time).toBeCloseTo(notes[0].time, 2);
    // The chip has the octave in the first digit, and A is 10 in the second.
    const before = writes.slice(0, writes.indexOf(starts[0]));
    expect(before.filter(({ register }) => register === 0x28).pop()?.value).toBe(0x4a);
  });

  test("play the notes in the channels for sampled sounds on the YM2151", () => {
    const voice = music(chooseInstrument(), note(C4, 5), end());
    const track = load({ commands: [[1, 0]], music: [{ 8: voice, 9: voice }] }).get(0);
    expect(track?.notes.map(({ channel, pitch }) => [channel, pitch])).toEqual([
      [1, 60],
      [0, 60],
    ]);
  });

  test("end when they stop the music", () => {
    const tracks = load({
      commands: [
        [1, 0],
        [0x11, 0],
      ],
      music: [
        {
          0: music(chooseInstrument(), loop(0), note(C4, 5), endLoop()),
          1: music(rest(12), command(1), rest(5), end()),
        },
      ],
    });
    const track = tracks.get(0);
    expect(track?.notes).toHaveLength(3);
    expect(track?.loop).toBeUndefined();
  });

  test("don't wait at all when the time is too long for the program", () => {
    const { notes } = musicWith(note(C4, 5), rest(0xffff), note(A4, 5), end());
    expect(notes[1].time - notes[0].time).toBeLessThan(0.1);
  });

  test("can be written as text", () => {
    const track = musicWith(note(A4, 30), loop(0), note(C4, 10), endLoop());
    expect(track.toText().replace(/\d+\.\d\d/g, "0.00")).toBe(
      [
        "Track 00, music",
        "Intro:",
        "   0.00  channel 0  A4   0.00 s  (instrument 0, volume 119)",
        "   0.00  channel 0  C4   0.00 s  (instrument 0, volume 119)",
        "Loop:",
        "   0.00  channel 0  C4   0.00 s  (instrument 0, volume 119)",
        "   0.00  back to 0.00",
        "",
      ].join("\n"),
    );
  });
});

describe("the audio of a track", () => {
  const looped = musicWith(loop(0), note(C4, 10), rest(10), endLoop());
  const { startTime = 0, endTime = 0 } = looped.loop ?? {};
  const loopLength = Math.round((endTime - startTime) * 55930);

  test("has the right pitch", () => {
    const samples = musicWith(note(A4, 60), end())
      .toSamples()
      .subarray(4000, 4000 + 55930 / 4);
    const crossings = samples.filter((value, i) => i > 0 && value >= 0 && samples[i - 1] < 0);
    // A quarter of a second of 440 Hz.
    expect(Math.abs(crossings.length - 110)).toBeLessThan(3);
  });

  test("has a part that repeats as many times as asked for", () => {
    const [once, twice] = [looped.toSamples(), looped.toSamples({ loops: 2 })];
    expect(twice.length - once.length).toBe(loopLength);
    expect(twice.subarray(0, once.length)).toEqual(once);
    const ten = looped.toSamples({ loops: 10 });
    expect(looped.toSamples({ loops: 11 })).toHaveLength(ten.length);
    for (const loops of [0, -1, NaN]) expect(looped.toSamples({ loops })).toHaveLength(once.length);
  });

  test("lets the last note fade when it ends", () => {
    const track = musicWith(note(C4, 10), end());
    const samples = track.toSamples();
    expect(samples.length).toBeGreaterThan(track.duration * 55930);
    expect(samples.length).toBeLessThan((track.duration + 3.01) * 55930);
  });

  test("can have loop points in the WAV file", () => {
    const wav = looped.toWav({ loops: 3, loopPoints: true });
    const text = Buffer.from(wav).toString("latin1");
    const start = text.indexOf("smpl") + 8 + 36 + 8;
    const view = new DataView(wav.buffer);
    const [first, last] = [view.getUint32(start, true), view.getUint32(start + 4, true)];
    expect(last - first + 1).toBe(loopLength);
    expect(first).toBe(Math.round(startTime * 55930) + 2 * loopLength);
    expect(Buffer.from(looped.toWav()).includes("smpl")).toBe(false);
  });
});
