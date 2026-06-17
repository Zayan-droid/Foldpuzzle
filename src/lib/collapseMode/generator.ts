import { COLORS } from '../constants';
import { calculateFold, createEmptyGrid, foldMirror, isMovingHalf } from '../gameLogic';
import { FoldDirection, GameGrid } from '../types';
import { getDifficultyConfig } from './config';
import { FOLD_DIRECTIONS, isWinState, resolveFoldPure, solveGrid } from './foldSolver';
import { mulberry32, pick, Rng } from './rng';
import { CollapseBoard, Difficulty, DifficultyConfig } from './types';

// ---------------------------------------------------------------------------
// Collapse-mode board generation — two regimes (see ./types.ts).
//
// OBSTACLE-FREE tiers (Easy/Normal). The center-fold mechanic is deterministic
// and the quad-parity invariant holds: center folds partition an n×n board into
// (n²/4) independent 4-cell "quads"
//   { (r,c), (r,n-1-c), (n-1-r,c), (n-1-r,n-1-c) }
// and [lr,tb] collapses each quad into one corner whose final state equals the
// quad's filled-count parity. A board is solvable iff EVERY quad is even, the
// forced solution is ≤2 folds, and [lr,tb] is a universal key. Here difficulty is
// purely PERCEPTUAL — more cells/interactions to simulate, not deeper search.
// Solvability is guaranteed by construction (quad-parity repair) + witness-verified.
//
// OBSTACLE tiers (Hard+). We place immovable obstacle cells (rendered as holes).
// In a fold, a block whose destination is an obstacle CANNOT land and stays put
// (see calculateFold). This deliberately BREAKS quad parity: [lr,tb] no longer
// clears every board, par rises above 2, fold order/direction matter, and a wrong
// sequence can strand a block unsolvable. Solvability/par are therefore NOT
// provable by construction — each candidate is verified with the real solver
// (which is hole-aware), and we prefer boards whose obstacles actually force the
// solution past 2 folds.
//
// Across tiers difficulty scales three ways: the board grows (8×8 → 32×32), the
// perceptual targets ramp, and obstacle count climbs.
// ---------------------------------------------------------------------------

type BoolGrid = boolean[][];
type Cell = [number, number];

function emptyBool(n: number): BoolGrid {
  return Array.from({ length: n }, () => Array.from({ length: n }, () => false));
}

function gridSizeOf(g: BoolGrid): number {
  return g.length;
}

function countFilled(g: BoolGrid): number {
  let n = 0;
  for (let r = 0; r < g.length; r++) for (let c = 0; c < g[r].length; c++) if (g[r][c]) n++;
  return n;
}

function fillRatio(g: BoolGrid): number {
  const n = g.length;
  return countFilled(g) / (n * n);
}

function isEmptyBool(g: BoolGrid): boolean {
  return countFilled(g) === 0;
}

function countFilledGrid(g: GameGrid): number {
  let n = 0;
  for (let r = 0; r < g.length; r++) for (let c = 0; c < g[r].length; c++) if (g[r][c].filled) n++;
  return n;
}

function cellsWhere(n: number, predicate: (r: number, c: number) => boolean): Cell[] {
  const out: Cell[] = [];
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (predicate(r, c)) out.push([r, c]);
  return out;
}

function randIn(min: number, max: number, rng: Rng): number {
  return min + rng() * (max - min);
}

function clamp01(x: number): number {
  return x < 0 ? 0 : x > 1 ? 1 : x;
}

function sq(x: number): number {
  return x * x;
}

