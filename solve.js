// solve.js -- a faster stand-in for makefun-diff 1.0.0.
//
// run(input) returns exactly the patch makefun-diff 1.0.0 returns for { old, new }. The rule is the
// vendor's, unchanged: split each text after every "\n" (a "\r" stays in its line, a last line with no
// "\n" is a line too and equals nothing else), keep the common prefix of lines and then the common
// suffix of what is left, run Myers's greedy search on the middle and take the first path that reaches
// both ends -- furthest into the old text wins a diagonal, a deletion wins when a deletion and an
// insertion reach the same point, every run of equal lines is followed as far as it goes -- then group
// the change runs into hunks (three kept lines of context, runs at most six kept lines apart share a
// hunk) and write the patch.
//
// What is different here is only the machinery:
//   * every distinct line becomes a small integer once, so the search compares numbers, not strings;
//   * the search keeps the furthest old position of each diagonal in flat Int32Arrays, one row per
//     edit count, with no objects built inside the loop;
//   * the patch is assembled in an array of pieces and joined once.
//
// The rebuild after the search needs one row per edit count, which costs O(edits^2) integers: about
// 8 MB per 2,000 edits. The cases this runs on hold 1,200-2,000 changed lines, so that is a few tens
// of MB, well inside the sandbox.

export const FORMAT = 'makefun-diff/1';

/** Kept lines shown before and after a change run. */
const CONTEXT = 3;

// The three kinds of script segment, as small integers.
const KEEP = 0;
const DEL = 1;
const INS = 2;

// A slot of a search row that was never filled. Real positions are -1 .. len-1, so this never collides.
const UNSET = -2147483648;

// ------------------------------------------------------------------ lines as integers

// Cut a text into lines and intern them into `map` so that equal lines share an id. The ids go into
// `ids` (one per line, in order) and the line strings into `lines` (the patch prints them later), and
// returns `ids`. `map` is shared by both texts of a case, which is what makes two equal lines -- from
// either text -- the same number.
function internLines(text, lines, map) {
  const parts = text.split('\n');
  const last = parts.length - 1;
  const ids = new Int32Array(parts.length); // one slot per part, some never used
  let n = 0;
  // Every part but the last is a line that ended in "\n"; the "\n" is part of the line.
  for (let i = 0; i < last; i++) {
    const s = parts[i] + '\n';
    lines.push(s);
    let id = map.get(s);
    if (id === undefined) {
      id = map.size;
      map.set(s, id);
    }
    ids[n++] = id;
  }
  // The last part is a line only when the text does not end in "\n" (an empty tail is no line).
  const tail = parts[last];
  if (tail !== '') {
    lines.push(tail);
    let id = map.get(tail);
    if (id === undefined) {
      id = map.size;
      map.set(tail, id);
    }
    ids[n++] = id;
  }
  return ids;
}

// ------------------------------------------------------------------ Myers's greedy search

