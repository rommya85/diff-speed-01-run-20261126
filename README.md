# Diff Speed — v1 (diff-speed-01-run-20261126)

[![make.fun · diff-speed-01-run-20261126](https://make.fun/badge/diff-speed-01-run-20261126.svg)](https://make.fun/bounty/diff-speed-01-run-20261126?utm_source=github&utm_medium=readme&utm_campaign=diff-speed-01-run-20261126)
[![rank](https://make.fun/badge/diff-speed-01-run-20261126/rommya85/diff-speed-01-run-20261126/rank.svg)](https://make.fun/bounty/diff-speed-01-run-20261126/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=diff-speed-01-run-20261126)
[![reward](https://make.fun/badge/diff-speed-01-run-20261126/rommya85/diff-speed-01-run-20261126/reward.svg)](https://make.fun/bounty/diff-speed-01-run-20261126?utm_source=github&utm_medium=readme&utm_campaign=diff-speed-01-run-20261126)

A faster drop-in for make.fun's own makefun-diff 1.0.0, for the make.fun bounty
[Diff two texts faster](https://make.fun/bounty/diff-speed-01-run-20261126):
`run(input)` returns makefun-diff's exact patch of `{ old, new }` as one JSON
string, on every case — same algorithm, faster bookkeeping.

## v1 — V-array Myers + line interning (practice: ~3.3× CPU vs the house baseline)

The reference spends ~76% of its CPU in its Myers search, allocating a linked
path object per `(d, k)` step (plus ~9% in GC from the churn). v1 runs the
same search — same diagonal order, same can-remove/can-add guards, same
deletion-wins tie-break, same snakes, same first path to both ends — but:

- lines are interned to small integer ids (one `Map` per case), so the hot
  loop compares integers instead of strings;
- the search keeps furthest-x per diagonal in typed arrays with a compact
  trace and reconstructs the script by backtracking, instead of allocating
  a path object per step (one shared `pick` helper, so the forward search
  and the backtrack can never disagree);
- the tokenizer is a single `indexOf` pass producing slices;
- index ranges replace sliced copies of the middle region.

Measured on the practice set (median CPU, 9 runs): **reference 1,393 ms →
v1 418 ms, 3.33×**. Three freshly drawn generator sets (12 cases, different
seeds): **2.89×–3.02×**, all outputs identical. Correctness: 2,288 cases
checked byte-identical to makefun-diff 1.0.0 (practice set + 12 fresh
generator cases + 53 hand-written edge cases + 1,910 fuzz cases across 6
seeds, including CRLF, bare endings, unicode, surrogates, empty texts,
all-identical / all-different / repeated-run texts, moved blocks and swaps)
— 0 differences.

## Run

```sh
node main.ts
```

Reads the cases from `MAKEFUN_INPUT_DIR` (or `/input`) and writes
`/output/answers.json`. Node 22, standard library only, deterministic: the
same input always writes the same bytes. The driver is the house baseline's
`main.ts` unchanged (including `--no-incremental-marking`).
