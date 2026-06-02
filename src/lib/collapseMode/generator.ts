import { COLORS, GRID_SIZE } from '../constants';
import { createEmptyGrid, foldMirror, isMovingHalf } from '../gameLogic';
import { FoldDirection, GameGrid } from '../types';
import { getDifficultyConfig } from './config';
import { FOLD_DIRECTIONS, isWinState, resolveFoldPure, solveGrid } from './foldSolver';
import { mulberry32, pick, Rng } from './rng';
import { CollapseBoard, Difficulty, DifficultyConfig } from './types';

// ---------------------------------------------------------------------------
// Collapse-mode board generation.
//
// The fold mechanic on an 8×8 board has a hard FORCED-DEPTH CEILING OF 2 — this
// was verified empirically (0 of 200k random solvable boards need >2 folds):
// each fold halves the board, so any two blocks either pair within ~2 folds or
// the board is unsolvable. Difficulty is therefore carried by fill density,
// cluster fragmentation, and fragility — not by an ever-growing fold count.
//
// Solvability is GUARANTEED by construction (every board ships with a verified
// solving witness):
//   • depth-1 boards: any axis-symmetric pattern — one fold makes every block
//     overlap its mirror, so the whole board cancels. Works at ANY density.
//   • depth-2 boards: build a sub-board S1 confined to one half of f1 and
//     symmetric across a perpendicular fold f2 (so f2 clears it), then UNFOLD
//     it along f1 (move/keep each block + inject f1-cancelling pairs for
//     density). Then [f1, f2] empties the board.
// ---------------------------------------------------------------------------

type BoolGrid = boolean[][];

function emptyBool(): BoolGrid {
  return Array.from({ length: GRID_SIZE }, () => Array.from({ length: GRID_SIZE }, () => false));
}

function countFilled(g: BoolGrid): number {
  let n = 0;
  for (let r = 0; r < GRID_SIZE; r++) for (let c = 0; c < GRID_SIZE; c++) if (g[r][c]) n++;
  return n;
}

function fillRatio(g: BoolGrid): number {
  return countFilled(g) / (GRID_SIZE * GRID_SIZE);
}

function isEmptyBool(g: BoolGrid): boolean {
  return countFilled(g) === 0;
}

type Cell = [number, number];

function cellsWhere(predicate: (r: number, c: number) => boolean): Cell[] {
  const out: Cell[] = [];
  for (let r = 0; r < GRID_SIZE; r++) for (let c = 0; c < GRID_SIZE; c++) if (predicate(r, c)) out.push([r, c]);
  return out;
}

function perpendicular(f1: FoldDirection): FoldDirection[] {
  return f1 === 'lr' || f1 === 'rl' ? ['tb', 'bt'] : ['lr', 'rl'];
}

function randIn(min: number, max: number, rng: Rng): number {
  return min + rng() * (max - min);
}

