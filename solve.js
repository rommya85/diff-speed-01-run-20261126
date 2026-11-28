// solve.js — a faster drop-in for makefun-diff 1.0.0.
//
// Same algorithm as makefun-diff (Myers greedy search with make.fun's
// deletion-wins tie-break, common prefix/suffix trim, 3 lines of context,
// hunks merged at <= 6 kept lines apart), reimplemented with faster
// bookkeeping:
//   * lines are interned to small integer ids (one Map per case), so the
//     hot loop compares integers instead of strings;
//   * the Myers search keeps the furthest x per diagonal in typed arrays
//     with a compact trace and reconstructs the script by backtracking,
//     instead of allocating a linked path object per (d, k) step (the
//     reference's hot path, ~76% of its CPU, plus ~9% GC from the churn);
//   * the tokenizer is a single indexOf pass producing slices (no split +
//     template-string rebuild);
//   * index ranges replace sliced copies of the middle region.
//
// The output is byte-identical to makefun-diff 1.0.0 on every input: the
// search visits diagonals in the same order, applies the same
// can-remove/can-add guards and the same deletion-wins tie-break, follows
// each snake as far as it goes, and stops at the first (d, k) reaching
// both ends; backtracking replays exactly those choices (one shared `pick`
// helper, so forward and backward can never disagree).

const FORMAT = 'makefun-diff/1';
const CONTEXT = 3;
const KEEP = '=';
const DELETE = '-';
const INSERT = '+';
/** No path on a diagonal (x is always >= -1, so -2 is never a real x). */
const UNDEF = -2;

/** A text's lines, each with its "\n" (the last one without, when the text does not end in one). */
function tokenize(text, intern, strs, ids) {
  let start = 0;
  for (;;) {
    const nl = text.indexOf('\n', start);
    if (nl === -1) {
      if (start < text.length) {
        const line = text.slice(start);
        strs.push(line);
        let id = intern.get(line);
        if (id === undefined) { id = intern.size; intern.set(line, id); }
        ids.push(id);
      }
      return;
    }
    const line = text.slice(start, nl + 1);
    strs.push(line);
    let id = intern.get(line);
    if (id === undefined) { id = intern.size; intern.set(line, id); }
    ids.push(id);
    start = nl + 1;
  }
}

/**
 * The step's choice on diagonal k at edit depth d, from the previous level's
 * furthest-x array `prev` (compact: index (k+d)/2 holds diagonal k).
 * Returns 1 for a deletion (x after the edit = prev[ki-1] + 1), 0 for an
 * insertion (x after the edit = prev[ki]), -1 when neither move is a
 * candidate. Mirrors makefun-diff's rule exactly: the candidate further into
 * the old text, and the deletion when both reach the same point; a move past
 * either text's end is no candidate.
 */
function pick(prev, ki, k, N, M) {
  let canDel = false;
  let canIns = false;
  let xDel = -2;
  let xIns = -2;
  if (ki > 0) {
    const px = prev[ki - 1];
    if (px !== UNDEF && px + 1 < N) { canDel = true; xDel = px + 1; }
  }
  if (ki < prev.length) {
    const px = prev[ki];
    if (px !== UNDEF && px - k < M) { canIns = true; xIns = px; }
  }
  if (!canDel && !canIns) return -1;
  if (canDel && (!canIns || xDel >= xIns)) return 1;
  return 0;
}

/**
 * The runs of the edit script of A[a0..a1) into B[b0..b1): [{ kind, count }],
 * in order — the same script makefun-diff's editRuns returns for the same
 * slices. Positions are last-consumed indexes (-1 for none); diagonals are
 * k = x - y; the trace keeps one Int32Array per depth d, compact-indexed by
 * (k + d) / 2.
 */