function shuffle<T>(arr: T[], rng: Rng): T[] {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/**
 * Pick `count` cells from `cands`. With low `scatter` the picks grow contiguous
 * clusters (large blobs); with high `scatter` they're spread randomly — this is
 * the cognitive-load / fragmentation knob. Bounds are handled by `candSet`
 * membership, so this is naturally board-size agnostic.
 */
function clusterPick(cands: Cell[], count: number, scatter: number, rng: Rng): Set<string> {
  const chosen = new Set<string>();
  if (count <= 0 || cands.length === 0) return chosen;
  const key = (r: number, c: number) => `${r}-${c}`;
  const target = Math.min(count, cands.length);

  // Pool of not-yet-chosen candidates as an array + index map, so a scatter pick
  // is O(1) (swap-remove) instead of an O(n) filter — matters at 32×32.
  const pool = cands.map(([r, c]) => key(r, c));
  const poolIdx = new Map<string, number>();
  pool.forEach((k, i) => poolIdx.set(k, i));
  const inPool = (k: string) => poolIdx.has(k);
  const take = (k: string) => {
    const i = poolIdx.get(k);
    if (i === undefined) return;
    const last = pool.length - 1;
    const lastKey = pool[last];
    pool[i] = lastKey;
    poolIdx.set(lastKey, i);
    pool.pop();
    poolIdx.delete(k);
    chosen.add(k);
  };

  while (chosen.size < target && pool.length > 0) {
    // Decide scatter vs contiguous first, so we only pay for the frontier scan
    // when we actually want a contiguous pick (skipped entirely at scatter 1.0).
    const wantContiguous = chosen.size > 0 && rng() >= scatter;
    let picked: string | undefined;
    if (wantContiguous) {
      const frontier: string[] = [];
      for (const k of chosen) {
        const [r, c] = k.split('-').map(Number);
        for (const [dr, dc] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
          const nk = key(r + dr, c + dc);
          if (inPool(nk)) frontier.push(nk);
        }
      }
      if (frontier.length) picked = frontier[Math.floor(rng() * frontier.length)];
    }
    if (picked === undefined) picked = pool[Math.floor(rng() * pool.length)];
    take(picked);
  }
  return chosen;
}

// ---------------------------------------------------------------------------
// Solvability: the quad-parity repair (works at any even board size).
// ---------------------------------------------------------------------------

/** The four cells of the quad that (r,c) (r,c in 0..n/2-1) belongs to. */
function quadCells(r: number, c: number, n: number): Cell[] {
  return [
    [r, c],
    [r, n - 1 - c],
    [n - 1 - r, c],
    [n - 1 - r, n - 1 - c],
  ];
}

/**
 * Make every quad hold an even number of blocks — which, by the quad-parity
 * invariant, makes the board solvable. For each odd quad we toggle exactly one
 * of its four cells. `preferAdd` decides whether we fill an empty cell (to push
 * density up) or clear a filled one (to push it down); we fall back to the other
 * when the preferred kind isn't available (an odd quad always has ≥1 of each).
 */
function repairQuadParity(g: BoolGrid, rng: Rng, preferAdd: boolean): void {
  const n = gridSizeOf(g);
  const half = n / 2;
  for (let r = 0; r < half; r++) {
    for (let c = 0; c < half; c++) {
      const cells = quadCells(r, c, n);
      const filled = cells.filter(([rr, cc]) => g[rr][cc]);
      if (filled.length % 2 === 0) continue;
      const empties = cells.filter(([rr, cc]) => !g[rr][cc]);
      const addable = preferAdd ? empties : filled;
      const pool = addable.length ? addable : preferAdd ? filled : empties;
      const [tr, tc] = pool[Math.floor(rng() * pool.length)];
      g[tr][tc] = !g[tr][tc];
    }
  }
}

/**
 * Place `count` immovable obstacles on currently-empty cells. Obstacles are what
 * break the quad-parity invariant: a block whose fold-destination is an obstacle
 * stays put, so folds no longer collapse cleanly.
 *
 * We bias placement toward "blocking" empties — cells a filled block would fold
 * ONTO (their lr- or tb-mirror is filled) — because only those actually obstruct
 * a fold and force rerouting; purely interior empties change nothing. Remaining
 * slots fall back to any empty cell. Obstacles are picked from EMPTY cells only,
 * so they never overlap a block.
 */
function placeObstacles(filled: BoolGrid, count: number, rng: Rng): BoolGrid {
  const n = gridSizeOf(filled);
  const obstacles = emptyBool(n);
  if (count <= 0) return obstacles;
  const isEmpty = (r: number, c: number) => !filled[r][c];
  const blocks = (r: number, c: number) => filled[r][n - 1 - c] || filled[n - 1 - r][c];
  const blocking = cellsWhere(n, (r, c) => isEmpty(r, c) && blocks(r, c));
  const filler = cellsWhere(n, (r, c) => isEmpty(r, c) && !blocks(r, c));
  const pool = [...shuffle(blocking, rng), ...shuffle(filler, rng)];
  const take = Math.min(count, pool.length);
  for (let i = 0; i < take; i++) {
    const [r, c] = pool[i];
    obstacles[r][c] = true;
  }
  return obstacles;
}

// ---------------------------------------------------------------------------
// Board construction strategies.
// ---------------------------------------------------------------------------

/**
 * A symmetric board: one fold along `axis` overlaps every block with its mirror,
 * so the whole board cancels in a single, easy-to-foresee fold. Used for Easy
 * and as a last-resort fallback.
 */
function buildSymmetric(config: DifficultyConfig, rng: Rng): { grid: BoolGrid; witness: FoldDirection[] } {
  const n = config.gridSize;
  const axis = pick(FOLD_DIRECTIONS, rng);
  const cands = cellsWhere(n, (r, c) => isMovingHalf(axis, r, c, n));
  const density = randIn(config.fillMin, config.fillMax, rng);
  const count = Math.max(1, Math.round((density * n * n) / 2));
  const chosen = clusterPick(cands, count, config.scatter, rng);

  const g = emptyBool(n);
  for (const k of chosen) {
    const [r, c] = k.split('-').map(Number);
    g[r][c] = true;
    const m = foldMirror(axis, r, c, n);
    g[m.r][m.c] = true;
  }
  if (isEmptyBool(g)) {
    // Guarantee a non-empty, still-symmetric board.
    g[0][0] = true;
    const m = foldMirror(axis, 0, 0, n);
    g[m.r][m.c] = true;
  }
  return { grid: g, witness: [axis] };
}

/**
 * A perceptually hard board: clustered random fill (competing local groupings,
 * no clean global symmetry), an optional partial-symmetry seed to MISLEAD the
 * eye, then quad-parity repair to make it solvable. The hidden parity structure
 * is invisible — it does not read as a symmetry tell — which is exactly why the
 * correct fold is not visually obvious.
 */
function buildChaotic(config: DifficultyConfig, rng: Rng): { grid: BoolGrid; witness: FoldDirection[] } {
  const n = config.gridSize;
  const density = randIn(config.fillMin, config.fillMax, rng);
  const target = Math.round(density * n * n);

  // Partial mirroring across one axis injects a *misleading* near-symmetry: the
  // board looks foldable along that axis but won't actually clean up that way.
  // High targetSymmetry (Easy/Normal) → strong cue; low (Insane) → faint cue.
  const symBias = clamp01(config.targetSymmetry);
  const symAxis = pick(FOLD_DIRECTIONS, rng);
  const initial = Math.max(1, Math.round(target / (1 + symBias)));

  const g = emptyBool(n);
  const chosen = clusterPick(cellsWhere(n, () => true), initial, config.scatter, rng);
  for (const k of chosen) {
    const [r, c] = k.split('-').map(Number);
    g[r][c] = true;
  }

  // Mirror a fraction of the placed cells (snapshot first so we don't mirror
  // cells we just added this pass).
  const placed = cellsWhere(n, (r, c) => g[r][c]);
  for (const [r, c] of placed) {
    if (rng() < symBias) {
      const m = foldMirror(symAxis, r, c, n);
      g[m.r][m.c] = true;
    }
  }

  repairQuadParity(g, rng, fillRatio(g) < density);
  // [lr, tb] is the universal key for any quad-parity-even board, at any size.
  return { grid: g, witness: ['lr', 'tb'] };
}

// ---------------------------------------------------------------------------
// Perceptual metrics — proxies for "how hard is this board to read?".
// ---------------------------------------------------------------------------

function boolToGrid(g: BoolGrid, obstacles?: BoolGrid): GameGrid {
  const n = gridSizeOf(g);
  const grid = createEmptyGrid(n);
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      if (obstacles?.[r][c]) grid[r][c] = { ...grid[r][c], isHole: true };
      else if (g[r][c]) grid[r][c] = { ...grid[r][c], filled: true, color: 'bg-stone-500' };
    }
  }
  return grid;
}

