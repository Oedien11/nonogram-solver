// Nonogram solver — original work, written for make.fun nonogram-solver-01-run-20261202.
// One run answers all 10 instances of a set: reads /input/<id>/puzzle.txt, writes
// /output/<id>/solution.txt ('#' filled, '.' empty, one line per row).
//
// Method: exact line solving by forward/backward placement DP, propagation to a
// fixed point over rows and columns, probing (each unknown cell tried both ways;
// a value that contradicts is ruled out, cells both trials agree on are set),
// then deterministic depth-first search. Branching picks the line with the
// fewest feasible placements and, inside it, the unknown cell whose
// filled/empty split is most balanced.
//
// All work is budgeted by line solves counted, never by the clock, so two runs
// agree byte for byte. The budget also caps the whole set well inside the 60 s
// wall: a puzzle that exhausts its share is answered with its partial grid and
// the run moves on, instead of risking a timeout that would void every score.
// Node 22, standard library only; run as: node main.ts
// Local: mkdir -p out && MAKEFUN_INPUT_DIR=practice/input MAKEFUN_OUTPUT_DIR=out node main.ts

import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const UNKNOWN = 0;
const FILLED = 1;
const EMPTY = 2;
const COUNT_CAP = 1000000;

type Puzzle = { width: number; height: number; rows: number[][]; cols: number[][] };

// Work budget, counted in line solves (analyseLine calls). Deterministic:
// the same puzzle always spends the same count, whatever the machine.
// NONO_NODES overrides the per-puzzle cap for local testing only.
const PER_PUZZLE_WORK = Number(process.env.NONO_NODES ?? 200000);
const GLOBAL_WORK = 500000;
const PROBE_DEPTH = 1000;
const work = { used: 0, cap: PER_PUZZLE_WORK, exhausted: false };

function parsePuzzle(text: string): Puzzle {
  const lines = text.split('\n').map((s) => s.trim()).filter((s) => s.length > 0);
  const [width, height] = lines[0]!.split(/\s+/).map(Number);
  const clue = (s: string): number[] => (s === '0' ? [] : s.split(/\s+/).map(Number));
  const rows = lines.slice(1, 1 + height!).map(clue);
  const cols = lines.slice(1 + height!, 1 + height! + width!).map(clue);
  return { width: width!, height: height!, rows, cols };
}

// Scratch buffers for analyseLine, reused across calls (single-threaded, and the
// caller copies anything it keeps). Sized for the largest lines this contest
// draws (70 cells, at most ~35 blocks).
const SCR = {
  fwd: new Float64Array(36 * 71),
  bwd: new Float64Array(36 * 72),
  emptyBefore: new Int32Array(71),
  filledBefore: new Int32Array(71),
  forced: new Int8Array(70),
  fillWays: new Float64Array(70),
  emptyWays: new Float64Array(70),
};

/** Placement analysis of one line against its clue, given the cells known so far.
 *  Returns null on contradiction, else { forced, fillWays, emptyWays, placements }.
 *  The arrays are views into shared scratch: use them before the next call, or copy.
 *  One call costs one unit of work. */
