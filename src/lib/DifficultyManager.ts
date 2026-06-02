import { GRID_SIZE, MAX_ENERGY, SHAPES } from './constants';
import { canPlacePiece, findClears, generatePieces } from './gameLogic';
import { GameGrid, PieceData, PieceShape } from './types';

/**
 * Dynamic Difficulty Adjustment (DDA) for Fold Puzzle.
 *
 * The manager is a deterministic, side-effect-free state machine: feed it moves
 * via `recordMove`, and it maintains a smoothed Player Skill Rating (PSR) and a
 * hidden difficulty value that biases piece generation, the energy economy, and
 * comeback assistance. All randomness lives in `gameLogic.generatePieces`; the
 * manager only produces *weights*, so the same inputs always yield the same
 * decisions. Nothing here is surfaced to the player — difficulty is invisible.
 *
 * The single integration points are `generatePieces(grid)`,
 * `getAdaptiveEnergyReward(lines)` and `recordMove(...)`.
 */

// ---- Tuning constants -------------------------------------------------------

const HISTORY_SIZE = 30; // rolling window of moves analysed
const MIN_HISTORY = 4; // never adjust difficulty on a single move / cold start

const PSR_EMA = 0.18; // exponential smoothing factor for PSR (per move)

// Difficulty reacts to trends, not events. It rises slowly and falls quickly so
// a struggling player gets relief faster than a dominating player gets punished.
const DIFF_UP_RATE = 0.08;
const DIFF_DOWN_RATE = 0.2;
const DIFF_MAX_UP_STEP = 0.3; // hard cap on per-move difficulty increase (anti-spike)
const DIFF_MAX_DOWN_STEP = 0.8;

const START_DIFFICULTY = 2.5; // beginner-friendly start
const START_PSR = 22;

const RECENT_SHAPES_MEMORY = 6; // for anti-repeat penalty
const GUARANTEE_EVERY_N = 5; // guarantee a placeable piece at least this often

// ---- Types ------------------------------------------------------------------

export interface BoardHealth {
  fillPct: number; // 0..1 of non-hole cells that are filled
  playableSpace: number; // empty non-hole cells
  largestEmptyArea: number; // size of biggest contiguous empty region
  blockedRegions: number; // number of disconnected empty regions
  isolatedHoles: number; // empty cells with no empty orthogonal neighbour
  score: number; // 0..100 composite, higher = healthier
}

interface MoveRecord {
  foldUsed: boolean;
  linesCleared: number;
  overlaps: number;
  combo: number;
  healthAfter: number;
  improvedHealth: boolean;
  validPlacements: number;
  wasDanger: boolean;
  recoveredFromDanger: boolean;
}

export interface RecordMoveInput {
  kind: 'place' | 'fold';
  gridBefore: GameGrid;
  gridAfter: GameGrid; // board after clears are logically resolved
  piecesBefore: PieceData[];
  linesCleared: number;
  overlaps: number;
  combo: number;
  energy: number; // energy after the move resolved
}

// ---- Static shape metadata (computed once) ----------------------------------

interface ShapeMeta {
  size: number;
  hRun: number; // longest horizontal run of filled cells
  vRun: number; // longest vertical run of filled cells
  awkward: boolean; // non-rectangular (L/J/T) shapes are harder to place
}

const SHAPE_META: ShapeMeta[] = SHAPES.map((shape) => {
  let size = 0;
  let hRun = 0;
  for (const row of shape) {
    let run = 0;
    for (const v of row) {
      if (v) {
        size++;
        run++;
        hRun = Math.max(hRun, run);
      } else {
        run = 0;
      }
    }
  }
  let vRun = 0;
  for (let c = 0; c < shape[0].length; c++) {
    let run = 0;
    for (let r = 0; r < shape.length; r++) {
      if (shape[r][c]) {
        run++;
        vRun = Math.max(vRun, run);
      } else {
        run = 0;
      }
    }
  }
  const rectangular = size === shape.length * shape[0].length;
  return { size, hRun, vRun, awkward: !rectangular };
});

const MIN_SIZE = Math.min(...SHAPE_META.map((m) => m.size));
const MAX_SIZE = Math.max(...SHAPE_META.map((m) => m.size));
const SIZE_RANGE = MAX_SIZE - MIN_SIZE || 1;