/** Count connected components of filled cells — the cognitive-load proxy. */
function componentCount(g: BoolGrid): number {
  const n = gridSizeOf(g);
  const seen = emptyBool(n);
  let count = 0;
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      if (!g[r][c] || seen[r][c]) continue;
      count++;
      const stack: Cell[] = [[r, c]];
      seen[r][c] = true;
      while (stack.length) {
        const [cr, cc] = stack.pop()!;
        for (const [dr, dc] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
          const nr = cr + dr;
          const nc = cc + dc;
          if (nr < 0 || nr >= n || nc < 0 || nc >= n) continue;
          if (g[nr][nc] && !seen[nr][nc]) {
            seen[nr][nc] = true;
            stack.push([nr, nc]);
          }
        }
      }
    }
  }
  return count;
}

/**
 * Best mirror-match across the two fold axes (vertical centre: c↔n-1-c,
 * horizontal centre: r↔n-1-r), as a fraction of all cells whose state equals
 * their mirror. 1 = perfectly symmetric (an obvious one-fold tell); lower =
 * visually misleading. Center folds only reflect across these two axes, so these
 * are the only symmetries the player can exploit.
 */
function maxAxisSymmetry(g: BoolGrid): number {
  const n = gridSizeOf(g);
  let vMatch = 0;
  let hMatch = 0;
  const total = n * n;
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      if (g[r][c] === g[r][n - 1 - c]) vMatch++;
      if (g[r][c] === g[n - 1 - r][c]) hMatch++;
    }
  }
  return Math.max(vMatch, hMatch) / total;
}