function analyseLine(line: Int8Array, clue: number[]): {
  forced: Int8Array;
  fillWays: Float64Array;
  emptyWays: Float64Array;
  placements: number;
} | null {
  if (work.exhausted) return null;
  if (++work.used > work.cap) {
    work.exhausted = true;
    return null;
  }
  const L = line.length;
  const k = clue.length;
  const { fwd, bwd, emptyBefore, filledBefore, forced, fillWays, emptyWays } = SCR;
  // The scratch tables are reused across calls: zero the regions this call
  // reads, including the i=0 column of fwd and the i=L column of bwd, which
  // the recurrences below never write.
  const W = L + 1;
  const W2 = L + 2;
  fwd.fill(0, 0, (k + 1) * W);
  bwd.fill(0, 0, (k + 1) * W2);
  emptyBefore[0] = 0;
  filledBefore[0] = 0;
  for (let i = 0; i < L; i++) {
    emptyBefore[i + 1] = emptyBefore[i]! + (line[i] === EMPTY ? 1 : 0);
    filledBefore[i + 1] = filledBefore[i]! + (line[i] === FILLED ? 1 : 0);
  }
  const noEmpty = (a: number, b: number): boolean => emptyBefore[b]! - emptyBefore[a]! === 0;
  const noFilled = (a: number, b: number): boolean => filledBefore[b]! - filledBefore[a]! === 0;

  // fwd[j][i]: ways to place blocks 0..j-1 inside [0, i). bwd[j][i]: ways for blocks j..k-1 inside [i, L).
  for (let i = 0; i <= L; i++) fwd[i] = noFilled(0, i) ? 1 : 0;
  for (let j = 1; j <= k; j++) {
    const len = clue[j - 1]!;
    for (let i = 1; i <= L; i++) {
      let ways = 0;
      // cell i-1 empty: blocks 0..j-1 fit in [0, i-1)
      if (line[i - 1] !== FILLED) ways += fwd[j * W + i - 1]!;
      // block j-1 ends at i: occupies [i-len, i), with a separator before it unless j == 1
      const s = i - len;
      if (s >= 0 && noEmpty(s, i)) {
        if (j === 1) ways += fwd[s]!;
        else if (s >= 1 && line[s - 1] !== FILLED) ways += fwd[(j - 1) * W + s - 1]!;
      }
      fwd[j * W + i] = Math.min(COUNT_CAP, ways);
    }
  }
  const total = fwd[k * W + L]!;
  if (total === 0) return null;

  for (let i = 0; i <= L; i++) bwd[k * W2 + i] = noFilled(i, L) ? 1 : 0;
  for (let j = k - 1; j >= 0; j--) {
    const len = clue[j]!;
    for (let i = L - 1; i >= 0; i--) {
      let ways = 0;
      // cell i empty: blocks j..k-1 fit in [i+1, L)
      if (line[i] !== FILLED) ways += bwd[j * W2 + i + 1]!;
      // block j starts at i: occupies [i, i+len), separator after it unless j == k-1
      const e = i + len;
      if (e <= L && noEmpty(i, e)) {
        if (j === k - 1) ways += bwd[k * W2 + e]!;
        else if (e < L && line[e] !== FILLED) ways += bwd[(j + 1) * W2 + e + 1]!;
      }
      bwd[j * W2 + i] = Math.min(COUNT_CAP, ways);
    }
  }

  for (let c = 0; c < L; c++) {
    fillWays[c] = 0;
    emptyWays[c] = 0;
    forced[c] = UNKNOWN;
  }
  // emptyWays[c]: placements where cell c is empty = sum over j of fwd[j][c] * bwd[j][c+1]
  for (let c = 0; c < L; c++) {
    if (line[c] === FILLED) continue;
    let w = 0;
    for (let j = 0; j <= k; j++) {
      w += fwd[j * W + c]! * bwd[j * W2 + c + 1]!;
      if (w >= COUNT_CAP) break;
    }
    emptyWays[c] = Math.min(COUNT_CAP, w);
  }
  // fillWays[c]: placements where block j covers c = left ways * right ways, summed over blocks/starts
  for (let j = 0; j < k; j++) {
    const len = clue[j]!;
    for (let s = 0; s + len <= L; s++) {
      if (!noEmpty(s, s + len)) continue;
      const left = j === 0 ? fwd[s]! : s >= 1 && line[s - 1] !== FILLED ? fwd[j * W + s - 1]! : 0;
      if (left === 0) continue;
      const e = s + len;
      const right =
        j === k - 1 ? bwd[k * W2 + e]! : e < L && line[e] !== FILLED ? bwd[(j + 1) * W2 + e + 1]! : 0;
      if (right === 0) continue;
      const ways = Math.min(COUNT_CAP, left * right);
      for (let c = s; c < e; c++) fillWays[c] = Math.min(COUNT_CAP, fillWays[c]! + ways);
    }
  }
  for (let c = 0; c < L; c++) {
    if (line[c] === FILLED) forced[c] = FILLED;
    else if (line[c] === EMPTY) forced[c] = EMPTY;
    else if (fillWays[c]! > 0 && emptyWays[c] === 0) forced[c] = FILLED;
    else if (emptyWays[c]! > 0 && fillWays[c] === 0) forced[c] = EMPTY;
    else forced[c] = UNKNOWN;
  }
  return { forced: forced.subarray(0, L), fillWays: fillWays.subarray(0, L), emptyWays: emptyWays.subarray(0, L), placements: total };
}

