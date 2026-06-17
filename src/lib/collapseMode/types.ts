import { FoldDirection, GameGrid } from '../types';

/** The five Collapse-mode difficulty tiers, easiest → hardest. */
export type Difficulty = 'easy' | 'normal' | 'hard' | 'expert' | 'insane';

export const DIFFICULTIES: Difficulty[] = ['easy', 'normal', 'hard', 'expert', 'insane'];

/**
 * Per-difficulty settings.
 *
 * Collapse has TWO difficulty regimes:
 *
 *  1. OBSTACLE-FREE tiers (Easy/Normal). The center-fold mechanic is fully
 *     deterministic and the quad-parity invariant holds: any solvable board falls
 *     in ≤2 forced folds and [lr,tb] is a universal key. Difficulty here is purely
 *     PERCEPTUAL — how hard the fold OUTCOME is to mentally simulate and how
 *     ambiguous the "best" fold looks. The perceptual targets below drive it.
 *
 *  2. OBSTACLE tiers (Hard+). Adding immovable obstacle cells (`obstacles` > 0)
 *     BREAKS the quad-parity invariant on purpose: a block whose fold-destination
 *     is an obstacle stays put, so [lr,tb] no longer clears every board, par rises
 *     above 2, fold ORDER/DIRECTION matter, and a wrong sequence can strand the
 *     board unsolvable (a real loss). Solvability and par are no longer provable
 *     by construction — the generator verifies them with the solver.
 *
 * The perceptual targets still apply in both regimes (they shape how the board
 * reads); obstacles add genuine decision difficulty on top.
 */
export interface DifficultyConfig {
  id: Difficulty;
  label: string;
  /** One-line flavor describing the perceptual challenge. */
  description: string;
  /** Short perceptual tag for the selection card (e.g. "Ambiguous"). */
  foldsLabel: string;
  /**
   * Board edge length (must be EVEN — the fold mirror/quad math requires it).
   * Grows with difficulty (8 → 32) so harder tiers carry more perceptual load:
   * more cells to read and more interactions to simulate, never more fold depth.
   */
  gridSize: number;
  /** Inclusive fill-density band (fraction of the n² cells filled at start). */
  fillMin: number;
  fillMax: number;
  /** Fragmentation: 0 = a few large contiguous clusters, 1 = scattered cells. */
  scatter: number;
  /**
   * Cognitive load — how many distinct regions/clusters the player must track
   * at once. Targeted connected-component count of the filled cells.
   */
  targetComponents: number;
  /**
   * Outcome ambiguity (0–1). How equally plausible the four folds look: 1 = all
   * four leave a similar amount behind so none is obviously best (hard to pick);
   * 0 = one fold clearly dominates (an obvious move).
   */
  targetAmbiguity: number;
  /**
   * Interaction chaos (0–1). How much overlap-merging a fold triggers on
   * average — high means many blocks collide and cancel at once, which is hard
   * to simulate in your head; low means folds mostly just relocate blocks.
   */
  targetInteraction: number;
  /**
   * Symmetry cue (0–1). Best-axis mirror match. High = a clean symmetric tell
   * (one fold visibly cancels everything — predictable, easy). Lower = the
   * structure is misleading and the correct fold is not visually obvious.
   */
  targetSymmetry: number;
  /**
   * Number of immovable obstacle cells to place (0 = none). Obstacles block a
   * block from folding onto them (the block stays put), which breaks the
   * quad-parity invariant: par climbs above 2, fold order/direction matter, and
   * a wrong sequence can strand the board. 0 on Easy/Normal (pure perceptual
   * tiers); grows on Hard+. Boards are generated then solver-verified solvable.
   */
  obstacles: number;
}

/** A fully-generated, verified-solvable Collapse puzzle. */
export interface CollapseBoard {
  grid: GameGrid;
  difficulty: Difficulty;
  /** Seed the board was generated from — pass it back to replay the same board. */
  seed: number;
  /** Board edge length this puzzle was generated at (8–32). */
  gridSize: number;
  /** A concrete fold sequence that empties the board (the construction witness). */
  solution: FoldDirection[];
  /** Target fold count for ranking (solver minimum when known, else witness length). */
  par: number;
}
