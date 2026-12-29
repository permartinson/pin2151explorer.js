import { registers } from "../synth/registers.js";
import { carriersOf } from "./Board.js";
import type { Board } from "./Board.js";
import { findField } from "./fields.js";
import type { Gradual, Voice } from "./Voice.js";

const HIGHEST_LEVEL = 0x7f;

/** Lowers the operators that are heard, and stops where they can't be lowered more. */
export function makeQuieter(board: Board, voice: Voice, amount: number) {
  changeLevels(board, voice, (level) => {
    const lowered = (level + amount) & 0xff;
    return lowered > HIGHEST_LEVEL ? HIGHEST_LEVEL : lowered;
  });
}

export function quieterInSteps(board: Board, operands: readonly number[]): Gradual {
  const [count, amount, wait, lastAmount] = operands;
  let left = count;
  const add = (voice: Voice, change: number) =>
    changeLevels(board, voice, (level) => (level + change) & 0xff);
  return {
    step: (voice) => {
      add(voice, left > 0 ? amount : lastAmount);
      if (left === 0) return false;
      left--;
      voice.wait(wait);
      return true;
    },
    state: () => `quieter ${left} ${operands.join()}`,
  };
}

export function changeFieldInSteps(
  board: Board,
  channel: number,
  operands: readonly number[],
): Gradual {
  const [number, amount, wait, count] = operands;
  const field = findField(number, channel);
  let left = count;
  // After a step that goes too far, the program uses the opposite mask in the next.
  let mask = field?.mask ?? 0;
  const step = (voice: Voice) => {
    if (field) {
      const value = voice.side.registers[field.register];
      const result = changeField(value, mask, amount);
      mask = result.mask;
      board.set(voice, field.register, result.value);
    }
    left = (left - 1) & 0xff;
    if (left > 0) voice.wait(wait);
    return left > 0;
  };
  return { step, state: () => `field ${left} ${mask} ${operands.join()}` };
}

/** One step, exactly as in the program. Returns the mask that it uses in the next. */
function changeField(value: number, mask: number, amount: number) {
  const others = ~mask & 0xff;
  const sum = (value & mask) + (amount & 0xff);
  const result = sum & 0xff;
  if (amount < 0) {
    return { value: (value & others) | (result & others ? 0 : result), mask };
  }
  if (sum > 0xff) return { value: (value & mask) | (result & others), mask: others };
  return { value: (value & others) | (result & mask), mask };
}

export interface GlideOperands {
  readonly note: number;
  readonly count: number;
  readonly wait: number;
  readonly amount: number;
  readonly lastWait: number;
  readonly lastAmount: number;
}

/** Moves the pitch a little at a time, in 1/256 semitones, until it gets to another note. */
export function glide(board: Board, operands: GlideOperands): Gradual {
  const { note, count, wait, amount, lastWait, lastAmount } = operands;
  let left = count;
  let position: number | undefined;
  const move = (voice: Voice, change: number) => {
    const { side, ymChannel } = voice;
    const fraction = registers.keyFraction | ymChannel;
    position ??= (note << 8) | side.registers[fraction];
    position = (position + change) & 0xffff;
    side.registers[registers.keyCode | ymChannel] = board.ctx.program.keyCode(position >> 8);
    side.registers[fraction] = position & 0xff;
    if (!board.isSilenced(voice)) board.writePitch(voice);
  };
  return {
    step: (voice) => {
      move(voice, left > 0 ? amount : lastAmount);
      voice.wait(left > 0 ? wait : lastWait);
      return left-- > 0;
    },
    state: () => `glide ${left} ${position} ${Object.values(operands).join()}`,
  };
}

function changeLevels(board: Board, voice: Voice, change: (level: number) => number) {
  const { side, ymChannel } = voice;
  for (const first of carriersOf(side.registers[registers.connection | ymChannel] & 7)) {
    const register = first + ymChannel;
    board.set(voice, register, change(side.registers[register]));
  }
}