type PropResult = 'solved' | 'stuck' | 'contradiction';
type BestLine = { isRow: boolean; index: number; fillWays: Float64Array; emptyWays: Float64Array; placements: number };

/** Propagate one puzzle's grid to a fixed point, starting from the dirty lines
 *  given (all of them when null). Mutates grid; newly set cells are appended to
 *  `changed` when given. Lines with no unknown cells are skipped: they cannot
 *  move anything. Returns only the status: the branching line is picked by a
 *  separate scan (findBest) only when the search actually needs to branch, so
 *  trial propagations inside probing pay no scan cost. */
function propagate(
  p: Puzzle,
  grid: Int8Array,
  dirtyRows: Uint8Array | null = null,
  dirtyCols: Uint8Array | null = null,
  changed: number[] | null = null,
): { status: PropResult } {
  const { width: W, height: H } = p;
  const rowDirty = dirtyRows ?? new Uint8Array(H).fill(1);
  const colDirty = dirtyCols ?? new Uint8Array(W).fill(1);
  const line = new Int8Array(Math.max(W, H));

  for (;;) {
    let moved = false;
    for (let y = 0; y < H; y++) {
      if (!rowDirty[y] || work.exhausted) continue;
      rowDirty[y] = 0;
      let unknown = 0;
      for (let x = 0; x < W; x++) {
        line[x] = grid[y * W + x]!;
        if (line[x] === UNKNOWN) unknown++;
      }
      if (unknown === 0) continue;
      const a = analyseLine(line.subarray(0, W), p.rows[y]!);
      if (a === null) return { status: work.exhausted ? 'stuck' : 'contradiction' };
      for (let x = 0; x < W; x++) {
        if (a.forced[x] !== UNKNOWN && grid[y * W + x] === UNKNOWN) {
          grid[y * W + x] = a.forced[x]!;
          if (changed !== null) changed.push(y * W + x);
          colDirty[x] = 1;
          moved = true;
        }
      }
    }
    for (let x = 0; x < W; x++) {
      if (!colDirty[x] || work.exhausted) continue;
      colDirty[x] = 0;
      let unknown = 0;
      for (let y = 0; y < H; y++) {
        line[y] = grid[y * W + x]!;
        if (line[y] === UNKNOWN) unknown++;
      }
      if (unknown === 0) continue;
      const a = analyseLine(line.subarray(0, H), p.cols[x]!);
      if (a === null) return { status: work.exhausted ? 'stuck' : 'contradiction' };
      for (let y = 0; y < H; y++) {
        if (a.forced[y] !== UNKNOWN && grid[y * W + x] === UNKNOWN) {
          grid[y * W + x] = a.forced[y]!;
          if (changed !== null) changed.push(y * W + x);
          rowDirty[y] = 1;
          moved = true;
        }
      }
    }
    if (!moved || work.exhausted) break;
  }
  if (work.exhausted) return { status: 'stuck' };
  for (let i = 0; i < grid.length; i++) {
    if (grid[i] === UNKNOWN) return { status: 'stuck' };
  }
  return { status: 'solved' };
}

/** The most constrained line of a stuck grid (fewest placements > 1), scanned
 *  fresh so its placement counts are current. Called only when the search is
 *  about to branch. */
