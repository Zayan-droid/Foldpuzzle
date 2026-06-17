import { COLORS, GRID_SIZE, SHAPES } from './constants';
import { CellData, FoldDirection, GameGrid, PieceData, PieceShape } from './types';

/**
 * Create an empty `size`×`size` grid. Defaults to the global `GRID_SIZE` (8) so
 * Classic mode is unchanged; Collapse passes larger sizes per difficulty.
 */
export function createEmptyGrid(size: number = GRID_SIZE): GameGrid {
  const grid = Array.from({ length: size }, (_, r) =>
    Array.from({ length: size }, (_, c) => ({
      id: `${r}-${c}`,
      filled: false,
      status: 'idle',
      isHole: false,
    }))
  ) as GameGrid;

  return grid;
}

let pieceIdCounter = 0;

export interface GeneratePiecesOptions {
  /** Per-shape selection weights (index-aligned with SHAPES). Defaults to uniform. */
  weights?: number[];
  /** Force the first generated piece to use this shape index (e.g. a guaranteed-placeable piece). */
  guaranteedIndex?: number | null;
  /** Injectable RNG for deterministic tests; defaults to Math.random. */
  rng?: () => number;
}

/** Pick an index from `weights` proportional to weight using `rng` in [0,1). */
function weightedPick(weights: number[], rng: () => number): number {
  const total = weights.reduce((s, w) => s + Math.max(0, w), 0);
  if (total <= 0) return Math.floor(rng() * weights.length);
  let roll = rng() * total;
  for (let i = 0; i < weights.length; i++) {
    roll -= Math.max(0, weights[i]);
    if (roll < 0) return i;
  }
  return weights.length - 1;
}

/**
 * Generate `count` tray pieces. Returns both the pieces and the shape indices
 * chosen, so callers (the DifficultyManager) can track generation history.
 */
export function generatePieces(
  count: number = 3,
  options: GeneratePiecesOptions = {},
): { pieces: PieceData[]; indices: number[] } {
  const rng = options.rng ?? Math.random;
  const { weights, guaranteedIndex } = options;

  const pieces: PieceData[] = [];
  const indices: number[] = [];

  for (let n = 0; n < count; n++) {
    const shapeIdx =
      n === 0 && guaranteedIndex != null
        ? guaranteedIndex
        : weights
          ? weightedPick(weights, rng)
          : Math.floor(rng() * SHAPES.length);

    const color = COLORS[Math.floor(rng() * COLORS.length)];
    pieceIdCounter++;
    pieces.push({ id: `piece-${pieceIdCounter}-${Date.now()}`, shape: SHAPES[shapeIdx], color });
    indices.push(shapeIdx);
  }

  return { pieces, indices };
}

export function canPlacePiece(grid: GameGrid, shape: PieceShape, startRow: number, startCol: number): boolean {
  const rows = grid.length;
  const cols = grid[0]?.length ?? 0;
  for (let r = 0; r < shape.length; r++) {
    for (let c = 0; c < shape[r].length; c++) {
      if (shape[r][c] === 1) {
        const tr = startRow + r;
        const tc = startCol + c;
        if (tr < 0 || tr >= rows || tc < 0 || tc >= cols) return false;
        if (grid[tr][tc].filled || grid[tr][tc].isHole) return false;
      }
    }
  }
  return true;
}

export function placePiece(grid: GameGrid, piece: PieceData, startRow: number, startCol: number): GameGrid {
  const newGrid = JSON.parse(JSON.stringify(grid)) as GameGrid;
  for (let r = 0; r < piece.shape.length; r++) {
    for (let c = 0; c < piece.shape[r].length; c++) {
      if (piece.shape[r][c] === 1) {
        newGrid[startRow + r][startCol + c] = {
          ...newGrid[startRow + r][startCol + c],
          filled: true,
          color: piece.color,
        };
      }
    }
  }
  return newGrid;
}

