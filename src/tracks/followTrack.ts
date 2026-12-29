import { describe, Player } from "../player/Player.js";
import type { NextMusic, PlayerState } from "../player/Player.js";
import type { NoteEnd, NoteEvent, RecordingEvent, RegisterWrite } from "../player/events.js";
import type { Command, RomContext } from "../rom/RomContext.js";
import { SAMPLE_RATE } from "../time.js";
import type { InstructionReader } from "./instructions.js";

/**
 * Almost all known tracks have ended or come back to their loop by then. In the others, the channels
 * have loops of different lengths, or the pitch moves a little each time.
 */
const MAX_MINUTES = 10;
const MAX_TIME = MAX_MINUTES * 60 * SAMPLE_RATE;

/** From `start` up to `end`. */
export interface TimeRange {
  readonly start: number;
  readonly end: number;
}

/** Everything that happens in a track, one time through its loop. Times are in samples. */
export interface Playback {
  readonly writes: readonly RegisterWrite[];
  readonly recordings: readonly RecordingEvent[];
  readonly notes: readonly NoteEvent[];
  readonly noteEnds: readonly NoteEnd[];
  /** The part that repeats until something stops it. */
  readonly loop: TimeRange | undefined;
  /** The same in ticks. */
  readonly loopTicks: TimeRange | undefined;
  /** When the track ends, or gets to the end of the loop. */
  readonly end: number;
  /** True if it neither ended nor came to a loop, and was stopped after 10 minutes. */
  readonly isCut: boolean;
  readonly tickLength: number;
  readonly nextMusic: NextMusic | undefined;
}

interface Moment {
  readonly time: number;
  /** The tick that a voice came there, and the tick that it is. */
  readonly tick: number;
  readonly now: number;
  readonly state: PlayerState;
}

/**
 * Plays a track until it ends or comes back to something it has done before: the same moment for
 * every channel, with everything that the sound program remembers the same as then.
 */
export function followTrack(
  ctx: RomContext,
  reader: InstructionReader,
  command: Command,
): Playback {
  const player = new Player(ctx, reader);
  const { board } = player;
  player.start(command);
  const moments: Moment[] = [];
  let known = new Map<string, Moment>();
  let idleCount = 0;
  while (player.isPlaying && board.time < MAX_TIME) {
    const isWaiting = !player.playPass();
    if (!isWaiting || !player.isAtReturnPlace) continue;
    player.isAtReturnPlace = false;
    const { returnTick: tick } = player;
    moments.push({ time: board.time, tick, now: board.now, state: player.describeState() });
    const hasNewIdle = player.idleCount !== idleCount;
    idleCount = player.idleCount;
    // The old ones can have the same state too, when a voice that was in them turns out to be idle
    if (hasNewIdle) known = new Map();
    const loop = findLoop(hasNewIdle ? moments : moments.slice(-1), known);
    if (!loop) continue;
    player.setIdle(loop[0].time);
    return cutLoop(player, ...(findLoop(moments, new Map()) ?? loop));
  }
  const { writes, recordings, notes, noteEnds } = board;
  const end = Math.round(Math.max(player.end, board.recordingEnd));
  return {
    ...{ writes, recordings, notes, noteEnds, end, tickLength: board.tickLength },
    loop: undefined,
    loopTicks: undefined,
    isCut: player.isPlaying,
    nextMusic: player.nextMusic,
  };
}

/** Adds moments to those that are known, up to one with the same state as one of them. */
function findLoop(
  moments: readonly Moment[],
  known: Map<string, Moment>,
): [from: Moment, to: Moment] | undefined {
  for (const moment of moments) {
    const state = describe(moment.state);
    const same = known.get(state);
    if (same) return [same, moment];
    known.set(state, moment);
  }
  return undefined;
}

/** A track that ends with waiting forever in silence doesn't have a loop. */
function cutLoop({ board, nextMusic }: Player, from: Moment, to: Moment): Playback {
  const loop = { start: from.time, end: to.time };
  const { writes, recordings, notes, noteEnds, tickLength } = board;
  const isInLoop = ({ time }: { time: number }) => time >= loop.start && time < loop.end;
  const isHeard =
    notes.some(isInLoop) || recordings.some((event) => isInLoop(event) && "recording" in event);
  const end = isHeard ? loop.end : loop.start;
  const isBeforeEnd = ({ time }: { time: number }) => time < end;
  return {
    writes: writes.filter(isBeforeEnd),
    recordings: recordings.filter(isBeforeEnd),
    notes: notes.filter(isBeforeEnd),
    noteEnds: noteEnds.filter(isBeforeEnd),
    loop: isHeard ? loop : undefined,
    loopTicks: isHeard ? { start: from.tick, end: from.tick + to.now - from.now } : undefined,
    end,
    isCut: false,
    tickLength,
    nextMusic,
  };
}