function findBest(p: Puzzle, grid: Int8Array): BestLine | null {
  const { width: W, height: H } = p;
  const line = new Int8Array(Math.max(W, H));
  let best: BestLine | null = null;
  for (let y = 0; y < H; y++) {
    let unknown = 0;
    for (let x = 0; x < W; x++) {
      line[x] = grid[y * W + x]!;
      if (line[x] === UNKNOWN) unknown++;
    }
    if (unknown === 0 || work.exhausted) continue;
    const a = analyseLine(line.subarray(0, W), p.rows[y]!);
    if (a === null) return null;
    if (a.placements > 1 && (best === null || a.placements < best.placements)) {
      best = { isRow: true, index: y, fillWays: a.fillWays.slice(), emptyWays: a.emptyWays.slice(), placements: a.placements };
    }
  }
  for (let x = 0; x < W; x++) {
    let unknown = 0;
    for (let y = 0; y < H; y++) {
      line[y] = grid[y * W + x]!;
      if (line[y] === UNKNOWN) unknown++;
    }
    if (unknown === 0 || work.exhausted) continue;
    const a = analyseLine(line.subarray(0, H), p.cols[x]!);
    if (a === null) return null;
    if (a.placements > 1 && (best === null || a.placements < best.placements)) {
      best = { isRow: false, index: x, fillWays: a.fillWays.slice(), emptyWays: a.emptyWays.slice(), placements: a.placements };
    }
  }
  return best;
}

/** One trial: the grid with `cell` set to `value`, propagated from just that
 *  cell's row and column. Returns the trial grid, its status and the cells it set. */
function trial(p: Puzzle, grid: Int8Array, cell: number, value: number): { grid: Int8Array; status: PropResult } {
  const g = grid.slice();
  g[cell] = value;
  const dr = new Uint8Array(p.height);
  const dc = new Uint8Array(p.width);
  dr[(cell / p.width) | 0] = 1;
  dc[cell % p.width] = 1;
  const r = propagate(p, g, dr, dc);
  return { grid: g, status: r.status };
}

/** Probing on `grid` (changed in place): line solving, then each unknown cell
 *  tried filled and empty. A value that contradicts is ruled out (the other is
 *  set); cells both trials agree on are set. Repeats until a full pass moves
 *  nothing. Returns the status only. */
function probe(p: Puzzle, grid: Int8Array): { status: PropResult } {
  const first = propagate(p, grid);
  if (first.status !== 'stuck' || work.exhausted) return first;
  for (let moved = true; moved && !work.exhausted; ) {
    moved = false;
    for (let cell = 0; cell < grid.length && !work.exhausted; cell++) {
      if (grid[cell] !== UNKNOWN) continue;
      const a = trial(p, grid, cell, FILLED);
      if (a.status === 'solved') {
        grid.set(a.grid);
        return { status: 'solved' };
      }
      const b = trial(p, grid, cell, EMPTY);
      if (b.status === 'solved' && a.status === 'contradiction') {
        grid.set(b.grid);
        return { status: 'solved' };
      }
      if (a.status === 'contradiction' && b.status === 'contradiction') {
        return { status: 'contradiction' };
      }
      if (a.status === 'contradiction') {
        // Adopting a trial grid needs no fresh propagation: the trial already
        // ran to its fixed point.
        grid.set(b.grid);
        moved = true;
      } else if (b.status === 'contradiction') {
        grid.set(a.grid);
        moved = true;
      } else {
        // Cells both trials agree on (and the base grid leaves unknown) are forced.
        let changed = false;
        for (let i = 0; i < grid.length; i++) {
          if (grid[i] === UNKNOWN && a.grid[i] !== UNKNOWN && a.grid[i] === b.grid[i]) {
            grid[i] = a.grid[i];
            changed = true;
          }
        }
        if (changed) {
          // New cells were set outside either trial, so propagate again.
          const r = propagate(p, grid);
          if (r.status !== 'stuck') return r;
          moved = true;
        }
      }
    }
  }
  if (work.exhausted) return { status: 'stuck' };
  return propagate(p, grid);
}