function myersRuns(a, a0, a1, b, b0, b1) {
  const N = a1 - a0;
  const M = b1 - b0;
  if (N === 0 && M === 0) return [];
  // Subarray views so the hot loop indexes from 0 (no a0/b0 adds per access).
  const A = a.subarray(a0, a1);
  const B = b.subarray(b0, b1);
  const trace = [];
  // d = 0: the initial snake on diagonal 0.
  let V = new Int32Array(1);
  let x = -1;
  const lim0 = Math.min(N, M) - 1;
  while (x < lim0 && A[x + 1] === B[x + 1]) x++;
  V[0] = x;
  trace.push(V);
  let D = -1;
  let K = 0;
  // For k >= 0 the old-text bound implies the new-text one exactly when N <= M.
  const nLeM = N <= M;
  if (x + 1 < N || x + 1 < M) {
    outer: for (let d = 1; d <= N + M; d++) {
      V = new Int32Array(d + 1);
      trace.push(V);
      const prev = trace[d - 1];
      for (let ki = 0; ki <= d; ki++) {
        const k = ki * 2 - d;
        // Inlined `pick` (the forward loop is the hot path: ~7M steps a
        // case, and the snake almost never runs, so every call and every
        // precomputed bound here is pure overhead).
        let xx;
        if (ki > 0) {
          const px = prev[ki - 1];
          if (px !== UNDEF && px + 1 < N) {
            const xDel = px + 1;
            if (ki >= prev.length) { xx = xDel; }
            else {
              const qx = prev[ki];
              if (qx === UNDEF || qx - k >= M || xDel >= qx) xx = xDel;
              else xx = qx;
            }
          } else if (ki < prev.length) {
            const qx = prev[ki];
            if (qx !== UNDEF && qx - k < M) xx = qx;
            else { V[ki] = UNDEF; continue; }
          } else { V[ki] = UNDEF; continue; }
        } else if (ki < prev.length) {
          const qx = prev[ki];
          if (qx !== UNDEF && qx - k < M) xx = qx;
          else { V[ki] = UNDEF; continue; }
        } else { V[ki] = UNDEF; continue; }
        // The snake: try the first line directly; only compute its bound
        // when it matches (it almost never does on these cases).
        const inBounds = nLeM
          ? (k >= 0 ? xx + 1 < N : (xx + 1 < N && xx + 1 - k < M))
          : (xx + 1 < N && xx + 1 - k < M);
        if (inBounds && A[xx + 1] === B[xx + 1 - k]) {
          xx++;
          const lim = Math.min(N, M + k) - 1;
          while (xx < lim && A[xx + 1] === B[xx + 1 - k]) xx++;
        }
        V[ki] = xx;
        if (xx + 1 >= N && xx - k + 1 >= M) { D = d; K = k; break outer; }
      }
    }
  } else {
    D = 0;
    K = 0;
  }
  if (D < 0) throw new Error('makefun-diff: the search ended without reaching both ends');
  // Backtrack from the end, replaying the forward choices.
  const rev = [];
  let X = N; // old lines consumed
  let k = K;
  for (let d = D; d >= 1; d--) {
    const prev = trace[d - 1];
    const ki = (k + d) >> 1;
    const choice = pick(prev, ki, k, N, M);
    const xEdit = choice === 1 ? prev[ki - 1] + 1 : prev[ki];
    const Xedit = xEdit + 1; // old lines consumed right after the edit
    const keep = X - Xedit; // the snake after the edit
    if (keep > 0) rev.push({ kind: KEEP, count: keep });
    rev.push({ kind: choice === 1 ? DELETE : INSERT, count: 1 });
    if (choice === 1) { X = Xedit - 1; k = k - 1; }
    else { X = Xedit; k = k + 1; }
  }
  if (X > 0) rev.push({ kind: KEEP, count: X }); // the initial snake
  const runs = [];
  for (let i = rev.length - 1; i >= 0; i--) {
    const r = rev[i];
    const last = runs[runs.length - 1];
    if (last !== undefined && last.kind === r.kind) last.count += r.count;
    else runs.push({ kind: r.kind, count: r.count });
  }
  return runs;
}

/** A line as the patch writes it: its op, the line, a newline, and "%" on a line of its own when it had none. */
function written(op, line) {
  return line.endsWith('\n') ? `${op}${line}` : `${op}${line}\n%\n`;
}

