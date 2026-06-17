import { AnimatePresence, motion } from 'motion/react';
import React, { useMemo } from 'react';
import { FoldDirection, GameGrid } from '../../../lib/types';
import { foldMirror, isMovingHalf } from '../../../lib/gameLogic';

// ---------------------------------------------------------------------------
// Collapse-mode VFX. Every component here is PRESENTATIONAL — it renders from
// props and animates with `motion`. None of it reads or mutates game logic, the
// solver, or the generator. The predicted-result grids it draws are computed by
// the caller (CollapseGame) using the existing read-only fold pipeline.
// ---------------------------------------------------------------------------

interface FoldPreviewGhostProps {
  /** The board AFTER the hovered fold resolves (computed by the caller). */
  previewGrid: GameGrid;
  /** The board BEFORE the fold — used to tell "moved" cells from "stayed" cells. */
  baseGrid: GameGrid;
  direction: FoldDirection;
  cellSize: number;
  /** 0–1 jitter/flicker that makes the preview deliberately less reliable (Hard+). */
  noise: number;
  /** 0–1 chromatic split on the ghost (Hard+). */
  chroma: number;
}

/**
 * A translucent "ghost" of the fold result, overlaid on the board on hover.
 *
 * On Easy/Normal (noise = 0) it's a clean, trustworthy projection. On Hard+ the
 * `noise` flickers cells and jitters them slightly, and `chroma` adds RGB
 * fringing — so the preview is suggestive but not fully reliable, which raises
 * the decision weight without changing the actual deterministic outcome.
 */
export function FoldPreviewGhost({ previewGrid, baseGrid, direction, cellSize, noise, chroma }: FoldPreviewGhostProps) {
  const n = previewGrid.length;

  // Per-cell static noise, computed once per hover (keyed by direction via the
  // component remounting). Two parts: an opacity floor and a small pixel jitter.
  const jitter = useMemo(() => {
    const out: { dx: number; dy: number; op: number }[] = [];
    const amt = noise;
    for (let i = 0; i < n * n; i++) {
      out.push({
        dx: (Math.random() * 2 - 1) * amt * 3,
        dy: (Math.random() * 2 - 1) * amt * 3,
        op: 1 - Math.random() * amt * 0.7,
      });
    }
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [direction, n, noise]);

  const chromaShadow =
    chroma > 0
      ? `${1.5 * chroma * 3}px 0 0 rgba(255,40,40,${0.5 * chroma}), ${-1.5 * chroma * 3}px 0 0 rgba(40,200,255,${0.5 * chroma})`
      : undefined;

  return (
    <motion.div
      className="absolute inset-0 pointer-events-none z-30"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.12 }}
    >
      {previewGrid.map((row, r) =>
        row.map((cell, c) => {
          if (!cell.filled || cell.isHole) return null;
          const j = jitter[r * n + c];
          // A cell that was already filled here and isn't in the moving half is
          // "static"; freshly-arrived cells get a brighter outline.
          const wasHere = baseGrid[r]?.[c]?.filled && !isMovingHalf(direction, r, c, n);
          return (
            <motion.div
              key={`ghost-${cell.id}`}
              className={`absolute rounded-sm ${cell.color ?? 'bg-stone-400'}`}
              style={{
                width: cellSize - 4,
                height: cellSize - 4,
                left: c * cellSize + 2 + j.dx,
                top: r * cellSize + 2 + j.dy,
                opacity: (wasHere ? 0.28 : 0.42) * j.op,
                boxShadow: chromaShadow,
                outline: wasHere ? 'none' : '1px dashed rgba(255,255,255,0.6)',
              }}
              animate={
                noise > 0
                  ? { opacity: [(wasHere ? 0.28 : 0.42) * j.op, (wasHere ? 0.12 : 0.2) * j.op, (wasHere ? 0.28 : 0.42) * j.op] }
                  : undefined
              }
              transition={noise > 0 ? { duration: 0.35 + Math.random() * 0.5, repeat: Infinity, ease: 'easeInOut' } : undefined}
            />
          );
        }),
      )}
    </motion.div>
  );
}

interface AxisGlowProps {
  direction: FoldDirection;
  n: number;
  cellSize: number;
  /** 0–1 glow strength (from the sensory profile). */
  intensity: number;
  /** 'hover' = soft steady cue; 'folding' = brighter active pulse. */
  phase: 'hover' | 'folding';
}