export function findClears(grid: GameGrid): { rows: Set<number>; cols: Set<number> } {
  const rows = new Set<number>();
  const cols = new Set<number>();
  const numRows = grid.length;
  const numCols = grid[0]?.length ?? 0;

  for (let r = 0; r < numRows; r++) {
    let full = true;
    let blocks = 0;
    for (let c = 0; c < numCols; c++) {
      if (!grid[r][c].isHole) {
        if (!grid[r][c].filled) full = false;
        else blocks++;
      }
    }
    if (full && blocks > 0) rows.add(r);
  }

  for (let c = 0; c < numCols; c++) {
    let full = true;
    let blocks = 0;
    for (let r = 0; r < numRows; r++) {
      if (!grid[r][c].isHole) {
        if (!grid[r][c].filled) full = false;
        else blocks++;
      }
    }
    if (full && blocks > 0) cols.add(c);
  }

  return { rows, cols };
}

export function markClears(grid: GameGrid, rows: Set<number>, cols: Set<number>): GameGrid {
  return grid.map((rowArr, r) =>
    rowArr.map((cell, c) => {
      if (rows.has(r) || cols.has(c)) {
        return { ...cell, status: 'clearing' };
      }
      return cell;
    })
  );
}

export function removeCleared(grid: GameGrid): GameGrid {
  return grid.map((rowArr) =>
    rowArr.map((cell) => {
      if (cell.status === 'clearing') {
        return { ...cell, filled: false, color: undefined, status: 'idle' };
      }
      return { ...cell, status: 'idle' };
    })
  );
}

/**
 * Half-width boundary of the default 8×8 board (4). The fold mirror math is
 * centralized in the helpers below so the logic layer, the GridUI flap
 * animation, and the Collapse-mode generator/solver all agree without
 * re-hardcoding `7 - c` / `< 4`. Both helpers take the board size `n` (defaulting
 * to GRID_SIZE) so Collapse can fold larger boards; the mirror/boundary math is
 * `n - 1 - c` / `< n/2`, identical to the 8×8 case when `n === 8`.
 */
export const FOLD_HALF = GRID_SIZE / 2;

/** Destination cell a source cell maps onto when folding in `direction`. */
export function foldMirror(direction: FoldDirection, r: number, c: number, n: number = GRID_SIZE): { r: number; c: number } {
  if (direction === 'lr' || direction === 'rl') return { r, c: n - 1 - c };
  return { r: n - 1 - r, c };
}

/** True if `(r, c)` is in the moving half (the flap) for a fold in `direction`. */
export function isMovingHalf(direction: FoldDirection, r: number, c: number, n: number = GRID_SIZE): boolean {
  const half = n / 2;
  switch (direction) {
    case 'lr': return c < half;
    case 'rl': return c >= half;
    case 'tb': return r < half;
    case 'bt': return r >= half;
    default: return false;
  }
}

export function calculateFold(grid: GameGrid, direction: FoldDirection): { newGrid: GameGrid; overlaps: number } {
  const newGrid = JSON.parse(JSON.stringify(grid)) as GameGrid;
  const n = grid.length;
  let overlaps = 0;

  const resolveFoldCell = (srcR: number, srcC: number, dstR: number, dstC: number) => {
    const src = newGrid[srcR][srcC];
    const dst = newGrid[dstR][dstC];

    if (src.isHole || dst.isHole) return;

    if (src.filled) {
      if (dst.filled) {
        overlaps++;
        newGrid[dstR][dstC] = { ...dst, filled: false, status: 'merging' };
      } else {
        newGrid[dstR][dstC] = { ...dst, filled: true, color: src.color };
      }
      newGrid[srcR][srcC] = { ...src, filled: false, color: undefined, status: 'idle' };
    }
  };

  // Every source cell in the moving half maps onto its mirror in the other half.
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      if (!isMovingHalf(direction, r, c, n)) continue;
      const { r: dstR, c: dstC } = foldMirror(direction, r, c, n);
      resolveFoldCell(r, c, dstR, dstC);
    }
  }

  return { newGrid, overlaps };
}

export function cleanMerging(grid: GameGrid): GameGrid {
  return grid.map(row => row.map(cell => cell.status === 'merging' ? { ...cell, status: 'idle', color: undefined } : cell));
}

export function hasPossibleMoves(grid: GameGrid, pieces: PieceData[]): boolean {
  const rows = grid.length;
  const cols = grid[0]?.length ?? 0;
  for (const piece of pieces) {
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        if (canPlacePiece(grid, piece.shape, r, c)) return true;
      }
    }
  }
  return false;
}
