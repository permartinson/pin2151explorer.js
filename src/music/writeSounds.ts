import type { SoundProgram } from "../rom/soundProgram.js";
import { codes } from "./codes.js";
import type { GameCodes } from "./codes.js";
import { FULL_SAMPLE_VOLUME } from "./NewMusic.js";
import type { NewMusicSound } from "./NewMusic.js";
import { waitStep, writeSteps } from "./Step.js";
import type { Step } from "./Step.js";
import type { MusicPart, TimeGrid } from "./TimeGrid.js";
import type { ChannelCode } from "./writeChannel.js";

export interface SoundsContext {
  readonly part: MusicPart;
  readonly program: SoundProgram;
  readonly game: GameCodes;
  /** What the tracks use for a sampled sound. */
  readonly idOf: (sound: number) => number;
}

/** Writes the instructions for the channel with the sampled sounds. */
export function writeSounds(
  sounds: ReadonlyMap<number, NewMusicSound>,
  ctx: SoundsContext,
): ChannelCode {
  const { game, program, idOf } = ctx;
  const { end, loopStart = end } = ctx.part;
  /** All music starts with full volume, which is place 0 in the list. */
  let volume = 0;
  let volumeInLoop = 0;
  const steps: Step[] = [];
  const setVolume = (next: number) => {
    const change = (next - volume) & 0xff;
    volume = next;
    return change === 0 ? [] : [[codes.sampleVolume, change]];
  };
  for (const [tick, { sound, volume: wanted = FULL_SAMPLE_VOLUME }] of sounds) {
    if (tick >= end) break;
    if (tick < loopStart) volumeInLoop = findVolume(wanted, program);
    steps.push(
      sound === null
        ? { ...waitStep(tick), action: { type: "stop-sample" } }
        : {
            ...waitStep(tick),
            changes: setVolume(findVolume(wanted, program)),
            action: { type: "sample", id: idOf(sound) },
          },
    );
  }
  const inLoop = steps.filter(({ tick }) => tick >= loopStart);
  if (inLoop.length > 0) inLoop.push({ ...waitStep(end), changes: setVolume(volumeInLoop) });
  const intro = steps.filter(({ tick }) => tick < loopStart);
  return {
    intro: writeSteps(intro, { start: 0, end: loopStart, game }),
    loop: inLoop.length > 0 ? writeSteps(inLoop, { start: loopStart, end, game }) : [],
    isHeld: true,
  };
}

/** Only the last sound at a moment is heard. */
export const placeSounds = (
  sounds: readonly NewMusicSound[],
  grid: TimeGrid,
): Map<number, NewMusicSound> =>
  new Map(sounds.map((sound) => [grid.toTicks(sound.time), { ...sound, time: 0 }]));

/** The place in the list of volumes with the closest one. */
function findVolume(volume: number, { sampleVolumes }: SoundProgram): number {
  const distances = Array.from(sampleVolumes, (known) => Math.abs(known - volume));
  return distances.indexOf(Math.min(...distances));
}