// Shape indices sorted smallest-first — used when we need a guaranteed-placeable piece.
const INDICES_BY_SIZE = SHAPE_META.map((_, i) => i).sort(
  (a, b) => SHAPE_META[a].size - SHAPE_META[b].size,
);

// ---- Helpers ----------------------------------------------------------------

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
const clamp01 = (v: number) => clamp(v, 0, 1);
const clamp100 = (v: number) => clamp(v, 0, 100);

// =============================================================================

export class DifficultyManager {
  private history: MoveRecord[] = [];
  private psr = START_PSR;
  private difficulty = START_DIFFICULTY;

  private movesSinceClear = 0;
  private turnsSinceGuarantee = 0;
  private lastEnergy = MAX_ENERGY;
  private prevDanger = false;

  // Comeback assistance state (ramps up in danger, decays after recovery).
  private assistanceActive = false;
  private assistanceStrength = 0; // 0..1
  private assistCooldown = 0;

  // Anti-repeat memory of recently generated shape indices.
  private recentShapes: number[] = [];

  // Fractional accumulator so subtle energy scaling stays integer-valued.
  private energyAccumulator = 0;

  // ---- Public API -----------------------------------------------------------

  /** Record a resolved move and recompute PSR, difficulty, and assistance. */
  recordMove(input: RecordMoveInput): void {
    const healthAfter = this.boardHealth(input.gridAfter);
    const healthBefore = this.boardHealth(input.gridBefore);
    const validPlacements = this.countValidPlacements(input.gridBefore, input.piecesBefore);

    const nowDanger = this.isDangerState(input.gridAfter, input.energy);

    this.history.push({
      foldUsed: input.kind === 'fold',
      linesCleared: input.linesCleared,
      overlaps: input.overlaps,
      combo: input.combo,
      healthAfter: healthAfter.score,
      improvedHealth: healthAfter.score >= healthBefore.score - 1,
      validPlacements,
      wasDanger: this.prevDanger,
      recoveredFromDanger: this.prevDanger && !nowDanger,
    });
    if (this.history.length > HISTORY_SIZE) this.history.shift();

    this.movesSinceClear = input.linesCleared > 0 ? 0 : this.movesSinceClear + 1;
    this.lastEnergy = input.energy;
    this.prevDanger = nowDanger;

    this.updateDifficulty();
    this.updateAssistance(input.gridAfter, input.energy);
  }

  /** Recompute the smoothed PSR and nudge difficulty toward its target. */
  updateDifficulty(): void {
    const targetPsr = this.computePSR();
    this.psr = this.psr * (1 - PSR_EMA) + targetPsr * PSR_EMA;

    const targetDiff = 1 + (this.psr / 100) * 9; // map 0..100 -> 1..10
    const delta = targetDiff - this.difficulty;
    const rate = delta > 0 ? DIFF_UP_RATE : DIFF_DOWN_RATE;
    const cap = delta > 0 ? DIFF_MAX_UP_STEP : DIFF_MAX_DOWN_STEP;
    const step = clamp(delta * rate, -cap, cap);
    this.difficulty = clamp(this.difficulty + step, 1, 10);
  }

  getDifficulty(): number {
    return this.difficulty;
  }

  /**
   * Per-shape generation weights for the current board. High when a shape suits
   * the player's situation, never zero (so no state is unreachable). Weights
   * favour small/flexible/line-completing pieces when the player struggles and
   * larger/awkward pieces when they dominate.
   */
  getPieceWeights(grid: GameGrid): number[] {
    const ease = this.computeEase(grid); // 0 = punish, 1 = help
    const almost = this.almostCompleteLines(grid);

    return SHAPES.map((shape, i) => {
      const m = SHAPE_META[i];
      const normSize = (m.size - MIN_SIZE) / SIZE_RANGE; // 0 small .. 1 large

      // ease high -> prefer small; ease low -> prefer large.
      let w = 0.2 + (ease * (1 - normSize) + (1 - ease) * normSize);

      // Awkward shapes: boosted when dominating, suppressed when struggling.
      if (m.awkward) w *= 1 + (0.5 - ease) * 0.8;

      // Line-completion help, only meaningful when we're easing things up.
      if (ease > 0.55) {
        w *= 1 + this.completionBonus(m, almost) * ease * 1.5;
      }

      // Anti-frustration: dampen shapes that keep reappearing.
      const reps = this.recentShapes.filter((r) => r === i).length;
      if (reps > 0) w *= Math.pow(0.55, reps);

      return Math.max(0.03, w); // floor keeps every shape reachable
    });
  }

