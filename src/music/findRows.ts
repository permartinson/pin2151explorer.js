/** Numbers that come at several places. Some of the places can overlap. */
export interface Row {
  readonly length: number;
  readonly starts: readonly number[];
}

/** All rows that come more than once and can't be longer without losing a place. */
export function findRows(all: readonly number[]): Row[] {
  const order = sortEnds(all);
  const same = countSame(all, order);
  const rows: Row[] = [];
  const open: { length: number; first: number }[] = [];
  for (let i = 1; i <= order.length; i++) {
    const length = i < order.length ? same[i] : 0;
    let first = i - 1;
    while (open.length > 0 && open[open.length - 1].length > length) {
      const last = open[open.length - 1];
      open.pop();
      ({ first } = last);
      rows.push({ length: last.length, starts: Array.from(order.subarray(first, i)) });
    }
    if (length > (open.length > 0 ? open[open.length - 1].length : 0)) open.push({ length, first });
  }
  return rows;
}

/** The positions, in the order of what comes from there on: a suffix array. */
function sortEnds(all: readonly number[]): Int32Array {
  const { length } = all;
  const order = Int32Array.from(all, (_, i) => i);
  const lowest = all.reduce((least, token) => Math.min(least, token), 0);
  let ranks = Int32Array.from(all, (token) => token - lowest);
  for (let step = 1; ; step *= 2) {
    const known = ranks;
    const offset = step === 1 ? 0 : step / 2;
    const rankAfter = (i: number) => (offset > 0 && i + offset < length ? known[i + offset] : -1);
    order.sort((a, b) => known[a] - known[b] || rankAfter(a) - rankAfter(b));
    const next = new Int32Array(length);
    for (let i = 1; i < length; i++) {
      const [a, b] = [order[i - 1], order[i]];
      const isSame = known[a] === known[b] && rankAfter(a) === rankAfter(b);
      next[b] = next[a] + (isSame ? 0 : 1);
    }
    ranks = next;
    if (length === 0 || ranks[order[length - 1]] === length - 1) return order;
  }
}

/** How many tokens each position has in common with the one before in the order. */
function countSame(all: readonly number[], order: Int32Array): Int32Array {
  const place = new Int32Array(order.length);
  order.forEach((start, i) => (place[start] = i));
  const same = new Int32Array(order.length);
  let count = 0;
  for (let i = 0; i < all.length; i++) {
    if (place[i] === 0) {
      count = 0;
      continue;
    }
    const other = order[place[i] - 1];
    while (i + count < all.length && all[i + count] === all[other + count]) count++;
    same[place[i]] = count;
    count = Math.max(0, count - 1);
  }
  return same;
}
