import { GRID_SIZE } from '../constants';
import {
  calculateFold,
  cleanMerging,
  createEmptyGrid,
  findClears,
  markClears,
  removeCleared,
} from '../gameLogic';
import { FoldDirection, GameGrid } from '../types';

export const FOLD_DIRECTIONS: FoldDirection[] = ['lr', 'rl', 'tb', 'bt'];

/**
 * Apply a single fold and fully resolve it the same way the live game does —
 * overlaps merged + cleaned, then any completed rows/columns cleared — but with
 * no animation/timing. This is the authoritative forward step shared by the
 * solver and the generator's verifier. It composes the existing gameLogic
 * functions; it does NOT re-implement any fold math.
 */
export function resolveFoldPure(grid: GameGrid, direction: FoldDirection): GameGrid {
  const { newGrid } = calculateFold(grid, direction);
  const cleaned = cleanMerging(newGrid);
  const { rows, cols } = findClears(cleaned);
  if (rows.size + cols.size > 0) {
    return removeCleared(markClears(cleaned, rows, cols));
  }
  return cleaned;
}

/** Win condition: the board is completely empty. */
export function isWinState(grid: GameGrid): boolean {
  for (let r = 0; r < GRID_SIZE; r++) {
    for (let c = 0; c < GRID_SIZE; c++) {
      if (grid[r][c].filled) return false;
    }
  }
  return true;
}

/** Serialize the filled/empty shape of a board into a compact 64-char key. */
export function patternFromGrid(grid: GameGrid): string {
  let s = '';
  for (let r = 0; r < GRID_SIZE; r++) {
    for (let c = 0; c < GRID_SIZE; c++) {
      s += grid[r][c].filled ? '1' : '0';
    }
  }
  return s;
}

/** Rebuild a minimal grid from a pattern key (color is irrelevant to fold logic). */
export function gridFromPattern(pattern: string): GameGrid {
  const grid = createEmptyGrid();
  for (let i = 0; i < pattern.length; i++) {
    if (pattern[i] === '1') {
      const r = Math.floor(i / GRID_SIZE);
      const c = i % GRID_SIZE;
      grid[r][c] = { ...grid[r][c], filled: true, color: 'bg-stone-500' };
    }
  }
  return grid;
}

const EMPTY_PATTERN = '0'.repeat(GRID_SIZE * GRID_SIZE);

export interface SolveOptions {
  /** Don't search deeper than this many folds. */
  maxDepth?: number;
  /** Abort once this many states have been visited (keeps the search bounded). */
  maxVisited?: number;
}

/**
 * Breadth-first search for the shortest fold sequence that empties the board.
 * Returns the sequence (possibly `[]` if already empty) or `null` if no solution
 * is found within the depth/visited bounds.
 *
 * Folding is contracting (it never increases the filled count beyond the start),
 * so the reachable state space is modest and dedup via `visited` keeps this fast
 * for the small boards this game produces.
 */
export function solveGrid(grid: GameGrid, options: SolveOptions = {}): FoldDirection[] | null {
  const maxDepth = options.maxDepth ?? 16;
  const maxVisited = options.maxVisited ?? 120000;

  const start = patternFromGrid(grid);
  if (start === EMPTY_PATTERN) return [];

  const visited = new Set<string>([start]);
  let frontier: Array<{ pattern: string; path: FoldDirection[] }> = [{ pattern: start, path: [] }];

  while (frontier.length > 0 && visited.size < maxVisited) {
    const next: Array<{ pattern: string; path: FoldDirection[] }> = [];

    for (const node of frontier) {
      if (node.path.length >= maxDepth) continue;

      for (const dir of FOLD_DIRECTIONS) {
        const resolved = resolveFoldPure(gridFromPattern(node.pattern), dir);
        const pattern = patternFromGrid(resolved);

        if (pattern === node.pattern) continue; // fold changed nothing
        if (pattern === EMPTY_PATTERN) return [...node.path, dir];
        if (visited.has(pattern)) continue;

        visited.add(pattern);
        next.push({ pattern, path: [...node.path, dir] });
        if (visited.size >= maxVisited) break;
      }
      if (visited.size >= maxVisited) break;
    }

    frontier = next;
  }

  return null;
}

/** Whether the board can still be emptied (bounded — see solveGrid). */
export function validateSolvable(grid: GameGrid, options?: SolveOptions): boolean {
  if (isWinState(grid)) return true;
  return solveGrid(grid, options) !== null;
}

/** Suggest the next fold toward a solution, or `null` if none is found. */
export function nextHint(grid: GameGrid, options?: SolveOptions): FoldDirection | null {
  const solution = solveGrid(grid, options);
  return solution && solution.length > 0 ? solution[0] : null;
}

/** True if any of the four folds changes the board (i.e. the player isn't stuck). */
export function hasAnyProgress(grid: GameGrid): boolean {
  const current = patternFromGrid(grid);
  return FOLD_DIRECTIONS.some(
    (dir) => patternFromGrid(resolveFoldPure(grid, dir)) !== current,
  );
}