  /** Generate the next set of tray pieces, biased by the current difficulty. */
  generatePieces(grid: GameGrid, count = 3): PieceData[] {
    const weights = this.getPieceWeights(grid);

    const mustGuarantee =
      this.assistanceActive ||
      this.turnsSinceGuarantee >= GUARANTEE_EVERY_N ||
      this.isDangerState(grid, this.lastEnergy);

    const guaranteedIndex = mustGuarantee ? this.getGuaranteedIndex(grid) : null;

    const { pieces, indices } = generatePieces(count, { weights, guaranteedIndex });

    this.recentShapes = [...indices, ...this.recentShapes].slice(0, RECENT_SHAPES_MEMORY);
    this.turnsSinceGuarantee = guaranteedIndex != null ? 0 : this.turnsSinceGuarantee + 1;

    return pieces;
  }

  /**
   * Convert a base energy reward (e.g. number of lines cleared) into an adjusted
   * grant. Low-difficulty players gain slightly more; high-difficulty players
   * gain slightly less. A fractional accumulator keeps the result integer-valued
   * so the change stays subtle and the energy bar stays clean.
   */
  getAdaptiveEnergyReward(base: number): number {
    if (base <= 0) return 0;

    let factor = 1 + ((5.5 - this.difficulty) / 5.5) * 0.22;
    if (this.assistanceActive) factor += this.assistanceStrength * 0.15;
    factor = clamp(factor, 0.8, 1.4);

    this.energyAccumulator += base * factor;
    const grant = Math.floor(this.energyAccumulator);
    this.energyAccumulator -= grant;
    return grant;
  }

  /**
   * Danger = the board is genuinely close to a loss. Used to trigger comeback
   * assistance and force guaranteed-placeable pieces.
   */
  isDangerState(grid: GameGrid, energy: number): boolean {
    const h = this.boardHealth(grid);
    const highFill = h.fillPct > 0.75;
    if (highFill) return true;

    let signals = 0;
    if (h.fillPct > 0.6) {
      if (h.largestEmptyArea < 6) signals++; // little contiguous room left
      if (h.blockedRegions >= 3) signals++; // fragmented board
      if (this.movesSinceClear >= 4) signals++; // dry streak under pressure
      if (energy <= 1) signals++; // few folds in reserve
    }
    return signals >= 2;
  }

  /** Reset all state (call on game restart). */
  reset(): void {
    this.history = [];
    this.psr = START_PSR;
    this.difficulty = START_DIFFICULTY;
    this.movesSinceClear = 0;
    this.turnsSinceGuarantee = 0;
    this.lastEnergy = MAX_ENERGY;
    this.prevDanger = false;
    this.assistanceActive = false;
    this.assistanceStrength = 0;
    this.assistCooldown = 0;
    this.recentShapes = [];
    this.energyAccumulator = 0;
  }

  /** Inspect internal state (for debugging only — never shown to the player). */
  getDebugState() {
    return {
      psr: this.psr,
      difficulty: this.difficulty,
      assistanceActive: this.assistanceActive,
      assistanceStrength: this.assistanceStrength,
      movesSinceClear: this.movesSinceClear,
      history: this.history.length,
    };
  }

  // ---- Internals ------------------------------------------------------------

  /** Blend of difficulty, danger, and active assistance into a 0..1 "help" factor. */
  private computeEase(grid: GameGrid): number {
    let ease = (10 - this.difficulty) / 9; // 1 at easiest, 0 at hardest
    if (this.assistanceActive) ease += this.assistanceStrength * 0.4;
    if (this.isDangerState(grid, this.lastEnergy)) ease += 0.25;
    return clamp01(ease);
  }

  private updateAssistance(grid: GameGrid, energy: number): void {
    if (this.isDangerState(grid, energy)) {
      this.assistanceActive = true;
      this.assistanceStrength = Math.min(1, this.assistanceStrength + 0.5);
      this.assistCooldown = 3; // hold assistance a few moves past recovery
    } else if (this.assistanceActive) {
      this.assistCooldown--;
      if (this.assistCooldown <= 0) {
        this.assistanceStrength = Math.max(0, this.assistanceStrength - 0.34);
        if (this.assistanceStrength <= 0) this.assistanceActive = false;
      }
    }
  }

