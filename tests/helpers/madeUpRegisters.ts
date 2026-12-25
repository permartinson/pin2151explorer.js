const KEY = 0x08;
const TIMERS = 0x14;
/** Registers for the whole chip: the test register, noise, and the tremolo and vibrato. */
const sharedRegisters = [0x01, 0x0f, 0x18, 0x19, 0x19, 0x1b];

interface RegisterWrite {
  readonly time: number;
  readonly register: number;
  readonly value: number;
}

/** Numbers for the YM2151 that look random but are the same every time, in the order of time. */
export function makeRegisterWrites(seed: number, length: number): RegisterWrite[] {
  let state = seed * 7919;
  const random = (limit: number) => {
    state = (Math.imul(state, 1103515245) + 12345) & 0x7fffffff;
    return (state >> 8) % limit;
  };
  const writes: RegisterWrite[] = [];
  const add = (time: number, register: number, value: number) =>
    writes.push({ time, register, value });

  for (let register = 0; register < 0x100; register++) {
    if (register === KEY || register === TIMERS) continue;
    const isLevel = register >= 0x60 && register < 0x80;
    add(0, register, register === 1 ? 0 : random(isLevel ? 50 : 0x100));
  }
  const longestPause = seed % 3 ? 900 : 60;
  for (let time = random(longestPause); time < length; time += random(longestPause)) {
    if (random(2)) {
      add(time, KEY, random(0x80));
      continue;
    }
    const register = random(4)
      ? 0x20 + random(0xe0)
      : sharedRegisters[random(sharedRegisters.length)];
    // The test register starts the tremolo and vibrato again, and does nothing else.
    add(time, register, register === 1 ? (random(4) ? 0 : 2) : random(0x100));
  }
  return writes;
}
