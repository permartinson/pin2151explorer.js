import { formatAddress, formatTrackNumber } from "../hex.js";
import type { Track, TrackNote, TrackSound } from "./Track.js";

const noteNames = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];

interface Line {
  readonly time: number;
  readonly text: string;
}

/** Lists the notes and sounds of a track in the order they start. */
export function describeTrack(track: Track): string {
  const { loop, duration } = track;
  const lines: Line[] = [
    ...track.notes.map((note) => ({ time: note.time, text: describeNote(note) })),
    ...track.sounds.map((sound) => ({ time: sound.time, text: describeSound(sound) })),
  ].sort((a, b) => a.time - b.time);
  const isIntro = ({ time }: Line) => loop !== undefined && time < loop.startTime;
  const intro = lines.filter(isIntro);
  const rest = lines.filter((line) => !isIntro(line));

  const deferred = track.isDeferred ? ", waits for a good place in the music" : "";
  const sections = [`Track ${formatTrackNumber(track.number)}, ${track.kind}${deferred}`];
  if (intro.length > 0) sections.push("Intro:", ...intro.map(formatLine));
  if (loop) sections.push("Loop:");
  sections.push(...rest.map(formatLine), `${formatTime(duration)}  ${describeEnd(track)}`);
  return sections.join("\n") + "\n";
}

function describeEnd({ loop, isCut }: Track): string {
  if (loop) return `back to ${formatTime(loop.startTime).trim()}`;
  return isCut ? "goes on, but the rest is left out" : "end";
}

function describeNote({ channel, pitch, duration, instrument, volume, isTied }: TrackNote): string {
  const nearest = Math.round(pitch);
  const name = `${noteNames[nearest % 12]}${Math.floor(nearest / 12) - 1}`;
  const from = instrument === undefined ? "" : `instrument ${instrument}, `;
  const tied = isTied ? ", tied" : "";
  return `channel ${channel}  ${name.padEnd(4)} ${duration.toFixed(2)} s  (${from}volume ${volume}${tied})`;
}

const describeSound = ({ kind, address }: TrackSound) =>
  `${kind === "speech" ? "speech" : "sound"} ${formatAddress(address)}`;

const formatLine = ({ time, text }: Line) => `${formatTime(time)}  ${text}`;

const formatTime = (seconds: number) => seconds.toFixed(2).padStart(7);
