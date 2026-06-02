import { FoldDirection, GameGrid } from '../types';

/** The five Collapse-mode difficulty tiers, easiest → hardest. */
export type Difficulty = 'easy' | 'normal' | 'hard' | 'expert' | 'insane';

export const DIFFICULTIES: Difficulty[] = ['easy', 'normal', 'hard', 'expert', 'insane'];

export interface DifficultyConfig {
  id: Difficulty;
  label: string;
  /** One-line flavor describing the spatial complexity. */
  description: string;
  /** Honest "expected folds" label for the selection card. */
  foldsLabel: string;
  /** Inclusive fill-density band (fraction of the 64 cells filled at start). */
  fillMin: number;
  fillMax: number;
  /**
   * Target minimum fold-depth. The fold mechanic on an 8×8 board caps the
   * forced solution at 2 folds (verified empirically: no solvable board needs
   * more), so difficulty is driven by density + fragmentation + fragility,
   * with depth as a minor secondary lever.
   */
  depthTarget: 1 | 2;
  /** Par band used for ranking / candidate scoring. */
  minFolds: number;
  maxFolds: number;
  /** Fragmentation: 0 = a few large contiguous clusters, 1 = scattered cells. */
  scatter: number;
}

/** A fully-generated, verified-solvable Collapse puzzle. */
export interface CollapseBoard {
  grid: GameGrid;
  difficulty: Difficulty;
  /** Seed the board was generated from — pass it back to replay the same board. */
  seed: number;
  /** A concrete fold sequence that empties the board (the construction witness). */
  solution: FoldDirection[];
  /** Target fold count for ranking (solver minimum when known, else witness length). */
  par: number;
  /** Folds allowed before the run is lost. */
  foldBudget: number;
}