/** A glowing line on the center fold axis the hovered/active fold pivots around. */
export function AxisGlow({ direction, n, cellSize, intensity, phase }: AxisGlowProps) {
  if (intensity <= 0) return null;
  const vertical = direction === 'lr' || direction === 'rl';
  const mid = (n / 2) * cellSize;
  const thickness = 2 + intensity * 3;
  const glow = 6 + intensity * 18;
  const color = phase === 'folding' ? 'rgba(251,191,36,0.95)' : 'rgba(251,191,36,0.6)';
  return (
    <motion.div
      className="absolute pointer-events-none z-[25] rounded-full"
      style={{
        background: color,
        boxShadow: `0 0 ${glow}px ${glow / 2}px ${color}`,
        ...(vertical
          ? { left: mid - thickness / 2, top: 0, width: thickness, height: n * cellSize }
          : { top: mid - thickness / 2, left: 0, height: thickness, width: n * cellSize }),
      }}
      initial={{ opacity: 0 }}
      animate={
        phase === 'folding'
          ? { opacity: [0, 1, 0.4], scaleY: vertical ? [1, 1.05, 1] : 1 }
          : { opacity: [0.35, 0.7, 0.35] }
      }
      transition={
        phase === 'folding'
          ? { duration: 0.5, ease: 'easeInOut' }
          : { duration: 1.1, repeat: Infinity, ease: 'easeInOut' }
      }
    />
  );
}

interface MergeBurstProps {
  cellSize: number;
  /** 0–1 — scales particle count and reach (multi-overlap folds burst harder). */
  intensity: number;
  colorClass?: string;
}

/** A one-shot particle burst + compression pulse fired at a merging cell. */
export function MergeBurst({ cellSize, intensity, colorClass }: MergeBurstProps) {
  const particles = useMemo(() => {
    const count = Math.round(5 + intensity * 9);
    return Array.from({ length: count }, (_, i) => {
      const a = (i / count) * Math.PI * 2 + Math.random();
      const dist = cellSize * (0.5 + Math.random() * (0.6 + intensity));
      return { x: Math.cos(a) * dist, y: Math.sin(a) * dist, s: 2 + Math.random() * 3 };
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cellSize, intensity]);

  return (
    <div className="absolute inset-0 pointer-events-none z-40 flex items-center justify-center">
      {/* compression pulse ring */}
      <motion.div
        className="absolute rounded-full border-2 border-white"
        style={{ width: cellSize, height: cellSize }}
        initial={{ scale: 0.3, opacity: 0.9 }}
        animate={{ scale: 1.6 + intensity, opacity: 0 }}
        transition={{ duration: 0.4, ease: 'easeOut' }}
      />
      {/* color-blend flash */}
      <motion.div
        className={`absolute rounded-sm ${colorClass ?? 'bg-white'}`}
        style={{ width: cellSize - 4, height: cellSize - 4 }}
        initial={{ scale: 1, opacity: 0.7 }}
        animate={{ scale: 1.5, opacity: 0 }}
        transition={{ duration: 0.3, ease: 'easeOut' }}
      />
      {/* sparks */}
      {particles.map((p, i) => (
        <motion.div
          key={i}
          className="absolute rounded-full bg-white"
          style={{ width: p.s, height: p.s }}
          initial={{ x: 0, y: 0, opacity: 1 }}
          animate={{ x: p.x, y: p.y, opacity: 0 }}
          transition={{ duration: 0.35 + Math.random() * 0.2, ease: 'easeOut' }}
        />
      ))}
    </div>
  );
}

interface InstabilityOverlayProps {
  /** Bump this number to (re)play the instability fade once. 0 = nothing. */
  trigger: number;
}

/**
 * False-stability cue: after a suboptimal/no-progress fold the board first looks
 * fine, then a subtle reddish "instability" shimmer fades in and out — a late,
 * easily-missed tell that the move wasn't great. Logic is unaffected.
 */
export function InstabilityOverlay({ trigger }: InstabilityOverlayProps) {
  return (
    <AnimatePresence>
      {trigger > 0 && (
        <motion.div
          key={trigger}
          className="absolute inset-0 pointer-events-none z-[45] rounded-md"
          style={{
            background: 'radial-gradient(circle at center, rgba(244,63,94,0) 40%, rgba(244,63,94,0.18) 100%)',
            mixBlendMode: 'multiply',
          }}
          initial={{ opacity: 0 }}
          animate={{ opacity: [0, 1, 0.6, 0] }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.9, ease: 'easeInOut', times: [0, 0.3, 0.6, 1] }}
        />
      )}
    </AnimatePresence>
  );
}
