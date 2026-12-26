/**
 * Finds how many ticks earlier the loop of a channel can start, because the end of the intro is the
 * same as the end of the loop. Music from a tracker often has the loop once more as its intro.
 */
export function findFold(
  timeline: ReadonlyMap<number, unknown>,
  { loopStart, end }: { readonly loopStart: number; readonly end: number },
): number {
  const length = end - loopStart;
  // The last moment that isn't the same as the one that is a loop earlier.
  let lastChange = length - 1;
  for (const tick of timeline.keys()) {
    for (const later of [tick, tick + length]) {
      if (later <= lastChange || later >= end) continue;
      const [now, before] = [timeline.get(later), timeline.get(later - length)];
      if (JSON.stringify(now) !== JSON.stringify(before)) lastChange = later;
    }
  }
  return end - 1 - lastChange;
}
