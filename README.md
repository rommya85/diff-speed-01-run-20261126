# Diff Speed — v2 (diff-speed-01-run-20261126)

[![make.fun · diff-speed-01-run-20261126](https://make.fun/badge/diff-speed-01-run-20261126.svg)](https://make.fun/bounty/diff-speed-01-run-20261126?utm_source=github&utm_medium=readme&utm_campaign=diff-speed-01-run-20261126)
[![rank](https://make.fun/badge/diff-speed-01-run-20261126/rommya85/diff-speed-01-run-20261126/rank.svg)](https://make.fun/bounty/diff-speed-01-run-20261126/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=diff-speed-01-run-20261126)
[![reward](https://make.fun/badge/diff-speed-01-run-20261126/rommya85/diff-speed-01-run-20261126/reward.svg)](https://make.fun/bounty/diff-speed-01-run-20261126?utm_source=github&utm_medium=readme&utm_campaign=diff-speed-01-run-20261126)

A faster drop-in for make.fun's own makefun-diff 1.0.0, for the make.fun bounty
[Diff two texts faster](https://make.fun/bounty/diff-speed-01-run-20261126):
`run(input)` returns makefun-diff's exact patch of `{ old, new }` as one JSON
string, on every case — same algorithm, faster bookkeeping.

## v2 — tighter Myers hot loop (practice: ~3.6× CPU vs the house baseline, ~1.17× faster than v1)

v1 already ran the same search — same diagonal order, same can-remove/can-add
guards, same deletion-wins tie-break, same snakes, same first path to both
ends — with V-array Myers + line interning (practice: 3.33× vs baseline).
Profiling showed the remaining cost is the `(d, k)` loop itself (~7.2M steps
a case, the snakes almost never running), so v2 changes exactly one thing,
the hot loop:

- the "no path" marker is now a sentinel (`1 << 30`, larger than any real x),
  so the bound checks (`px+1 < N`, `qx-k < M`) subsume the UNDEF tests and
  two predictable branches per step disappear;
- `prev[ki]` is carried forward as the next step's `prev[ki-1]`, so each
  trace level is read once instead of twice (the load is guarded, `ki <
  plen`, so the JIT keeps the typed-array access in bounds).

Measured on the practice set + 5 freshly drawn generator sets (median CPU,
interleaved A/B in one process, 4 rounds of 9–21 runs): **v2 is 1.02×–1.28×
faster than v1 per set (mean ~1.17×), i.e. ~3.6×–3.8× vs the house baseline**
(v1: 3.33×). Two rejected variants, measured not guessed: a flat single-array
trace was 0.65×–0.81× of v1 (slower — the big allocation's zero-fill costs
more than the per-level allocations save), and an unguarded carry (out-of-
bounds `prev[ki+1]` read) was 0.87×–1.03× of v1. Correctness: 2,546 cases
checked byte-identical to makefun-diff 1.0.0 (practice set + 20 fresh
generator cases from 5 unseen seeds + 53 hand-written edge cases + 2,160
fuzz cases across 6 seeds, including CRLF, bare endings, unicode,
surrogates, empty texts, all-identical / all-different / repeated-run
texts, moved blocks and swaps) — 0 differences.

## Run

```sh
node main.ts
```

Reads the cases from `MAKEFUN_INPUT_DIR` (or `/input`) and writes
`/output/answers.json`. Node 22, standard library only, deterministic: the
same input always writes the same bytes. The driver is the house baseline's
`main.ts` unchanged (including `--no-incremental-marking`).
