import { Difficulty, DifficultyConfig } from './types';

/**
 * Per-difficulty settings for Collapse mode.
 *
 * Two regimes (see DifficultyConfig). Easy/Normal are OBSTACLE-FREE: deterministic,
 * ≤2 forced folds, difficulty is purely PERCEPTUAL (how hard the fold OUTCOME is
 * to predict by eye — visual ambiguity, misleading symmetry, interaction chaos,
 * regions to track). Hard+ add immovable OBSTACLES that break the quad-parity
 * invariant: par rises above 2, fold order/direction matter, and a wrong sequence
 * can strand the board (a real loss).
 *
 * The curve escalates three things — the BOARD GROWS (8×8 → 32×32), the perceptual
 * targets ramp, and obstacle count climbs:
 *   easy   →  8×8  clean, near-symmetric, one fold's result is obvious (no obstacles)
 *   normal → 12×12 slight ambiguity, a couple of plausible folds (no obstacles)
 *   hard   → 16×16 fragmented + a few obstacles — must route folds around them
 *   expert → 24×24 strong ambiguity + more obstacles, correct sequence not obvious
 *   insane → 32×32 interaction chaos + many obstacles, easy to strand yourself
 *
 * `gridSize` MUST be even (the fold mirror/quad math requires it). `foldsLabel`
 * is a perceptual tag, not a literal fold count.
 */
const CONFIGS: Record<Difficulty, DifficultyConfig> = {
  easy: {
    id: 'easy',
    label: 'Easy',
    description: 'Small, clean, near-symmetric board — one fold’s outcome is easy to picture.',
    foldsLabel: 'Predictable',
    gridSize: 8,
    fillMin: 0.2,
    fillMax: 0.32,
    scatter: 0.15,
    targetComponents: 1,
    targetAmbiguity: 0.2,
    targetInteraction: 0.2,
    targetSymmetry: 0.95,
    obstacles: 0,
  },
  normal: {
    id: 'normal',
    label: 'Normal',
    description: 'Bigger board, slight ambiguity — two plausible folds; a little simulation.',
    foldsLabel: 'Mild',
    gridSize: 12,
    fillMin: 0.26,
    fillMax: 0.38,
    scatter: 0.4,
    targetComponents: 3,
    targetAmbiguity: 0.45,
    targetInteraction: 0.4,
    targetSymmetry: 0.8,
    obstacles: 0,
  },
  hard: {
    id: 'hard',
    label: 'Hard',
    description: 'A few obstacles block the easy fold — route the right order around them.',
    foldsLabel: 'Obstacles',
    gridSize: 16,
    fillMin: 0.3,
    fillMax: 0.42,
    scatter: 0.6,
    targetComponents: 6,
    targetAmbiguity: 0.7,
    targetInteraction: 0.6,
    targetSymmetry: 0.65,
    obstacles: 4,
  },
  expert: {
    id: 'expert',
    label: 'Expert',
    description: 'Many obstacles on a large board — the correct fold sequence is far from obvious.',
    foldsLabel: 'Deceptive',
    gridSize: 24,
    fillMin: 0.32,
    fillMax: 0.45,
    scatter: 0.8,
    targetComponents: 10,
    targetAmbiguity: 0.85,
    targetInteraction: 0.8,
    targetSymmetry: 0.55,
    obstacles: 8,
  },
  insane: {
    id: 'insane',
    label: 'Insane',
    description: 'A 32×32 maze of obstacles — one wrong fold strands the board. Plan every move.',
    foldsLabel: 'Chaotic',
    gridSize: 32,
    fillMin: 0.34,
    fillMax: 0.48,
    scatter: 1.0,
    targetComponents: 16,
    targetAmbiguity: 0.95,
    targetInteraction: 0.95,
    targetSymmetry: 0.5,
    obstacles: 14,
  },
};

export function getDifficultyConfig(level: Difficulty): DifficultyConfig {
  return CONFIGS[level];
}