interface FoldMetrics {
  /** 0–1: how equally plausible the four folds look (1 = none obviously best). */
  ambiguity: number;
  /** 0–1: average overlap-merging per fold (interaction chaos). */
  interaction: number;
  /** How many of the four folds actually change the board. */
  activeCount: number;
}

/**
 * Simulate each of the four folds once and measure how hard the choice is:
 *  - ambiguity: spread of "blocks left behind" across the four folds. If every
 *    fold leaves a similar amount, none is obviously best → high ambiguity.
 *    Folds that change nothing count as leaving everything (an obvious non-move).
 *  - interaction: average overlap count (blocks colliding and cancelling), which
 *    is precisely what makes a fold's result hard to picture. Normalised by the
 *    board's half-fill so it stays comparable across board sizes.
 */
function foldMetrics(g: BoolGrid, obstacles?: BoolGrid): FoldMetrics {
  const filled = countFilled(g);
  const remainders: number[] = [];
  let overlapSum = 0;
  let active = 0;

  for (const dir of FOLD_DIRECTIONS) {
    const base = boolToGrid(g, obstacles);
    const overlaps = calculateFold(base, dir).overlaps;
    const remaining = countFilledGrid(resolveFoldPure(base, dir));
    remainders.push(remaining);
    overlapSum += overlaps;
    if (remaining !== filled || overlaps > 0) active++;
  }

  const spread = (Math.max(...remainders) - Math.min(...remainders)) / Math.max(filled, 1);
  const ambiguity = clamp01(1 - spread);
  const avgOverlap = overlapSum / FOLD_DIRECTIONS.length;
  const interaction = clamp01(avgOverlap / Math.max(filled / 2, 1));
  return { ambiguity, interaction, activeCount: active };
}

function densityPenalty(density: number, config: DifficultyConfig): number {
  if (density < config.fillMin) return config.fillMin - density;
  if (density > config.fillMax) return density - config.fillMax;
  return 0;
}

/** Lower is better: weighted distance from the tier's perceptual targets. */
function perceptualScore(g: BoolGrid, config: DifficultyConfig, obstacles?: BoolGrid): number {
  const density = fillRatio(g);
  // Normalise the component count against the tier's own target so cognitive
  // load reads the same across board sizes (a fixed /8 would peg big boards).
  const compTarget = Math.max(config.targetComponents, 1);
  const load = clamp01(componentCount(g) / (compTarget * 2));
  const sym = maxAxisSymmetry(g);
  const { ambiguity, interaction, activeCount } = foldMetrics(g, obstacles);

  let s = densityPenalty(density, config) * 12;
  s += sq(load - 0.5) * 1.5; // 0.5 == "at target" after the /(target*2) scaling
  s += sq(sym - config.targetSymmetry) * 2.5;
  s += sq(ambiguity - config.targetAmbiguity) * 3;
  s += sq(interaction - config.targetInteraction) * 2.5;

  // Beyond Easy, a near-perfect symmetry is a dead giveaway (one obvious fold
  // clears everything) — penalise it hard so harder tiers stay non-obvious.
  if (config.id !== 'easy' && sym > 0.97) s += 2;
  // Beyond Normal we want "all folds look plausible" — punish boards where only
  // one or two folds even do anything (the move becomes obvious by elimination).
  if (config.id !== 'easy' && config.id !== 'normal' && activeCount < 3) s += 0.8;
  return s;
}

// ---------------------------------------------------------------------------
// Rendering + assembly.
// ---------------------------------------------------------------------------

/** Color filled cells by connected component so clusters read as distinct shapes. */
function colorGrid(g: BoolGrid, rng: Rng, obstacles?: BoolGrid): GameGrid {
  const n = gridSizeOf(g);
  const grid = boolToGrid(g, obstacles);
  const seen = emptyBool(n);
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      if (!g[r][c] || seen[r][c]) continue;
      const color = pick(COLORS, rng);
      const stack: Cell[] = [[r, c]];
      seen[r][c] = true;
      while (stack.length) {
        const [cr, cc] = stack.pop()!;
        grid[cr][cc] = { ...grid[cr][cc], color };
        for (const [dr, dc] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
          const nr = cr + dr;
          const nc = cc + dc;
          if (nr < 0 || nr >= n || nc < 0 || nc >= n) continue;
          if (g[nr][nc] && !seen[nr][nc]) {
            seen[nr][nc] = true;
            stack.push([nr, nc]);
          }
        }
      }
    }
  }
  return grid;
}

