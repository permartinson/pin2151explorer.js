/**
 * Why the library couldn't do something:
 *
 * - `not-a-sound-rom`: none of the files is a sound ROM that the library can read.
 * - `missing-u18`: there are other sound ROMs, but not U18, which has the lists of everything.
 * - `several-games`: the files have sound ROMs from more than one game or version.
 * - `unsupported-format`: the file is a U18, but its sound program isn't one that the library knows.
 * - `damaged`: something in the ROM can't be read.
 * - `invalid-sound`: the samples for a new sound can't be used.
 * - `invalid-music`: something in the new music can't be used, or the track isn't music.
 * - `no-room`: there isn't enough empty space in the ROM for a new sound or new music.
 * - `invalid-size`: the game can't have a sound ROM of that size in that place.
 */
export type Pin2151ExplorerErrorCode =
  | "not-a-sound-rom"
  | "missing-u18"
  | "several-games"
  | "unsupported-format"
  | "damaged"
  | "invalid-sound"
  | "invalid-music"
  | "no-room"
  | "invalid-size";

/** An error that the library throws on purpose. */
export class Pin2151ExplorerError extends Error {
  public override readonly name = "Pin2151ExplorerError";

  constructor(
    /** Tells the errors apart. The message can change between versions, but not the code. */
    public readonly code: Pin2151ExplorerErrorCode,
    message: string,
  ) {
    super(message);
  }
}

/** What `read` returns, or undefined if it comes to something damaged. */
export function undefinedIfDamaged<T>(read: () => T): T | undefined {
  try {
    return read();
  } catch (error) {
    if (error instanceof Pin2151ExplorerError && error.code === "damaged") return undefined;
    throw error;
  }
}
