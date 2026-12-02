[![Nonogram Solver](https://make.fun/badge/nonogram-solver-01-run-20261202.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202)
[![Rank](https://make.fun/badge/nonogram-solver-01-run-20261202/Oedien11/nonogram-solver/rank.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202)
[![Reward](https://make.fun/badge/nonogram-solver-01-run-20261202/Oedien11/nonogram-solver/reward.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202)

# Nonogram Solver

A fast nonogram (paint-by-numbers) solver for [make.fun's "Build the best nonogram solver, 2 December 2026" bounty](https://make.fun/bounty/nonogram-solver-01-run-20261202) ($150 in USDC).

`main.ts` (Node 22, standard library only) answers all 10 instances of a set in one run: it reads `/input/<id>/puzzle.txt` and writes `/output/<id>/solution.txt` (`#` filled, `.` empty, one line per row).

## How it works

- **Exact line solving** by forward/backward placement DP: for each row and column it counts every placement of the blocks consistent with the cells known so far, and settles the cells all placements agree on.
- **Propagation** to a fixed point over rows and columns, with dirty-line tracking and fully-known lines skipped.
- **Probing**: each unknown cell is tried both ways; a value that contradicts is ruled out, and cells both trials agree on are set. Repeats until a full pass moves nothing.
- **Deterministic depth-first search**: branches on the most balanced unknown cell of the line with the fewest feasible placements (filled tried first, since the planted density is ~0.5–0.66).
- **Work budget, counted in line solves — never the clock**, so two runs agree byte for byte. The budget also caps the whole set well inside the 60 s wall: a puzzle that exhausts its share is answered with its partial grid and the run moves on, instead of risking a timeout that would void every score.

## Practice score

**600,000 / 1,000,000** on the kit's practice set (6 of 10 instances solved: i001–i006; the four 60–70 puzzles exceed the work budget and are left partial). Total practice runtime ~16 s.

## Run it locally

```sh
mkdir -p out && MAKEFUN_INPUT_DIR=practice/input MAKEFUN_OUTPUT_DIR=out node main.ts
```

`MAKEFUN_INPUT_DIR` / `MAKEFUN_OUTPUT_DIR` default to `/input` and `/output`, as the grader provides them.