/** make.fun's own patch of input.old into input.new (the header). */
export function diffPatch(input) {
  if (input === null || typeof input !== 'object' || typeof input.old !== 'string' || typeof input.new !== 'string') {
    throw new TypeError('makefun-diff: the input is { old, new }, two strings');
  }
  const oldText = input.old;
  const newText = input.new;
  if (oldText === newText) {
    // Identical texts are the first line alone.
    const parts = oldText.split('\n');
    const n = parts.length - 1 + (parts[parts.length - 1] !== '' ? 1 : 0);
    return `${FORMAT} old=${n} new=${n} hunks=0 deleted=0 inserted=0\n`;
  }
  const intern = new Map();
  const aStr = [];
  const bStr = [];
  const aIds = [];
  const bIds = [];
  tokenize(oldText, intern, aStr, aIds);
  tokenize(newText, intern, bStr, bIds);
  const a = Int32Array.from(aIds);
  const b = Int32Array.from(bIds);
  const n = a.length;
  const m = b.length;
  // The common prefix, then the common suffix of what is left.
  let prefix = 0;
  while (prefix < n && prefix < m && a[prefix] === b[prefix]) prefix++;
  let suffix = 0;
  while (suffix < n - prefix && suffix < m - prefix && a[n - 1 - suffix] === b[m - 1 - suffix]) suffix++;
  const runs = [];
  if (prefix > 0) runs.push({ kind: KEEP, count: prefix });
  runs.push(...myersRuns(a, prefix, n - suffix, b, prefix, m - suffix));
  if (suffix > 0) runs.push({ kind: KEEP, count: suffix });

  // The change runs: each a stretch of deletions and insertions between two kept lines, at old line o and new line p.
  const changes = [];
  let o = 0;
  let p = 0;
  let deleted = 0;
  let inserted = 0;
  for (const r of runs) {
    if (r.kind === KEEP) {
      o += r.count;
      p += r.count;
      continue;
    }
    let c = changes.at(-1);
    if (c === undefined || c.o + c.dels !== o || c.p + c.ins !== p) {
      c = { o, p, dels: 0, ins: 0 };
      changes.push(c);
    }
    if (r.kind === DELETE) {
      c.dels += r.count;
      o += r.count;
      deleted += r.count;
    } else {
      c.ins += r.count;
      p += r.count;
      inserted += r.count;
    }
  }

  // The hunks: change runs at most 2 * CONTEXT kept lines apart share one.
  const hunks = [];
  for (const c of changes) {
    const h = hunks.at(-1);
    const prev = h?.at(-1);
    if (prev !== undefined && c.o - (prev.o + prev.dels) <= 2 * CONTEXT) h.push(c);
    else hunks.push([c]);
  }
  const out = [`${FORMAT} old=${n} new=${m} hunks=${hunks.length} deleted=${deleted} inserted=${inserted}\n`];
  for (const h of hunks) {
    const first = h[0];
    const last = h.at(-1);
    const oldStart = Math.max(0, first.o - CONTEXT);
    const newStart = first.p - (first.o - oldStart);
    const after = Math.min(CONTEXT, n - (last.o + last.dels));
    const oldEnd = last.o + last.dels + after;
    const newEnd = last.p + last.ins + after;
    out.push(`@ ${oldStart + 1} ${oldEnd - oldStart} ${newStart + 1} ${newEnd - newStart}\n`);
    let at = oldStart;
    for (const c of h) {
      for (; at < c.o; at++) out.push(written(KEEP, aStr[at]));
      for (let i = 0; i < c.dels; i++) out.push(written(DELETE, aStr[c.o + i]));
      for (let i = 0; i < c.ins; i++) out.push(written(INSERT, bStr[c.p + i]));
      at = c.o + c.dels;
    }
    for (; at < oldEnd; at++) out.push(written(KEEP, aStr[at]));
  }
  return out.join('');
}

/** makefun-diff 1.0.0's answer for one case's input. */
export function run(input) {
  return diffPatch(input);
}
