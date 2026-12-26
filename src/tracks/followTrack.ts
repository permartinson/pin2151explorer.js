import { Player } from "../player/Player.js";
import type { NextMusic } from "../player/Player.js";
import type { NoteEnd, NoteEvent, RecordingEvent, RegisterWrite } from "../player/events.js";
import type { Command, RomContext } from "../rom/RomContext.js";
import { SAMPLE_RATE } from "../time.js";
import type { InstructionReader } from "./instructions.js";

/** Every known track but four has ended or come back to its loop by then. */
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
  readonly tick: number;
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
  const moments = new Map<string, Moment>();
  while (player.isPlaying && board.time < MAX_TIME) {
    const isWaiting = !player.playPass();
    if (!isWaiting || !player.hasJumpedBack) continue;
    player.hasJumpedBack = false;
    const state = player.describeState();
    const moment = { time: board.time, tick: player.jumpTick };
    const start = moments.get(state);
    if (start) return cutLoop(player, start, moment);
    moments.set(state, moment);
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
    loopTicks: isHeard ? { start: from.tick, end: to.tick } : undefined,
    end,
    isCut: false,
    tickLength,
    nextMusic,
  };
}