/** Confirm a witness empties the board through the real forward fold pipeline. */
function emptiesWith(g: BoolGrid, witness: FoldDirection[], obstacles?: BoolGrid): boolean {
  if (witness.length === 0) return false;
  let grid = boolToGrid(g, obstacles);
  for (const dir of witness) grid = resolveFoldPure(grid, dir);
  return isWinState(grid);
}

const GOOD_ENOUGH = 0.35;

/**
 * Solver budget for generation. Obstacle solutions stay short (center folds
 * confine each cell to its 4 quad positions), so a modest depth/visited bound is
 * plenty and keeps generation snappy even at 32×32.
 */
const GEN_SOLVE = { maxDepth: 12, maxVisited: 60000 };

/** Fewer attempts on bigger boards keeps generation snappy (each fold is O(n²)). */
function attemptsFor(n: number): number {
  if (n <= 8) return 200;
  if (n <= 16) return 120;
  if (n <= 24) return 80;
  return 60;
}

/**
 * Generate a procedurally-built, verified-solvable Collapse board for the given
 * difficulty. Pass a `seed` to reproduce an identical board (replay).
 *
 * Board size grows with difficulty (Easy 8×8 → Insane 32×32). Easy boards are
 * built symmetric (predictable); everything harder is built chaotic +
 * quad-parity-repaired. Hard+ then scatter immovable OBSTACLES that block folds,
 * which is what lifts par above 2 and makes order/direction matter. The
 * best-scoring solvable candidate is kept; solvability and par are read from the
 * (hole-aware) solver, never assumed.
 */
export function generateCollapseBoard(difficulty: Difficulty, seed: number): CollapseBoard {
  const config = getDifficultyConfig(difficulty);
  const rng = mulberry32(seed);
  const n = config.gridSize;
  const attempts = attemptsFor(n);
  const useObstacles = config.obstacles > 0;

  let best: { grid: BoolGrid; obstacles: BoolGrid; solution: FoldDirection[] } | null = null;
  let bestScore = Infinity;

  for (let i = 0; i < attempts; i++) {
    const cand = config.id === 'easy' ? buildSymmetric(config, rng) : buildChaotic(config, rng);
    if (isEmptyBool(cand.grid)) continue;

    const obstacles = useObstacles ? placeObstacles(cand.grid, config.obstacles, rng) : emptyBool(n);

    let solution: FoldDirection[];
    if (useObstacles) {
      // Obstacles invalidate the quad-parity witness, and can even strand the
      // board — verify with the real solver, which also yields the true par.
      const solved = solveGrid(boolToGrid(cand.grid, obstacles), GEN_SOLVE);
      if (!solved) continue; // unsolvable as placed — discard
      solution = solved;
    } else {
      // Quad-parity guarantees solvability — just confirm the witness empties it.
      if (!emptiesWith(cand.grid, cand.witness)) continue;
      solution = cand.witness;
    }

    let score = perceptualScore(cand.grid, config, useObstacles ? obstacles : undefined);
    if (useObstacles) {
      // Reward boards whose obstacles actually bite: a board still clearable in
      // ≤2 folds means the obstacles changed nothing (no real decision added).
      if (solution.length <= 2) score += 3;
      else score -= Math.min(solution.length - 2, 3) * 0.4;
    }

    if (score < bestScore) {
      bestScore = score;
      best = { grid: cand.grid, obstacles, solution };
    }

    const densityOk = densityPenalty(fillRatio(cand.grid), config) === 0;
    const obstaclesBite = !useObstacles || solution.length > 2;
    if (densityOk && obstaclesBite && score < GOOD_ENOUGH) break;
  }

  if (!best) {
    const fb = buildSymmetric(config, rng);
    best = { grid: fb.grid, obstacles: emptyBool(n), solution: fb.witness };
  }

  const finalGrid = colorGrid(best.grid, rng, best.obstacles);
  // Read the true minimum off the (hole-aware) solver for fair ranking (par).
  const solverSolution = solveGrid(finalGrid, GEN_SOLVE);
  const solution = solverSolution ?? best.solution;
  const par = solution.length;

  // No foldBudget: par grades the clear (rank); a run ends only on a win (empty
  // board) or — on obstacle tiers — when a fold strands the board unsolvable.
  return { grid: finalGrid, difficulty, seed, solution, par, gridSize: n };
}
