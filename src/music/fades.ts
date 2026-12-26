import { codes, word } from "./codes.js";
import type { Step } from "./Step.js";

const INSTRUCTION_SIZE = 6;
const QUIETER_SIZE = 2;
const WAIT_SIZE = 3;
const MAX_STEPS = 0xff;

/**
 * Finds changes of the volume that are the same and come regularly, and does all of them with one
 * instruction. The sound board then does them at the same time as it goes on with the notes, so
 * those don't have to be split. Some programs can't do the last step, so then it isn't in the fade.
 */
export function joinFades(steps: readonly Step[], hasWrongLastStep: boolean): Step[] {
  const result = [...steps];
  const louder = steps.flatMap(({ quieter }, i) => (quieter === 0 ? [] : [i]));
  for (let first = 0; first < louder.length;) {
    const count = countRegular(steps, louder, first);
    const fade = louder.slice(first, first + count);
    const joined = hasWrongLastStep ? fade.slice(0, -1) : fade;
    if (count >= 3 && savedBytes(steps, joined) > 0) {
      replaceFade(result, fade, hasWrongLastStep);
      first += count;
    } else {
      first++;
    }
  }
  return result.filter(
    ({ changes, quieter, action }, i) =>
      quieter !== 0 || changes.length > 0 || action.type !== "wait" || steps[i].quieter === 0,
  );
}

/** How many of the changes from `first` on can be one fade. The last can be of any size. */
function countRegular(steps: readonly Step[], louder: readonly number[], first: number): number {
  const at = (i: number) => steps[louder[i]];
  const amount = at(first).quieter;
  let last = first;
  while (last + 1 < louder.length && last - first < MAX_STEPS) {
    const isSame = last === first || distance(last) === distance(first);
    if (!isSame || steps.slice(louder[last] + 1, louder[last + 1] + 1).some(stops)) break;
    last++;
    if (at(last).quieter !== amount) break;
  }
  return last - first + 1;

  function distance(i: number) {
    return at(i + 1).tick - at(i).tick;
  }
}

const stops = ({ stopsFade }: Step) => stopsFade;

const savedBytes = (steps: readonly Step[], fade: readonly number[]) =>
  fade.slice(1).reduce((sum, i) => {
    const { changes, action } = steps[i];
    const isOnlyVolume = changes.length === 0 && action.type === "wait";
    return sum + QUIETER_SIZE + (isOnlyVolume ? WAIT_SIZE : 0);
  }, QUIETER_SIZE - INSTRUCTION_SIZE);

function replaceFade(steps: Step[], fade: readonly number[], isLastSeparate: boolean) {
  const [first, second] = fade;
  const { tick, changes, quieter } = steps[first];
  const last = isLastSeparate ? 0 : steps[fade[fade.length - 1]].quieter;
  const wait = steps[second].tick - tick;
  const instruction = [
    codes.quieterInSteps,
    fade.length - 1,
    quieter & 0xff,
    ...word(wait),
    last & 0xff,
  ];
  for (const i of isLastSeparate ? fade.slice(0, -1) : fade) steps[i] = { ...steps[i], quieter: 0 };
  steps[first] = { ...steps[first], changes: [...changes, instruction] };
}
