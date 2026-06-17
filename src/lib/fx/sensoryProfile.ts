import { Difficulty } from '../collapseMode/types';

/**
 * Mode-specific SENSORY tuning for Collapse mode. This is purely audio-visual —
 * it never touches fold mechanics, the solver, or the generator. Each tier maps
 * to a profile that drives both the AudioManager (how the fold/merge sounds are
 * layered, detuned, distorted, echoed) and the VFX layer (preview noise,
 * chromatic split, camera shake, screen pressure, delayed settling, axis glow).
 *
 * The curve is deliberately escalating so the feedback reinforces perceived
 * difficulty without changing a single rule:
 *   easy   → clean, responsive, no noise
 *   normal → satisfying, readable, a touch of warmth
 *   hard   → tense, slightly noisy preview, rising tonal tension
 *   expert → cognitively heavy, ambiguous preview, stronger shake/pressure
 *   insane → visually overwhelming (but fair): distortion, chroma, long settle
 */
export interface SensoryProfile {
  // ---- audio ----
  /** Tonal layers stacked under the fold whoosh (more = thicker, busier). */
  foldLayers: number;
  /** Waveshaper drive on the fold sound, 0–1 (instability/grit). */
  foldDistortion: number;
  /** Detune spread in cents across layers (0 = pure, high = unstable). */
  foldDetune: number;
  /** Echo/delay feedback on the fold, 0–1 (multi-layer echo on Insane). */
  foldEcho: number;
  /** Rising-tone tension amount, 0–1 (pitch sweeps up as the flap turns). */
  foldRise: number;
  /** Base-frequency multiplier — lower = darker, heavier soundscape. */
  masterTone: number;

  // ---- preview / hover vfx ----
  /** Ghost-preview jitter/flicker, 0–1. Hard+ make the preview less reliable. */
  previewNoise: number;
  /** Chromatic split on hover/preview, 0–1 (RGB fringing → harder to read). */
  previewChroma: number;

  // ---- fold / atmosphere vfx ----
  /** Camera-shake intensity on fold, 0–1. */
  shake: number;
  /** Screen-pressure "breathing" distortion while hovering a fold, 0–1. */
  pressure: number;
  /** Extra VISUAL settling delay after a fold, ms (never delays game logic). */
  settleDelayMs: number;
  /** Center-axis glow intensity, 0–1. */
  axisGlow: number;
}

const PROFILES: Record<Difficulty, SensoryProfile> = {
  easy: {
    foldLayers: 1, foldDistortion: 0, foldDetune: 0, foldEcho: 0, foldRise: 0, masterTone: 1.0,
    previewNoise: 0, previewChroma: 0,
    shake: 0, pressure: 0, settleDelayMs: 0, axisGlow: 0.35,
  },
  normal: {
    foldLayers: 2, foldDistortion: 0, foldDetune: 3, foldEcho: 0, foldRise: 0.15, masterTone: 1.0,
    previewNoise: 0, previewChroma: 0,
    shake: 0, pressure: 0, settleDelayMs: 0, axisGlow: 0.5,
  },
  hard: {
    foldLayers: 3, foldDistortion: 0.12, foldDetune: 8, foldEcho: 0.12, foldRise: 0.45, masterTone: 0.97,
    previewNoise: 0.18, previewChroma: 0.1,
    shake: 0.15, pressure: 0.1, settleDelayMs: 90, axisGlow: 0.7,
  },
  expert: {
    foldLayers: 4, foldDistortion: 0.25, foldDetune: 14, foldEcho: 0.22, foldRise: 0.7, masterTone: 0.94,
    previewNoise: 0.35, previewChroma: 0.22,
    shake: 0.3, pressure: 0.22, settleDelayMs: 160, axisGlow: 0.85,
  },
  insane: {
    foldLayers: 5, foldDistortion: 0.45, foldDetune: 22, foldEcho: 0.38, foldRise: 1.0, masterTone: 0.9,
    previewNoise: 0.6, previewChroma: 0.4,
    shake: 0.6, pressure: 0.4, settleDelayMs: 260, axisGlow: 1.0,
  },
};

export function getSensoryProfile(d: Difficulty): SensoryProfile {
  return PROFILES[d];
}
