import type { NewMusic, NewMusicEvent, Rom, Track } from "../../src/Pin2151Explorer.js";

const CHANNELS = 8;
const FULL_VOLUME = 127;

/** The volume of a note that is as loud as the instrument is by itself. */
function loudest(rom: Rom, number: number): number {
  const { algorithm, operators } = rom.instruments.get(number) ?? { algorithm: 7, operators: [] };
  // Which operators are heard, in the order M1, C1, M2, C2.
  const heard = [[3], [3], [3], [3], [1, 3], [1, 2, 3], [1, 2, 3], [0, 1, 2, 3]][algorithm];
  return FULL_VOLUME - Math.min(...heard.map((i) => operators[i].totalLevel));
}

/** The notes of a track as new music. Leaves out what changes during the notes. */
export function toNewMusic(rom: Rom, track: Track): NewMusic {
  const numbers = [...new Set(track.notes.map(({ instrument = 0 }) => instrument))];
  const channels = Array.from({ length: CHANNELS }, (): NewMusicEvent[] => []);
  for (const { channel, time, duration, pitch, instrument = 0, volume } of track.notes) {
    const events = channels[channel];
    const last = events[events.length - 1] as NewMusicEvent | undefined;
    if (last?.type === "off" && last.time >= time) events.pop();
    const relative = volume + FULL_VOLUME - loudest(rom, instrument);
    events.push(
      {
        type: "note",
        time,
        pitch,
        instrument: numbers.indexOf(instrument),
        volume: Math.min(FULL_VOLUME, relative),
      },
      { type: "off", time: Math.min(track.duration, time + duration) },
    );
  }
  return {
    duration: track.duration,
    loopStartTime: track.loop?.startTime,
    channels,
    instruments: numbers.map((number) => Uint8Array.from(rom.instruments.get(number)?.bytes ?? [])),
    sounds: track.sounds
      .filter(({ kind, sound }) => kind === "sampled" && sound >= 0)
      .map(({ time, sound, volume }) => ({ time, sound, volume })),
  };
}
