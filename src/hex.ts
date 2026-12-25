/** How the number of a track is written: 2 digits, or 4 for those that begin with 7A. */
export const formatTrackNumber = (number: number) => toHex(number, number > 0xff ? 4 : 2);

/** The name of a sound without a name of its own: its bank and address, as in `C0:4000`. */
export const formatAddress = (address: number) =>
  `${toHex(address >> 16, 2)}:${toHex(address & 0xffff, 4)}`;

const toHex = (value: number, digits: number) =>
  value.toString(16).toUpperCase().padStart(digits, "0");