/** Depth-first search. Settles each node with probing at shallow depths and
 *  plain propagation deeper, then branches on the most balanced unknown cell
 *  of the most constrained line. Returns the solved grid or null. */
function search(p: Puzzle, grid: Int8Array, depth = 0): Int8Array | null {
  if (work.exhausted) return null;
  const { status } = depth <= PROBE_DEPTH ? probe(p, grid) : propagate(p, grid);
  if (status === 'contradiction' || work.exhausted) return null;
  if (status === 'solved') return grid;
  const best = findBest(p, grid);
  if (best === null || work.exhausted) return null;
  // Branch on the most balanced unknown cell of the most constrained line.
  const { width: W, height: H } = p;
  let cell = -1;
  let bestBalance = Infinity;
  const len = best.isRow ? W : H;
  for (let i = 0; i < len; i++) {
    const idx = best.isRow ? best.index * W + i : i * W + best.index;
    if (grid[idx] !== UNKNOWN) continue;
    const f = best.fillWays[i]!;
    const e = best.emptyWays[i]!;
    if (f === 0 || e === 0) continue; // already forced; propagation would have set it
    const balance = Math.abs(f - e) / (f + e);
    if (balance < bestBalance) {
      bestBalance = balance;
      cell = idx;
    }
  }
  if (cell === -1) {
    // Fall back to the first unknown cell.
    for (let i = 0; i < grid.length; i++) {
      if (grid[i] === UNKNOWN) {
        cell = i;
        break;
      }
    }
    if (cell === -1) return null;
  }
  // Filled first: planted density is ~0.5-0.66, so filled is the likelier value.
  for (const value of [FILLED, EMPTY]) {
    const next = grid.slice();
    next[cell] = value;
    const found = search(p, next, depth + 1);
    if (found !== null) return found;
    if (work.exhausted) return null;
  }
  return null;
}

function solvePuzzle(p: Puzzle): { grid: Int8Array; workUsed: number } {
  const grid = new Int8Array(p.width * p.height);
  const start = work.used;
  const found = search(p, grid);
  if (found !== null) return { grid: found, workUsed: work.used - start };
  // Unsolved within budget: answer the propagated partial grid (unknowns empty),
  // a valid format that earns nothing on this instance but keeps the entry passing.
  work.exhausted = false;
  propagate(p, grid);
  for (let i = 0; i < grid.length; i++) if (grid[i] === UNKNOWN) grid[i] = EMPTY;
  return { grid, workUsed: work.used - start };
}

function gridText(p: Puzzle, grid: Int8Array): string {
  const rows: string[] = [];
  for (let y = 0; y < p.height; y++) {
    let s = '';
    for (let x = 0; x < p.width; x++) s += grid[y * p.width + x] === FILLED ? '#' : '.';
    rows.push(s);
  }
  return rows.join('\n') + '\n';
}

const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
const DEBUG = process.env.NONO_DEBUG === '1';
let globalWork = 0;
for (const id of readdirSync(I).sort()) {
  const t0 = Date.now();
  const puzzle = parsePuzzle(readFileSync(join(I, id, 'puzzle.txt'), 'utf8'));
  work.used = 0;
  // Big puzzles (60-70 a side) need far more work than the wall allows, so
  // they share the budget evenly instead of the first ones eating it all:
  // each gets up to 100k work, and the small ones keep the generous cap.
  const cap = puzzle.width * puzzle.height >= 1500 ? 100000 : PER_PUZZLE_WORK;
  work.cap = Math.min(cap, GLOBAL_WORK - globalWork);
  work.exhausted = false;
  const { grid, workUsed } = solvePuzzle(puzzle);
  globalWork += workUsed;
  if (DEBUG) console.error(`${id}: ${puzzle.width}x${puzzle.height} work=${workUsed} global=${globalWork} ms=${Date.now() - t0}`);
  mkdirSync(join(O, id), { recursive: true });
  writeFileSync(join(O, id, 'solution.txt'), gridText(puzzle, grid));
}