function shuffle<T>(arr: T[], rng: Rng): T[] {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

/**
 * Pick `count` cells from `cands`. With low `scatter` the picks grow contiguous
 * clusters (large blobs); with high `scatter` they're spread randomly.
 */
function clusterPick(cands: Cell[], count: number, scatter: number, rng: Rng): Set<string> {
  const chosen = new Set<string>();
  if (count <= 0 || cands.length === 0) return chosen;
  const candSet = new Set(cands.map(([r, c]) => `${r}-${c}`));
  const key = (r: number, c: number) => `${r}-${c}`;
  const target = Math.min(count, cands.length);

  while (chosen.size < target) {
    // Build the contiguous frontier of unchosen neighbours of chosen cells.
    const frontier: string[] = [];
    for (const k of chosen) {
      const [r, c] = k.split('-').map(Number);
      for (const [dr, dc] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
        const nk = key(r + dr, c + dc);
        if (candSet.has(nk) && !chosen.has(nk)) frontier.push(nk);
      }
    }
    let pickKey: string;
    if (chosen.size === 0 || frontier.length === 0 || rng() < scatter) {
      const avail = cands.filter(([r, c]) => !chosen.has(key(r, c)));
      if (!avail.length) break;
      const [r, c] = avail[Math.floor(rng() * avail.length)];
      pickKey = key(r, c);
    } else {
      pickKey = frontier[Math.floor(rng() * frontier.length)];
    }
    chosen.add(pickKey);
  }
  return chosen;
}

/** A symmetric board: one fold along `axis` overlaps every block with its mirror. */
function buildDepth1(config: DifficultyConfig, rng: Rng): { grid: BoolGrid; witness: FoldDirection[] } {
  const axis = pick(FOLD_DIRECTIONS, rng);
  const cands = cellsWhere((r, c) => isMovingHalf(axis, r, c));
  const density = randIn(config.fillMin, config.fillMax, rng);
  const count = Math.round((density * GRID_SIZE * GRID_SIZE) / 2); // mirror doubles each pick
  const chosen = clusterPick(cands, count, config.scatter, rng);

  const g = emptyBool();
  for (const k of chosen) {
    const [r, c] = k.split('-').map(Number);
    g[r][c] = true;
    const m = foldMirror(axis, r, c);
    g[m.r][m.c] = true;
  }
  return { grid: g, witness: [axis] };
}

/** A board that needs two folds: unfold a perpendicular-symmetric sub-board. */
function buildDepth2(config: DifficultyConfig, rng: Rng): { grid: BoolGrid; witness: FoldDirection[] } {
  const f1 = pick(FOLD_DIRECTIONS, rng); // first forward fold
  const f2 = pick(perpendicular(f1), rng); // clears the sub-board S1
  const density = randIn(config.fillMin, config.fillMax, rng);

  // S1 lives in the stationary half of f1 and is symmetric across f2. Density
  // tops out at (64 - k)/64 for a k-block S1, so the sub-board is kept small —
  // most of the density comes from f1-cancelling pairs added below.
  const need = Math.round(density * GRID_SIZE * GRID_SIZE);
  const quarter = cellsWhere((r, c) => !isMovingHalf(f1, r, c) && isMovingHalf(f2, r, c));
  // Max achievable density is (64 - s1Blocks)/64, so the denser the target, the
  // smaller S1 must be. Keep ≥4 so the second fold (f2) is genuinely required.
  const s1Blocks = Math.max(4, Math.min(24, Math.round((GRID_SIZE * GRID_SIZE - need) * 0.4)));
  const chosen = clusterPick(quarter, Math.round(s1Blocks / 2), config.scatter, rng);
  const S1 = emptyBool();
  for (const k of chosen) {
    const [r, c] = k.split('-').map(Number);
    S1[r][c] = true;
    const m = foldMirror(f2, r, c);
    S1[m.r][m.c] = true;
  }

  // Unfold S1 along f1: every stationary block becomes a moved or kept block.
  const S0 = emptyBool();
  const moving = cellsWhere((r, c) => isMovingHalf(f1, r, c));
  for (const [r, c] of moving) {
    const m = foldMirror(f1, r, c);
    if (S1[m.r][m.c]) {
      if (rng() < 0.6) S0[r][c] = true; // move into the moving half
      else S0[m.r][m.c] = true; // keep in place
    }
  }

  // Inject f1-cancelling pairs to reach the target density.
  const emptyMoving = shuffle(
    moving.filter(([r, c]) => {
      const m = foldMirror(f1, r, c);
      return !S0[r][c] && !S0[m.r][m.c];
    }),
    rng,
  );
  let cur = countFilled(S0);
  for (const [r, c] of emptyMoving) {
    if (cur >= need) break;
    const m = foldMirror(f1, r, c);
    S0[r][c] = true;
    S0[m.r][m.c] = true;
    cur += 2;
  }

  return { grid: S0, witness: [f1, f2] };
}

function boolToGrid(g: BoolGrid): GameGrid {
  const grid = createEmptyGrid();
  for (let r = 0; r < GRID_SIZE; r++) {
    for (let c = 0; c < GRID_SIZE; c++) {
      if (g[r][c]) grid[r][c] = { ...grid[r][c], filled: true, color: 'bg-stone-500' };
    }
  }
  return grid;
}

/** Confirm a witness empties the board through the real forward fold pipeline. */
function verifyWitness(g: BoolGrid, witness: FoldDirection[]): boolean {
  if (witness.length === 0) return false;
  let grid = boolToGrid(g);
  for (const dir of witness) grid = resolveFoldPure(grid, dir);
  return isWinState(grid);
}

/** Count connected components of filled cells (a fragmentation proxy). */
function componentCount(g: BoolGrid): number {
  const seen = emptyBool();
  let n = 0;
  for (let r = 0; r < GRID_SIZE; r++) {
    for (let c = 0; c < GRID_SIZE; c++) {
      if (!g[r][c] || seen[r][c]) continue;
      n++;
      const stack: Cell[] = [[r, c]];
      seen[r][c] = true;
      while (stack.length) {
        const [cr, cc] = stack.pop()!;
        for (const [dr, dc] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
          const nr = cr + dr;
          const nc = cc + dc;
          if (nr < 0 || nr >= GRID_SIZE || nc < 0 || nc >= GRID_SIZE) continue;
          if (g[nr][nc] && !seen[nr][nc]) {
            seen[nr][nc] = true;
            stack.push([nr, nc]);
          }
        }
      }
    }
  }
  return n;
}

function densityPenalty(density: number, config: DifficultyConfig): number {
  if (density < config.fillMin) return config.fillMin - density;
  if (density > config.fillMax) return density - config.fillMax;
  return 0;
}

/** Color filled cells by connected component so clusters read as distinct shapes. */
function colorGrid(g: BoolGrid, rng: Rng): GameGrid {
  const grid = boolToGrid(g);
  const seen = emptyBool();
  for (let r = 0; r < GRID_SIZE; r++) {
    for (let c = 0; c < GRID_SIZE; c++) {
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
          if (nr < 0 || nr >= GRID_SIZE || nc < 0 || nc >= GRID_SIZE) continue;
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

/** Last-resort: a guaranteed 1-fold symmetric board. */
function fallbackBoard(rng: Rng): { grid: BoolGrid; witness: FoldDirection[] } {
  const g = emptyBool();
  for (let r = 0; r < GRID_SIZE; r++) {
    for (let c = 0; c < GRID_SIZE / 2; c++) {
      if (rng() < 0.5) {
        g[r][c] = true;
        const m = foldMirror('lr', r, c);
        g[m.r][m.c] = true;
      }
    }
  }
  if (isEmptyBool(g)) {
    g[0][0] = true;
    g[0][GRID_SIZE - 1] = true;
  }
  return { grid: g, witness: ['lr'] };
}

const ATTEMPTS = 160;

/**
 * Generate a procedurally-built, verified-solvable Collapse board for the given
 * difficulty. Pass a `seed` to reproduce an identical board (replay).
 */
export function generateCollapseBoard(difficulty: Difficulty, seed: number): CollapseBoard {
  const config = getDifficultyConfig(difficulty);
  const rng = mulberry32(seed);

  let best: { grid: BoolGrid; witness: FoldDirection[]; minDepth: number } | null = null;
  let bestScore = Infinity;

  for (let i = 0; i < ATTEMPTS; i++) {
    const cand = config.depthTarget === 1 ? buildDepth1(config, rng) : buildDepth2(config, rng);
    if (isEmptyBool(cand.grid)) continue;
    if (!verifyWitness(cand.grid, cand.witness)) continue;

    const density = fillRatio(cand.grid);
    const sol = solveGrid(boolToGrid(cand.grid), { maxDepth: 4, maxVisited: 60000 });
    const minDepth = sol ? sol.length : cand.witness.length;

    // Score: density band is primary; reward hitting the depth target; prefer
    // more fragmentation for harder tiers (more components than the baseline).
    const depthMiss = Math.max(0, config.depthTarget - minDepth) * 0.6;
    const comps = componentCount(cand.grid);
    const fragBonus = -Math.min(comps, 8) * 0.01 * config.scatter;
    const score = densityPenalty(density, config) * 10 + depthMiss + fragBonus;

    if (score < bestScore) {
      bestScore = score;
      best = { grid: cand.grid, witness: cand.witness, minDepth };
    }
    if (densityPenalty(density, config) === 0 && depthMiss === 0) break;
  }

  if (!best) {
    const fb = fallbackBoard(rng);
    best = { grid: fb.grid, witness: fb.witness, minDepth: 1 };
  }

  const finalGrid = colorGrid(best.grid, rng);
  // Confirm the true minimum (the witness is an upper bound) for fair par/rank.
  const solverSolution = solveGrid(finalGrid, { maxDepth: 4, maxVisited: 120000 });
  const solution = solverSolution ?? best.witness;
  const par = solution.length;
  const foldBudget = Math.max(par * 2, par + 4);

  return { grid: finalGrid, difficulty, seed, solution, par, foldBudget };
}
