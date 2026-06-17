import { ArrowLeft, ChevronDown, ChevronLeft, ChevronRight, ChevronUp, Lightbulb, RotateCcw, Shuffle, Volume2, VolumeX } from 'lucide-react';
import { motion, useAnimationControls } from 'motion/react';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { GridUI, GridVFX } from '../GridUI';
import { FoldButton } from '../FoldButton';
import { useFitCellSize } from '../useFitCellSize';
import { InstabilityOverlay } from './fx/CollapseVFX';
import { getSensoryProfile } from '../../lib/fx/sensoryProfile';
import { useAudio } from '../../lib/fx/useAudio';
import { BLOCK_SIZE } from '../../lib/constants';
import { calculateFold, cleanMerging, findClears, markClears, removeCleared } from '../../lib/gameLogic';
import {
  CollapseBoard,
  Difficulty,
  generateCollapseBoard,
  getDifficultyConfig,
  isWinState,
  makeSeed,
  nextHint,
  patternFromGrid,
  resolveFoldPure,
  validateSolvable,
} from '../../lib/collapseMode';
import { FoldDirection, GameGrid } from '../../lib/types';

interface CollapseGameProps {
  difficulty: Difficulty;
  onExit: () => void;
}

type Status = 'playing' | 'won' | 'stuck';
type Rank = 'S' | 'A' | 'B' | 'C';

const SOLVER_BUDGET = { maxDepth: 18, maxVisited: 120000 };

function computeRank(used: number, par: number): Rank {
  if (used <= par) return 'S';
  if (used <= par + 1) return 'A';
  if (used <= Math.ceil(par * 1.5)) return 'B';
  return 'C';
}

/** Count filled blocks on a grid (read-only; used only for audio/VFX decisions). */
function countFilled(grid: GameGrid): number {
  let n = 0;
  for (let r = 0; r < grid.length; r++) for (let c = 0; c < grid[r].length; c++) if (grid[r][c].filled) n++;
  return n;
}