  /** Weighted target PSR from the rolling history (0..100). */
  private computePSR(): number {
    if (this.history.length < MIN_HISTORY) return this.psr;
    const h = this.history;
    const n = h.length;
    const mean = (sel: (m: MoveRecord) => number) => h.reduce((s, m) => s + sel(m), 0) / n;
    const frac = (pred: (m: MoveRecord) => boolean) => h.filter(pred).length / n;

    // Board management — how healthy the board is kept.
    const boardMgmt = clamp100(mean((m) => m.healthAfter));

    // Line clears — rate and size of clears.
    const avgLines = mean((m) => m.linesCleared);
    const clearFreq = frac((m) => m.linesCleared > 0);
    const multiRate = frac((m) => m.linesCleared >= 2);
    const lineScore = clamp100((avgLines / 1.2) * 70 + clearFreq * 20 + multiRate * 10 * 3);

    // Fold mastery — only judged when folds are actually used.
    const folds = h.filter((m) => m.foldUsed);
    let foldScore = 50;
    if (folds.length > 0) {
      const avgOverlap = folds.reduce((s, m) => s + m.overlaps, 0) / folds.length;
      const foldClearRate = folds.filter((m) => m.linesCleared > 0).length / folds.length;
      foldScore = clamp100((avgOverlap / 2) * 100 * 0.6 + foldClearRate * 100 * 0.4);
    }

    // Combo generation.
    const avgCombo = mean((m) => m.combo);
    const maxCombo = h.reduce((s, m) => Math.max(s, m.combo), 0);
    const comboScore = clamp100((avgCombo / 3) * 70 + (maxCombo / 8) * 30);

    // Recovery — escaping danger states; neutral-positive if never threatened.
    const dangerCount = h.filter((m) => m.wasDanger).length;
    const recoveredCount = h.filter((m) => m.recoveredFromDanger).length;
    const recoveryScore =
      dangerCount > 0 ? clamp100((recoveredCount / dangerCount) * 100) : 60;

    return clamp100(
      boardMgmt * 0.25 +
        lineScore * 0.25 +
        foldScore * 0.2 +
        comboScore * 0.15 +
        recoveryScore * 0.15,
    );
  }

  /** Flood-fill based board analysis. Holes and filled cells are walls. */
  private boardHealth(grid: GameGrid): BoardHealth {
    const N = GRID_SIZE;
    let nonHole = 0;
    let filled = 0;
    const empty: boolean[][] = [];

    for (let r = 0; r < N; r++) {
      empty[r] = [];
      for (let c = 0; c < N; c++) {
        const cell = grid[r][c];
        if (cell.isHole) {
          empty[r][c] = false;
          continue;
        }
        nonHole++;
        if (cell.filled) filled++;
        empty[r][c] = !cell.filled;
      }
    }

    const visited: boolean[][] = Array.from({ length: N }, () => new Array(N).fill(false));
    let largestEmptyArea = 0;
    let blockedRegions = 0;
    let playableSpace = 0;
    let isolatedHoles = 0;

    for (let r = 0; r < N; r++) {
      for (let c = 0; c < N; c++) {
        if (!empty[r][c]) continue;
        playableSpace++;

        // isolated hole: no empty orthogonal neighbour
        const neighbours = [
          [r - 1, c],
          [r + 1, c],
          [r, c - 1],
          [r, c + 1],
        ];
        const hasEmptyNeighbour = neighbours.some(
          ([nr, nc]) => nr >= 0 && nr < N && nc >= 0 && nc < N && empty[nr][nc],
        );
        if (!hasEmptyNeighbour) isolatedHoles++;

        if (visited[r][c]) continue;

        // flood fill this region
        blockedRegions++;
        let area = 0;
        const stack: Array<[number, number]> = [[r, c]];
        visited[r][c] = true;
        while (stack.length) {
          const [cr, cc] = stack.pop()!;
          area++;
          for (const [nr, nc] of [
            [cr - 1, cc],
            [cr + 1, cc],
            [cr, cc - 1],
            [cr, cc + 1],
          ]) {
            if (nr >= 0 && nr < N && nc >= 0 && nc < N && empty[nr][nc] && !visited[nr][nc]) {
              visited[nr][nc] = true;
              stack.push([nr, nc]);
            }
          }
        }
        largestEmptyArea = Math.max(largestEmptyArea, area);
      }
    }

    const fillPct = nonHole > 0 ? filled / nonHole : 0;
    const contiguity = playableSpace > 0 ? largestEmptyArea / playableSpace : 1;

    let score = (1 - fillPct) * 100;
    score -= isolatedHoles * 4;
    score -= Math.max(0, blockedRegions - 1) * 5;
    score *= 0.6 + 0.4 * contiguity; // reward keeping space contiguous

    return {
      fillPct,
      playableSpace,
      largestEmptyArea,
      blockedRegions,
      isolatedHoles,
      score: clamp100(score),
    };
  }