// The script of A into B, as flat [kind, count, kind, count, ...] pairs in forward order, for the
// middle of the two texts (the parts the prefix/suffix trim left). A and B are Int32Array views of
// interned line ids; they start and end on a difference, but nothing here relies on that.
//
// For every edit count d the search keeps the furthest old position reached on each diagonal k = x - y
// (x old lines, y new lines consumed; both are indices of the last line consumed, so -1 is "none").
// A row is an Int32Array of d + 1 slots, slot i holding diagonal k = -d + 2i. A path of d edits on
// diagonal k comes from the row below on diagonal k - 1 (one more old line consumed: a deletion) or on
// diagonal k + 1 (one more new line consumed: an insertion), and then follows every line equal in both
// as far as it can. Deletion wins a tie. The first path to reach both ends ends the search.
function scriptOf(A, B) {
  const n = A.length;
  const m = B.length;

  // d = 0: the run of equal lines both texts start with (they are one line in one text only).
  let x = -1;
  let y = -1;
  while (x + 1 < n && y + 1 < m && A[x + 1] === B[y + 1]) {
    x++;
    y++;
  }
  const row0 = new Int32Array(1);
  row0[0] = x;
  const rows = [row0];
  // Both texts consumed by that run alone: no edits.
  if (x + 1 >= n && y + 1 >= m) return [KEEP, x + 1];

  const maxD = n + m;
  let endD = 0;
  let endI = 0;
  let endX = 0;
  search: for (let d = 1; d <= maxD; d++) {
    const prev = rows[d - 1];
    const cur = new Int32Array(d + 1);
    rows.push(cur);
    for (let i = 0; i <= d; i++) {
      const k = -d + 2 * i;
      // Diagonal k - 1 of the row below sits at slot i - 1; it can be extended by a deletion.
      let canRemove = false;
      let removeVal = 0;
      if (i > 0) {
        const v = prev[i - 1];
        if (v !== UNSET) {
          removeVal = v;
          canRemove = v + 1 < n; // never move past the end of the old text
        }
      }
      // Diagonal k + 1 of the row below sits at slot i; it can be extended by an insertion.
      let canAdd = false;
      let addVal = 0;
      if (i < d) {
        const v = prev[i];
        if (v !== UNSET) {
          addVal = v;
          canAdd = v - k < m; // never move past the end of the new text
        }
      }
      if (!canRemove && !canAdd) {
        cur[i] = UNSET;
        continue;
      }
      // The candidate further into the old text wins; the deletion when both reach the same point.
      const byDeletion = canRemove ? removeVal + 1 : -2;
      const byInsertion = canAdd ? addVal : -2;
      if (byDeletion >= byInsertion) {
        x = removeVal + 1;
      } else {
        x = addVal;
      }
      y = x - k;
      // Follow every line equal in both as far as it goes (a run of one kind growing by one line).
      while (x + 1 < n && y + 1 < m && A[x + 1] === B[y + 1]) {
        x++;
        y++;
      }
      cur[i] = x;
      if (x + 1 >= n && y + 1 >= m) {
        endD = d;
        endI = i;
        endX = x;
        break search;
      }
    }
  }

  // Walk the winning path back, one edit at a time, writing the script out in reverse: each step is one
  // deletion or insertion (the exact choice the forward pass made) and then the run of equal lines that
  // followed it. The very first run, before any edit, comes last.
  const rev = [];
  let d = endD;
  let k = endD === 0 ? 0 : -endD + 2 * endI;
  x = endX;
  while (d > 0) {
    const prev = rows[d - 1];
    const i = (k + d) >> 1;
    let canRemove = false;
    let removeVal = 0;
    if (i > 0) {
      const v = prev[i - 1];
      if (v !== UNSET) {
        removeVal = v;
        canRemove = v + 1 < n;
      }
    }
    let canAdd = false;
    let addVal = 0;
    if (i < d) {
      const v = prev[i];
      if (v !== UNSET) {
        addVal = v;
        canAdd = v - k < m;
      }
    }
    const byDeletion = canRemove ? removeVal + 1 : -2;
    const byInsertion = canAdd ? addVal : -2;
    let xp;
    if (byDeletion >= byInsertion) {
      xp = removeVal;
      k--;
      // After the deletion the old text stands one line further on, then equal lines follow.
      const kept = x - xp - 1;
      if (kept > 0) rev.push(KEEP, kept);
      rev.push(DEL, 1);
    } else {
      xp = addVal;
      k++;
      // After the insertion the new text stands one line further on, then equal lines follow.
      const kept = x - xp;
      if (kept > 0) rev.push(KEEP, kept);
      rev.push(INS, 1);
    }
    d--;
    x = xp;
  }
  if (x + 1 > 0) rev.push(KEEP, x + 1);
  return rev;
}

// ------------------------------------------------------------------ the patch

// A line as the patch writes it. A line with no final newline is written with one and followed by a
// line "%", which is how the reader knows the line ended the text.
function bareAware(line) {
  return line.charCodeAt(line.length - 1) === 10;
}