export function CollapseGame({ difficulty, onExit }: CollapseGameProps) {
  const [seed, setSeed] = useState<number>(() => makeSeed());
  const [board, setBoard] = useState<CollapseBoard | null>(null);
  const [grid, setGrid] = useState<GameGrid>([]);
  const [foldingPhase, setFoldingPhase] = useState<FoldDirection | null>(null);
  const [foldsUsed, setFoldsUsed] = useState(0);
  const [status, setStatus] = useState<Status>('playing');
  const [rank, setRank] = useState<Rank | null>(null);
  const [hintDir, setHintDir] = useState<FoldDirection | null>(null);
  const [generating, setGenerating] = useState(true);

  // Refs for values read inside the async fold-resolution timeout chain.
  const boardRef = useRef<CollapseBoard | null>(null);
  const foldsUsedRef = useRef(0);
  const statusRef = useRef<Status>('playing');
  const gridRef = useRef<HTMLDivElement>(null);

  const config = getDifficultyConfig(difficulty);

  // ---- Audio-visual feedback (no game logic) ----
  const { audio, muted, toggleMute } = useAudio();
  const profile = useMemo(() => getSensoryProfile(difficulty), [difficulty]);
  const vfx: GridVFX = useMemo(() => ({ axisGlow: profile.axisGlow, mergeBurst: 1 }), [profile]);
  const shakeControls = useAnimationControls();
  // Cosmetic combo: counts consecutive folds that made progress. Drives audio
  // layering + nothing else — it never touches score, rank, or generation.
  const comboRef = useRef(0);
  const [combo, setCombo] = useState(0);
  const [hoverDir, setHoverDir] = useState<FoldDirection | null>(null);
  const [instability, setInstability] = useState(0);

  // Ghost preview of the hovered fold's result (read-only fold pipeline).
  const previewGrid = useMemo(() => {
    if (!hoverDir || foldingPhase || generating || status !== 'playing' || grid.length === 0) return null;
    return resolveFoldPure(grid, hoverDir);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hoverDir, grid, foldingPhase, generating, status]);

  const triggerShake = (amount: number) => {
    if (amount <= 0) return;
    void shakeControls.start({
      x: [0, -amount * 9, amount * 9, -amount * 5, amount * 4, 0],
      y: [0, amount * 4, -amount * 4, amount * 3, -amount * 2, 0],
      transition: { duration: 0.45, ease: 'easeOut' },
    });
  };

  // (Re)generate whenever the seed or difficulty changes.
  useEffect(() => {
    setGenerating(true);
    // Defer so the "Generating…" state paints before the (synchronous) solve.
    const t = setTimeout(() => {
      const next = generateCollapseBoard(difficulty, seed);
      boardRef.current = next;
      foldsUsedRef.current = 0;
      statusRef.current = 'playing';
      setBoard(next);
      setGrid(next.grid);
      setFoldsUsed(0);
      setStatus('playing');
      setRank(null);
      setHintDir(null);
      comboRef.current = 0;
      setCombo(0);
      setHoverDir(null);
      setInstability(0);
      setGenerating(false);
    }, 20);
    return () => clearTimeout(t);
  }, [seed, difficulty]);

  const finishWin = () => {
    statusRef.current = 'won';
    const par = boardRef.current?.par ?? 1;
    setRank(computeRank(foldsUsedRef.current, par));
    setStatus('won');
    audio.win(profile);
  };

  const finishStuck = () => {
    statusRef.current = 'stuck';
    setStatus('stuck');
    audio.lose(profile);
  };

  // Obstacle-free tiers (Easy/Normal) can never strand — the quad-parity
  // invariant holds, so the only outcome is the win. Obstacle tiers CAN be folded
  // into an unsolvable state (a block pinned with no reachable partner): if the
  // board isn't won and the solver finds no way to empty it, that's a loss.
  const checkOutcome = (g: GameGrid) => {
    if (isWinState(g)) {
      finishWin();
    } else if (config.obstacles > 0 && !validateSolvable(g, SOLVER_BUDGET)) {
      finishStuck();
    }
  };

  const runClears = (g: GameGrid) => {
    const { rows, cols } = findClears(g);
    if (rows.size + cols.size > 0) {
      setGrid(markClears(g, rows, cols));
      setTimeout(() => {
        setGrid((prev) => {
          const removed = removeCleared(prev);
          checkOutcome(removed);
          return removed;
        });
      }, 300);
    } else {
      checkOutcome(g);
    }
  };

  const resolveFold = () => {
    if (!foldingPhase) return;
    const dir = foldingPhase;
    const { newGrid, overlaps } = calculateFold(grid, dir);

    // Move-quality feedback (audio/VFX only — reads the resolved outcome, never
    // changes it). A fold that removes blocks (merges and/or completes a line) is
    // "good": satisfying pop chain + combo layering. A fold that only relocates
    // blocks is low-quality: muted/incomplete tone + a late instability shimmer,
    // and the cosmetic combo resets.
    const resolved = resolveFoldPure(grid, dir);
    const removed = countFilled(grid) - countFilled(resolved);
    if (removed > 0) {
      comboRef.current += 1;
      setCombo(comboRef.current);
      audio.merge(overlaps || 1, comboRef.current, profile);
      if (comboRef.current >= 2) audio.comboStep(comboRef.current, profile);
    } else {
      comboRef.current = 0;
      setCombo(0);
      audio.badMove(profile);
      setInstability((x) => x + 1);
    }
    // Expert/Insane: a delayed visual "settle" wobble after the flap lands.
    if (profile.settleDelayMs > 0) {
      void shakeControls.start({
        scale: [1, 1.012, 0.996, 1],
        transition: { delay: profile.settleDelayMs / 1000, duration: 0.4, ease: 'easeInOut' },
      });
    }

    setGrid(newGrid);
    setFoldingPhase(null);

    // Mirror Classic's choreography: clean merges (~flip duration), then clears.
    setTimeout(() => {
      setGrid((g) => {
        const cleaned = cleanMerging(g);
        setTimeout(() => runClears(cleaned), 50);
        return cleaned;
      });
    }, 400);
  };

  const startFold = (dir: FoldDirection) => {
    if (foldingPhase || generating || statusRef.current !== 'playing') return;
    // Skip folds that change nothing (e.g. an empty moving half) — no wasted count.
    if (patternFromGrid(resolveFoldPure(grid, dir)) === patternFromGrid(grid)) return;
    setHintDir(null);
    setHoverDir(null);
    foldsUsedRef.current += 1;
    setFoldsUsed(foldsUsedRef.current);
    setFoldingPhase(dir);
    audio.resume();
    audio.fold(profile);
    triggerShake(profile.shake);
  };

  const showHint = () => {
    if (foldingPhase || statusRef.current !== 'playing') return;
    setHintDir(nextHint(grid, SOLVER_BUDGET));
  };

  const newBoard = () => setSeed(makeSeed());

  // Replay rebuilds the identical board from the current seed. Since the seed
  // doesn't change, we bump a tick to re-run generation.
  const [replayTick, setReplayTick] = useState(0);
  const replay = () => setReplayTick((t) => t + 1);
  useEffect(() => {
    if (replayTick === 0) return;
    setGenerating(true);
    const t = setTimeout(() => {
      const next = generateCollapseBoard(difficulty, seed);
      boardRef.current = next;
      foldsUsedRef.current = 0;
      statusRef.current = 'playing';
      setBoard(next);
      setGrid(next.grid);
      setFoldsUsed(0);
      setStatus('playing');
      setRank(null);
      setHintDir(null);
      comboRef.current = 0;
      setCombo(0);
      setHoverDir(null);
      setInstability(0);
      setGenerating(false);
    }, 20);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [replayTick]);

  const canFold = status === 'playing' && !foldingPhase && !generating;
  // Fit the board (and its fold buttons) to the playfield at any screen size;
  // 8×8 caps at 40px cells, 32×32 shrinks to fit phones and landscape alike.
  const { ref: playRef, cell: cellSize } = useFitCellSize(board?.gridSize ?? 8, { maxCell: BLOCK_SIZE, gutter: 110 });
  const hint = (d: FoldDirection) =>
    hintDir === d ? 'ring-4 ring-emerald-400 ring-offset-1 ring-offset-[#f5f1e8]' : '';

  // Hover wiring for the fold preview + (Insane) hover atmosphere.
  const hoverProps = (d: FoldDirection) => ({
    onHoverStart: () => {
      if (canFold) {
        audio.resume();
        setHoverDir(d);
      }
    },
    onHoverEnd: () => setHoverDir((cur) => (cur === d ? null : cur)),
  });

  // Chromatic split + screen "pressure" applied to the board while hovering a
  // fold on Hard+ — purely visual, raises the cost of reading the board.
  const hovering = hoverDir !== null && canFold;
  const atmoStyle: React.CSSProperties = { transition: 'filter 0.15s ease, transform 0.2s ease' };
  if (hovering && profile.previewChroma > 0) {
    const o = profile.previewChroma * 2.4;
    atmoStyle.filter =
      `contrast(${1 + profile.previewChroma * 0.15}) ` +
      `drop-shadow(${o}px 0 0 rgba(255,40,40,${0.5 * profile.previewChroma})) ` +
      `drop-shadow(${-o}px 0 0 rgba(40,200,255,${0.5 * profile.previewChroma}))`;
  }
  if (hovering && profile.pressure > 0) {
    atmoStyle.transform = `scale(${1 + profile.pressure * 0.02})`;
  }

  return (
    <div className="min-h-[100svh] bg-[#f5f1e8] font-sans text-stone-800 flex flex-col items-center py-4 sm:py-6 px-4 touch-none select-none overflow-hidden">
      <div className="w-full max-w-sm mb-3 sm:mb-4">
        <button
          onClick={onExit}
          className="mb-2 flex items-center gap-1 text-sm font-bold text-stone-500 hover:text-stone-800 transition-colors"
        >
          <ArrowLeft size={16} /> Difficulty
        </button>
        <div className="flex items-center justify-between gap-3">
          <h1 className="text-3xl font-black tracking-tighter text-stone-800">Collapse · {config.label}</h1>
          <button
            onClick={toggleMute}
            aria-label={muted ? 'Unmute' : 'Mute'}
            className="shrink-0 text-stone-400 hover:text-stone-700 active:scale-90 transition-all p-1"
          >
            {muted ? <VolumeX size={22} /> : <Volume2 size={22} />}
          </button>
        </div>
        <p className="text-sm font-medium text-stone-500">Fold the board until it's empty.</p>
      </div>

      <div className="w-full max-w-sm mb-4 sm:mb-6 flex justify-between items-center bg-white p-3 rounded-xl shadow-sm border border-stone-200">
        <div>
          <div className="text-xs uppercase tracking-wider font-bold text-stone-400">Folds</div>
          <div className="text-2xl font-black leading-none">{foldsUsed}</div>
        </div>
        <div className="flex flex-col items-end">
          <div className="text-xs uppercase tracking-wider font-bold text-stone-400">Par</div>
          <div className="text-2xl font-black leading-none">{board?.par ?? '–'}</div>
        </div>
      </div>

      <div ref={playRef} className="flex-1 min-h-0 w-full max-w-sm flex flex-col items-center justify-center relative">
        {generating || !board ? (
          <div className="text-stone-400 font-bold animate-pulse py-20">Generating board…</div>
        ) : (
          <motion.div className="relative" animate={shakeControls}>
            <FoldButton dir="tb" show={canFold} onClick={() => startFold('tb')} {...hoverProps('tb')} className={`absolute -top-12 left-1/2 -translate-x-1/2 ${hint('tb')}`}>
              <ChevronDown strokeWidth={3} />
            </FoldButton>
            <FoldButton dir="bt" show={canFold} onClick={() => startFold('bt')} {...hoverProps('bt')} className={`absolute -bottom-12 left-1/2 -translate-x-1/2 ${hint('bt')}`}>
              <ChevronUp strokeWidth={3} />
            </FoldButton>
            <FoldButton dir="lr" show={canFold} onClick={() => startFold('lr')} {...hoverProps('lr')} className={`absolute -left-12 top-1/2 -translate-y-1/2 ${hint('lr')}`}>
              <ChevronRight strokeWidth={3} />
            </FoldButton>
            <FoldButton dir="rl" show={canFold} onClick={() => startFold('rl')} {...hoverProps('rl')} className={`absolute -right-12 top-1/2 -translate-y-1/2 ${hint('rl')}`}>
              <ChevronLeft strokeWidth={3} />
            </FoldButton>

            <div className="relative" style={atmoStyle}>
              <GridUI
                grid={grid}
                gridRef={gridRef}
                preview={null}
                foldingPhase={foldingPhase}
                onFoldComplete={resolveFold}
                cellSize={cellSize}
                vfx={vfx}
                previewGrid={previewGrid}
                previewDir={hoverDir}
                previewNoise={profile.previewNoise}
                previewChroma={profile.previewChroma}
              />
              <InstabilityOverlay trigger={instability} />
            </div>
          </motion.div>
        )}
      </div>

      {/* Controls */}
      <div className="w-full max-w-sm mt-auto flex items-center justify-center gap-2 sm:gap-3 pt-4 sm:pt-6">
        <button
          onClick={showHint}
          disabled={!canFold}
          className="flex-1 bg-white border border-stone-200 text-stone-700 px-4 py-3 rounded-xl flex items-center justify-center gap-2 font-bold hover:border-stone-300 disabled:opacity-40 active:scale-95 transition-all"
        >
          <Lightbulb size={18} /> Hint
        </button>
        <button
          onClick={newBoard}
          className="flex-1 bg-white border border-stone-200 text-stone-700 px-4 py-3 rounded-xl flex items-center justify-center gap-2 font-bold hover:border-stone-300 active:scale-95 transition-all"
        >
          <Shuffle size={18} /> New
        </button>
        <button
          onClick={replay}
          className="flex-1 bg-white border border-stone-200 text-stone-700 px-4 py-3 rounded-xl flex items-center justify-center gap-2 font-bold hover:border-stone-300 active:scale-95 transition-all"
        >
          <RotateCcw size={18} /> Replay
        </button>
      </div>

      {board && <CollapseDebugOverlay board={board} foldsUsed={foldsUsed} grid={grid} />}

      {status === 'won' && board && (
        <div className="absolute inset-0 bg-[#f5f1e8]/85 backdrop-blur-sm z-50 flex flex-col items-center justify-center p-6 text-center">
          <div className="text-7xl font-black mb-1 text-emerald-500 drop-shadow-sm">{rank}</div>
          <h2 className="text-3xl font-black mb-2 text-stone-800">Board Cleared!</h2>
          <p className="text-lg text-stone-600 mb-1 font-medium">
            {foldsUsed} fold{foldsUsed === 1 ? '' : 's'} · par {board.par}
          </p>
          <p className="text-sm text-stone-400 mb-8 font-semibold">
            {rank === 'S' ? 'Perfect efficiency.' : rank === 'A' ? 'Excellent.' : rank === 'B' ? 'Solid.' : 'Cleared — try for fewer folds.'}
          </p>
          <div className="flex flex-col gap-3 w-full max-w-[220px]">
            <button
              onClick={newBoard}
              className="bg-zinc-800 text-white px-8 py-4 rounded-xl flex items-center justify-center gap-2 font-bold text-lg hover:bg-black active:scale-95 transition-all shadow-xl"
            >
              <Shuffle size={20} /> New Board
            </button>
            <button
              onClick={replay}
              className="bg-white border border-stone-300 text-stone-700 px-8 py-3 rounded-xl flex items-center justify-center gap-2 font-bold hover:border-stone-400 active:scale-95 transition-all"
            >
              <RotateCcw size={18} /> Replay
            </button>
            <button
              onClick={onExit}
              className="text-stone-500 font-bold py-2 hover:text-stone-800 transition-colors"
            >
              Change Difficulty
            </button>
          </div>
        </div>
      )}

      {status === 'stuck' && board && (
        <div className="absolute inset-0 bg-[#f5f1e8]/85 backdrop-blur-sm z-50 flex flex-col items-center justify-center p-6 text-center">
          <div className="text-6xl font-black mb-2 text-rose-500 drop-shadow-sm">✕</div>
          <h2 className="text-3xl font-black mb-2 text-stone-800">Stuck!</h2>
          <p className="text-lg text-stone-600 mb-1 font-medium">
            A block is stranded behind an obstacle — no fold can clear the board.
          </p>
          <p className="text-sm text-stone-400 mb-8 font-semibold">Replay and try a different fold order.</p>
          <div className="flex flex-col gap-3 w-full max-w-[220px]">
            <button
              onClick={replay}
              className="bg-zinc-800 text-white px-8 py-4 rounded-xl flex items-center justify-center gap-2 font-bold text-lg hover:bg-black active:scale-95 transition-all shadow-xl"
            >
              <RotateCcw size={20} /> Replay
            </button>
            <button
              onClick={newBoard}
              className="bg-white border border-stone-300 text-stone-700 px-8 py-3 rounded-xl flex items-center justify-center gap-2 font-bold hover:border-stone-400 active:scale-95 transition-all"
            >
              <Shuffle size={18} /> New Board
            </button>
            <button
              onClick={onExit}
              className="text-stone-500 font-bold py-2 hover:text-stone-800 transition-colors"
            >
              Change Difficulty
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

// Dev-only overlay: confirms the witness/par and that the board is still solvable.
// Tree-shaken from production builds via `import.meta.env.DEV`.
function CollapseDebugOverlay({ board, foldsUsed, grid }: { board: CollapseBoard; foldsUsed: number; grid: GameGrid }) {
  if (!import.meta.env.DEV) return null;
  const solvable = grid.length ? validateSolvable(grid, SOLVER_BUDGET) : true;
  return (
    <div className="fixed top-2 left-2 z-[100] bg-black/80 text-white text-[11px] font-mono px-3 py-2 rounded-lg pointer-events-none leading-relaxed shadow-lg max-w-[180px]">
      <div className="font-bold text-emerald-300 mb-1">Collapse · dev only</div>
      <div>Seed: {board.seed}</div>
      <div>Par: {board.par}</div>
      <div>Used: {foldsUsed}</div>
      <div>Solvable now: {solvable ? 'yes' : 'NO'}</div>
      <div className="break-all">Witness: {board.solution.join(' ')}</div>
    </div>
  );
}