  private countValidPlacements(grid: GameGrid, pieces: PieceData[]): number {
    let count = 0;
    for (const piece of pieces) {
      for (let r = 0; r < GRID_SIZE; r++) {
        for (let c = 0; c < GRID_SIZE; c++) {
          if (canPlacePiece(grid, piece.shape, r, c)) count++;
        }
      }
    }
    return count;
  }

  /** Empty-cell counts for rows/cols that are nearly complete (1..3 gaps). */
  private almostCompleteLines(grid: GameGrid): { rowGaps: number[]; colGaps: number[] } {
    const rowGaps: number[] = [];
    const colGaps: number[] = [];

    for (let r = 0; r < GRID_SIZE; r++) {
      let gap = 0;
      for (let c = 0; c < GRID_SIZE; c++) {
        const cell = grid[r][c];
        if (!cell.isHole && !cell.filled) gap++;
      }
      if (gap > 0 && gap <= 3) rowGaps.push(gap);
    }
    for (let c = 0; c < GRID_SIZE; c++) {
      let gap = 0;
      for (let r = 0; r < GRID_SIZE; r++) {
        const cell = grid[r][c];
        if (!cell.isHole && !cell.filled) gap++;
      }
      if (gap > 0 && gap <= 3) colGaps.push(gap);
    }
    return { rowGaps, colGaps };
  }

  private completionBonus(
    m: ShapeMeta,
    almost: { rowGaps: number[]; colGaps: number[] },
  ): number {
    let bonus = 0;
    for (const g of almost.rowGaps) {
      if (m.hRun >= g) bonus = Math.max(bonus, (4 - g) / 4);
    }
    for (const g of almost.colGaps) {
      if (m.vRun >= g) bonus = Math.max(bonus, (4 - g) / 4);
    }
    return bonus;
  }

  /**
   * A shape index that is definitely placeable on the current board. Prefers a
   * small shape that can complete a line; otherwise the smallest placeable
   * shape; falls back to the 1x1 (always placeable while any cell is empty).
   */
  private getGuaranteedIndex(grid: GameGrid): number {
    for (const idx of INDICES_BY_SIZE) {
      if (SHAPE_META[idx].size <= 3 && this.shapeCanClear(grid, SHAPES[idx])) return idx;
    }
    for (const idx of INDICES_BY_SIZE) {
      if (this.shapeFitsAnywhere(grid, SHAPES[idx])) return idx;
    }
    return 0; // 1x1
  }

  private shapeFitsAnywhere(grid: GameGrid, shape: PieceShape): boolean {
    for (let r = 0; r < GRID_SIZE; r++) {
      for (let c = 0; c < GRID_SIZE; c++) {
        if (canPlacePiece(grid, shape, r, c)) return true;
      }
    }
    return false;
  }

  private shapeCanClear(grid: GameGrid, shape: PieceShape): boolean {
    for (let r = 0; r < GRID_SIZE; r++) {
      for (let c = 0; c < GRID_SIZE; c++) {
        if (!canPlacePiece(grid, shape, r, c)) continue;
        // simulate placement and test for a clear
        const trial = grid.map((row) => row.map((cell) => ({ ...cell })));
        for (let sr = 0; sr < shape.length; sr++) {
          for (let sc = 0; sc < shape[sr].length; sc++) {
            if (shape[sr][sc]) trial[r + sr][c + sc].filled = true;
          }
        }
        const { rows, cols } = findClears(trial);
        if (rows.size + cols.size > 0) return true;
      }
    }
    return false;
  }
}