/** makefun-diff 1.0.0's patch of input.old into input.new, as one string. */
export function diffPatch(input) {
  if (input === null || typeof input !== 'object' || typeof input.old !== 'string' || typeof input.new !== 'string') {
    throw new TypeError('makefun-diff: the input is { old, new }, two strings');
  }
  const a = [];
  const b = [];
  const map = new Map();
  const oldIds = internLines(input.old, a, map);
  const newIds = internLines(input.new, b, map);
  const n = a.length;
  const m = b.length;

  // The common prefix of lines, then the common suffix of the lines left.
  let prefix = 0;
  const lim = n < m ? n : m;
  while (prefix < lim && oldIds[prefix] === newIds[prefix]) prefix++;
  let suffix = 0;
  const slim = (n - prefix) < (m - prefix) ? (n - prefix) : (m - prefix);
  while (suffix < slim && oldIds[n - 1 - suffix] === newIds[m - 1 - suffix]) suffix++;

  // The script of the middle, in forward order ([kind, count] pairs), plus the kept lines around it.
  const midA = oldIds.subarray(prefix, n - suffix);
  const midB = newIds.subarray(prefix, m - suffix);
  const rev = scriptOf(midA, midB);

  // The change runs: each a stretch of deletions then insertions between two kept lines, which starts at
  // old line co and new line cp. The script is walked from its end to its front (rev holds it reversed),
  // so the counts come out the same as makefun-diff's own bookkeeping.
  const co = [];
  const cp = [];
  const cdel = [];
  const cins = [];
  let o = prefix;
  let p = prefix;
  let deleted = 0;
  let inserted = 0;
  for (let t = rev.length - 2; t >= 0; t -= 2) {
    const kind = rev[t];
    const count = rev[t + 1];
    if (kind === KEEP) {
      o += count;
      p += count;
      continue;
    }
    let c = co.length - 1;
    if (c < 0 || co[c] + cdel[c] !== o || cp[c] + cins[c] !== p) {
      co.push(o);
      cp.push(p);
      cdel.push(0);
      cins.push(0);
      c = co.length - 1;
    }
    if (kind === DEL) {
      cdel[c] += count;
      o += count;
      deleted += count;
    } else {
      cins[c] += count;
      p += count;
      inserted += count;
    }
  }

  // The hunks: change runs at most 2 * CONTEXT kept lines apart share one; each keeps the first and the
  // last change run it holds.
  const hFirst = [];
  const hLast = [];
  for (let c = 0; c < co.length; c++) {
    const h = hFirst.length - 1;
    if (h >= 0 && co[c] - (co[hLast[h]] + cdel[hLast[h]]) <= 2 * CONTEXT) {
      hLast[h] = c;
      continue;
    }
    hFirst.push(c);
    hLast.push(c);
  }

  // The patch: the header, then a line per hunk and one line per line it covers. Pieces are collected
  // and joined once -- the single biggest string this program makes.
  const out = [
    FORMAT + ' old=' + n + ' new=' + m + ' hunks=' + hFirst.length + ' deleted=' + deleted + ' inserted=' + inserted + '\n',
  ];
  for (let h = 0; h < hFirst.length; h++) {
    const first = hFirst[h];
    const last = hLast[h];
    // Three kept lines before the first run, and three after the last (or what the text holds).
    const oldStart = co[first] - CONTEXT < 0 ? 0 : co[first] - CONTEXT;
    const newStart = cp[first] - (co[first] - oldStart);
    let after = n - (co[last] + cdel[last]);
    if (after > CONTEXT) after = CONTEXT;
    const oldEnd = co[last] + cdel[last] + after;
    const newEnd = cp[last] + cins[last] + after;
    out.push('@ ' + (oldStart + 1) + ' ' + (oldEnd - oldStart) + ' ' + (newStart + 1) + ' ' + (newEnd - newStart) + '\n');
    // Kept lines between the runs are printed; inside a run the deletions come first, then the insertions.
    let at = oldStart;
    for (let c = first; c <= last; c++) {
      for (; at < co[c]; at++) {
        const line = a[at];
        out.push(bareAware(line) ? '=' + line : '=' + line + '\n%\n');
      }
      const dEnd = co[c] + cdel[c];
      for (let i = co[c]; i < dEnd; i++) {
        const line = a[i];
        out.push(bareAware(line) ? '-' + line : '-' + line + '\n%\n');
      }
      const iEnd = cp[c] + cins[c];
      for (let i = cp[c]; i < iEnd; i++) {
        const line = b[i];
        out.push(bareAware(line) ? '+' + line : '+' + line + '\n%\n');
      }
      at = dEnd;
    }
    for (; at < oldEnd; at++) {
      const line = a[at];
      out.push(bareAware(line) ? '=' + line : '=' + line + '\n%\n');
    }
  }
  return out.join('');
}

/** The entry point the harness calls: the patch of one case's input. */
export function run(input) {
  return diffPatch(input);
}
