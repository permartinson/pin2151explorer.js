import { registers } from "../synth/registers.js";
import type { Board } from "./Board.js";
import type { Voice, VoiceChannel } from "./Voice.js";

const HIGHEST_SEMITONE = 0x5f;
const HIGHEST = HIGHEST_SEMITONE << 8;
const LOWEST_NOTE = 13;
const CHANNEL_WITH_NOISE = 7;
const ALL_OPERATORS = 0x78;

export interface Pitch {
  readonly keyCode: number;
  readonly fraction: number;
  /** In semitones, where 60 is C4 (middle C). */
  readonly pitch: number;
}

/**
 * Calculates a pitch the way the program does, in 1/256 semitones and with its limits. What it does
 * with notes that are too low looks odd, but some tracks come there.
 */
export function findPitch(board: Board, { side, ymChannel, channelBit }: VoiceChannel): Pitch {
  const { semitones, keyCode } = board.ctx.program;
  const note = side.registers[registers.keyCode | ymChannel];
  let value = (semitones[note] << 8) | side.registers[registers.keyFraction | ymChannel];
  if (side === board.music || (board.followingChannels & channelBit) !== 0) {
    value = Math.max(0, toInt16(value + side.transposition));
    value = limitHighest(value);
  }
  value = limitHighest(toInt16(value + side.transpositions[ymChannel]));
  const semitone = value >> 8;
  const fraction = value & 0xff;
  return { keyCode: keyCode(semitone), fraction, pitch: semitone + LOWEST_NOTE + fraction / 256 };
}

export function playNote(board: Board, voice: Voice, note: number) {
  const { side, channel, ymChannel } = voice;
  side.registers[registers.keyCode | ymChannel] = note;
  if (board.isSilenced(voice)) return;
  stopNoise(board, ymChannel);
  board.keyOff(channel);
  const { pitch } = board.writePitch(voice);
  board.write(registers.key, ALL_OPERATORS | channel);
  const instrument = side.instruments[ymChannel];
  board.addNote({ channel: ymChannel, pitch, isTied: false, instrument });
}

/** Changes the pitch of the note without a new attack. */
export function continueNote(board: Board, voice: Voice, note: number) {
  const { side, ymChannel } = voice;
  side.registers[registers.keyCode | ymChannel] = note;
  if (board.isSilenced(voice)) return;
  stopNoise(board, ymChannel);
  const { pitch } = board.writePitch(voice);
  const instrument = side.instruments[ymChannel];
  board.addNote({ channel: ymChannel, pitch, isTied: true, instrument });
}

/** Only the last channel can have noise, and it is off until the track turns it on. */
function stopNoise(board: Board, channel: number) {
  if (channel === CHANNEL_WITH_NOISE) board.write(registers.noise, 0);
}

const limitHighest = (value: number) => (value >= HIGHEST ? HIGHEST | (value & 0xff) : value);

export const toInt16 = (value: number) => (value << 16) >> 16;
