import { at } from "../at.js";
import type { SoundProgram } from "../rom/soundProgram.js";
import { codes, word } from "./codes.js";
import type { GameCodes } from "./codes.js";
import { joinFades } from "./fades.js";
import { FULL_VOLUME, LOWEST_PITCH } from "./NewMusic.js";
import type { NewMusicEvent } from "./NewMusic.js";
import { waitStep, writeSteps } from "./Step.js";
import type { Step } from "./Step.js";
import type { MusicPart, TimeGrid } from "./TimeGrid.js";
import { changeVoice } from "./voices.js";
import type { Voices } from "./voices.js";

/** The chip has 64 steps in a semitone, and the program counts in 1/256. */
const CHIP_STEPS = 64;
const PITCH_STEP = 4;
const SEMITONE = 0x100;

/** The instructions for a channel. */
export interface ChannelCode {
  readonly intro: readonly (readonly number[])[];
  /** What repeats after that, or empty if the channel ends. */
  readonly loop: readonly (readonly number[])[];
  /** True if a note goes on after the end, until other music starts. */
  readonly isHeld: boolean;
}

/** What a channel sounds like at a moment. Undefined is what isn't known. */
interface State {
  readonly voice: Uint8Array | undefined;
  /** In 1/256 semitones. */
  readonly transposition: number | undefined;
  readonly isPlaying: boolean;
  readonly instrument: number;
  readonly volume: number;
  /** The number of the note that was written last. */
  readonly note: number;
}

const startState: State = {
  voice: undefined,
  transposition: 0,
  isPlaying: false,
  instrument: 0,
  volume: FULL_VOLUME,
  note: 0,
};

/** Everything that is known about a note, and not only what changes. */
export type TimedEvent =
  | (Sound & { readonly type: "note" | "change"; readonly tick: number })
  | { readonly type: "off"; readonly tick: number };

type Sound = Pick<State, "instrument" | "volume"> & { readonly pitch: number };

export interface ChannelContext {
  readonly part: MusicPart;
  readonly voices: Voices;
  readonly program: SoundProgram;
  readonly game: GameCodes;
}

/** Writes the instructions for the events on a channel of the YM2151. */
export function writeChannel(events: readonly TimedEvent[], ctx: ChannelContext): ChannelCode {
  const { game, program } = ctx;
  const { end } = ctx.part;
  const timed = events.filter(({ tick }) => tick < end);
  const hasLoop = timed.some(({ tick }) => tick >= (ctx.part.loopStart ?? end));
  const loopStart = hasLoop ? (ctx.part.loopStart ?? end) : end;
  const intro = writePart(
    timed.filter(({ tick }) => tick < loopStart),
    startState,
    ctx,
  );
  const loop = writeLoop(
    timed.filter(({ tick }) => tick >= loopStart),
    intro,
    ctx,
  );
  // The music before can have left a note, and that has to stop first.
  if (loopStart > 0) stopOldNote(intro.steps, 0);
  else if (!loop.state.isPlaying) stopOldNote(loop.steps, 0);
  const write = (steps: readonly Step[], start: number, stop: number) =>
    writeSteps(joinFades(steps, program.hasWrongLastStep), { start, end: stop, game });
  return {
    intro: write(intro.steps, 0, loopStart),
    loop: hasLoop ? write(loop.steps, loopStart, end) : [],
    isHeld: ctx.part.loopStart !== undefined && intro.state.isPlaying,
  };
}

function stopOldNote(steps: Step[], start: number) {
  if (at(steps, 0)?.tick !== start) steps.unshift({ ...waitStep(start), action: { type: "rest" } });
}

/** Makes one event of those that come at the same tick. Leaves out what can't be heard. */
export function joinEvents(events: readonly NewMusicEvent[], grid: TimeGrid): TimedEvent[] {
  const result = new Map<number, TimedEvent>();
  let sound: Sound | undefined;
  for (const event of events) {
    const tick = grid.toTicks(event.time);
    if (event.type === "off") {
      if (sound) result.set(tick, { type: "off", tick });
      sound = undefined;
    } else if (event.type === "note") {
      const { pitch, instrument, volume } = event;
      sound = { pitch, instrument, volume };
      result.set(tick, { type: "note", tick, ...sound });
    } else if (sound) {
      const { pitch = sound.pitch, instrument = sound.instrument, volume = sound.volume } = event;
      sound = { pitch, instrument, volume };
      const type = result.get(tick)?.type === "note" ? "note" : "change";
      result.set(tick, { type, tick, ...sound });
    }
  }
  return [...result.values()];
}

/**
 * The loop has to work both after the intro and after itself. All channels start over at the same
 * time, and choosing an instrument takes so long that the first notes would be late. So the loop
 * starts with the sound that it ends with, or gets the sound of the intro back at the very end.
 */
