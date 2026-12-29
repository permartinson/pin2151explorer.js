import type { Chip } from "./banks.js";

/** The games and their sound ROMs, by CRC-32. Most of the numbers are from PinMAME. */
const games: Readonly<Record<string, Partial<Record<Chip, readonly number[]>>>> = {
  "Bram Stoker's Dracula": { U18: [0x372ffb90], U15: [0x77b5abe2], U14: [0x5137aaf5] },
  "Creature from the Black Lagoon": { U18: [0x87267bcc], U15: [0x15477d6f], U14: [0x6b02bee4] },
  "Doctor Who": {
    U18: [0xb9120ce9, 0x1ca78024, 0x357e0b6f],
    U15: [0x9b87ff26],
    U14: [0x71f7d55b],
  },
  "Fish Tales": { U18: [0x48d2760a] },
  Funhouse: { U18: [0x11c8944a, 0x7f6c7045], U15: [0x0744b9f5], U14: [0x3394b69b] },
  "Gilligan's Island": { U18: [0xea53e196], U15: [0xf8241dc9], U14: [0x0e7a4140] },
  "Harley-Davidson": { U18: [0x810d98c0], U15: [0xe7870938] },
  "Hot Shot Basketball": { U18: [0xa0e5beba], U14: [0xa3ccf557] },
  Hurricane: { U18: [0x63944b37], U15: [0x93d02c62], U14: [0x51c82899] },
  Slugfest: { U18: [0x78092c83], U15: [0xadcaeaa1], U14: [0xb830b419] },
  "Terminator 2: Judgment Day": {
    U18: [0x2280bdd0, 0x4e6987e2],
    // The second is a copy with one wrong bit, which is spread as the file U15SND_P.
    U15: [0xdad03ad1, 0x779144bb],
    U14: [0x9addc9dc, 0x88f7359c, 0xb4d64152],
  },
  "The Addams Family": { U18: [0x131ae471] },
  "The Addams Family Special Collectors Edition": { U18: [0x02e824a9], U15: [0xb8c88c75] },
  "The Getaway: High Speed II": { U18: [0x37bbe485] },
  "The Machine: Bride of Pinbot": { U18: [0xf3f53896], U15: [0xfb49513b], U14: [0xbe2a736a] },
  "The Party Zone": { U18: [0xb7fbba98], U15: [0x168bcc52], U14: [0x4d8897ce] },
  "Twilight Zone": {
    U18: [0xa021a494, 0x66575ec2, 0x1f750672],
    U15: [0x389d2442],
    U14: [0x5a67bd56],
  },
  "White Water": {
    U18: [0x6f483215, 0xe0e51ea6, 0x7a9ace30],
    U15: [0xfe1ae71b, 0xa2a8e005, 0x8eb9033f],
    U14: [0xf3faa427],
  },
  "Black Rose": { U18: [0x7d446e7d], U15: [0x10250e96], U14: [0x490bb87f] },
};

/**
 * The CRC-32 of the sound programs without the list of checksums, which stay the same when sounds
 * are replaced and ROMs are added.
 */
const programs: Readonly<Record<number, string>> = {
  0x2e72d484: "Creature from the Black Lagoon",
  0xe1649031: "Funhouse",
  0x958496ca: "Slugfest",
  0x66d79524: "Terminator 2: Judgment Day",
  0x457cd755: "The Addams Family",
  0xe9c53b18: "Twilight Zone",
  0x57b67632: "Black Rose",
  0xccfbfaae: "Bram Stoker's Dracula",
  0xa6bd94f1: "Doctor Who",
  0x0f399590: "Fish Tales",
  0x76178215: "Gilligan's Island",
  0xdc98953d: "Harley-Davidson",
  0xd11f89bf: "Hot Shot Basketball",
  0x71792333: "Hurricane",
  0xd1be79c6: "Terminator 2: Judgment Day",
  0x557397ea: "The Addams Family Special Collectors Edition",
  0xee560f62: "The Getaway: High Speed II",
  0xcf9ec635: "The Machine: Bride of Pinbot",
  0xaf4cb765: "The Party Zone",
  0x84de5732: "White Water",
};

/** The name of the game with this sound program, if it is a known one. */
export const findGameByProgram = (crc: number): string | undefined => programs[crc];

/** The name of the game that a file with this CRC-32 belongs to, if it is a known one. */
export function findGame(chip: Chip, crc: number): string | undefined {
  return Object.keys(games).find((name) => games[name][chip]?.includes(crc));
}
