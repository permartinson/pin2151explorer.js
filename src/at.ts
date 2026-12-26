/** The item at the index, counted from the end if it is negative, or undefined if there is none. */
export const at = <T>(list: readonly T[], index: number): T | undefined =>
  list[index < 0 ? list.length + index : index];
