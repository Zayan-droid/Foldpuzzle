// Public API for Collapse mode — the pre-arranged, fold-only puzzle.
export { getDifficultyConfig } from './config';
export { generateCollapseBoard } from './generator';
export {
  hasAnyProgress,
  isWinState,
  nextHint,
  patternFromGrid,
  resolveFoldPure,
  solveGrid,
  validateSolvable,
} from './foldSolver';
export { makeSeed } from './rng';
export { DIFFICULTIES } from './types';
export type { CollapseBoard, Difficulty, DifficultyConfig } from './types';
