import { Difficulty, DifficultyConfig } from './types';

/**
 * Per-difficulty settings. The fold mechanic caps the forced solution depth at
 * 2 folds on an 8×8 board, so the difficulty curve is carried by fill density,
 * cluster fragmentation, and how unforgiving the board is — NOT by an
 * ever-growing fold count. Fold-count labels are kept honest.
 */
const CONFIGS: Record<Difficulty, DifficultyConfig> = {
  easy: {
    id: 'easy',
    label: 'Easy',
    description: 'Sparse, large connected clusters — one clean fold clears it.',
    foldsLabel: '1 fold',
    fillMin: 0.25,
    fillMax: 0.4,
    depthTarget: 1,
    minFolds: 1,
    maxFolds: 1,
    scatter: 0.15,
  },
  normal: {
    id: 'normal',
    label: 'Normal',
    description: 'Mixed clusters spread across the board.',
    foldsLabel: '1–2 folds',
    fillMin: 0.4,
    fillMax: 0.55,
    depthTarget: 2,
    minFolds: 1,
    maxFolds: 2,
    scatter: 0.45,
  },
  hard: {
    id: 'hard',
    label: 'Hard',
    description: 'Fragmented groups — the two folds must be found in order.',
    foldsLabel: '2 folds',
    fillMin: 0.55,
    fillMax: 0.7,
    depthTarget: 2,
    minFolds: 2,
    maxFolds: 2,
    scatter: 0.65,
  },
  expert: {
    id: 'expert',
    label: 'Expert',
    description: 'Dense and awkward — a wrong fold can strand you.',
    foldsLabel: '2 folds · dense',
    fillMin: 0.7,
    fillMax: 0.8,
    depthTarget: 2,
    minFolds: 2,
    maxFolds: 2,
    scatter: 0.8,
  },
  insane: {
    id: 'insane',
    label: 'Insane',
    description: 'Packed and near-chaotic — precise folding only.',
    foldsLabel: '2 folds · packed',
    fillMin: 0.8,
    fillMax: 0.9,
    depthTarget: 2,
    minFolds: 2,
    maxFolds: 2,
    scatter: 1.0,
  },
};

export function getDifficultyConfig(level: Difficulty): DifficultyConfig {
  return CONFIGS[level];
}