function writeLoop(events: readonly TimedEvent[], intro: Part, ctx: ChannelContext): Part {
  const start = intro.state;
  const part = writePart(events, start, ctx);
  const { steps, state } = part;
  if (events.length === 0 || isSameSound(start, state)) return part;
  if (!start.voice && state.voice) {
    const { instructions, quieter } = ctx.voices.changeForNote(undefined, state.voice);
    intro.steps.push({ ...waitStep(0), changes: instructions, quieter });
    return writePart(events, { ...start, voice: state.voice, transposition: undefined }, ctx);
  }
  if (events[0].type === "note" && events[0].tick !== ctx.part.loopStart) {
    return writePart(events, { ...start, voice: undefined, transposition: undefined }, ctx);
  }
  return { state, steps: [...steps, { ...waitStep(ctx.part.end), ...changeBack(state, start) }] };
}

const isSameSound = (a: State, b: State) =>
  a.transposition === b.transposition && a.voice?.join() === b.voice?.join();

function changeBack(from: State, to: State): Pick<Step, "changes" | "quieter"> {
  const { instructions, quieter } =
    from.voice && to.voice ? changeVoice(from.voice, to.voice) : { instructions: [], quieter: 0 };
  return { changes: [...instructions, ...moveTo(from.transposition, to.transposition)], quieter };
}

const moveTo = (from: number | undefined, to = 0) =>
  from === to ? [] : [[codes.setTransposition, ...word(to)]];

interface Part {
  readonly steps: Step[];
  readonly state: State;
}

function writePart(events: readonly TimedEvent[], start: State, ctx: ChannelContext): Part {
  const steps: Step[] = [];
  let state = start;
  for (const event of events) {
    if (event.type === "note") {
      const next = writeNote(event, state, ctx);
      steps.push(next.step);
      ({ state } = next);
    } else if (!state.isPlaying || !state.voice) {
      continue;
    } else if (event.type === "off") {
      steps.push({ ...waitStep(event.tick), action: { type: "rest" } });
      state = { ...state, isPlaying: false };
    } else {
      const next = writeChange(event, { ...state, voice: state.voice }, ctx);
      if (next.step) steps.push(next.step);
      ({ state } = next);
    }
  }
  return { steps, state };
}

function writeNote(
  { tick, pitch, instrument, volume }: Exclude<TimedEvent, { type: "off" }>,
  state: State,
  { voices, program }: ChannelContext,
): { step: Step; state: State } {
  const voice = voices.find(instrument, volume);
  const { instructions, quieter } = voices.changeForNote(state.voice, voice);
  const value = chipPitch(pitch);
  const { transposition: current } = state;
  const transposition =
    current !== undefined && isReached(value, current, program)
      ? current
      : value - Math.round(value / SEMITONE) * SEMITONE;
  const move = moveTo(current, transposition);
  const note = noteAt((value - transposition) / SEMITONE, program);
  return {
    step: {
      tick,
      changes: [...instructions, ...move],
      quieter,
      stopsFade: instructions.length > 0,
      action: { type: "note", note },
    },
    state: { voice, transposition, isPlaying: true, instrument, volume, note },
  };
}

/** What changes during a note is written as a difference, so that a vibrato is always the same. */
function writeChange(
  event: Exclude<TimedEvent, { type: "off" }>,
  state: State & { readonly voice: Uint8Array },
  { voices, program }: ChannelContext,
): { step: Step | undefined; state: State } {
  const { instrument, volume, pitch, tick } = event;
  const voice = voices.find(instrument, volume);
  const { instructions, quieter } = changeVoice(state.voice, voice);
  const changes = [...instructions];
  const step = { ...waitStep(tick), changes, quieter, stopsFade: instructions.length > 0 };
  const next = { ...state, voice, instrument, volume };
  const { transposition = 0 } = state;
  const now = program.semitones[state.note] * SEMITONE + transposition;
  const value = chipPitch(pitch);
  if (value === now) {
    return { step: changes.length > 0 || quieter !== 0 ? step : undefined, state: next };
  }
  if (isReached(value, transposition, program)) {
    const note = noteAt((value - transposition) / SEMITONE, program);
    return { step: { ...step, action: { type: "tied-note", note } }, state: { ...next, note } };
  }
  changes.push([codes.transpose, ...word(value - now)]);
  return { step, state: { ...next, transposition: transposition + value - now } };
}

const chipPitch = (pitch: number) => Math.round((pitch - LOWEST_PITCH) * CHIP_STEPS) * PITCH_STEP;

const noteAt = (semitone: number, { semitones }: SoundProgram) => semitones.indexOf(semitone);

/** True if there is a note with the pitch, without another transposition. */
const isReached = (value: number, transposition: number, program: SoundProgram) =>
  (value - transposition) % SEMITONE === 0 &&
  noteAt((value - transposition) / SEMITONE, program) >= 0;
