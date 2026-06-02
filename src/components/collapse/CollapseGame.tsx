import { ArrowLeft, ChevronDown, ChevronLeft, ChevronRight, ChevronUp, Lightbulb, RotateCcw, Shuffle } from 'lucide-react';
import { motion } from 'motion/react';
import React, { useEffect, useRef, useState } from 'react';
import { GridUI } from '../GridUI';
import { FoldButton } from '../FoldButton';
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

type Status = 'playing' | 'won' | 'lost';
type Rank = 'S' | 'A' | 'B' | 'C';

const SOLVER_BUDGET = { maxDepth: 18, maxVisited: 120000 };

function computeRank(used: number, par: number): Rank {
  if (used <= par) return 'S';
  if (used <= par + 1) return 'A';
  if (used <= Math.ceil(par * 1.5)) return 'B';
  return 'C';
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
      setGenerating(false);
    }, 20);
    return () => clearTimeout(t);
  }, [seed, difficulty]);

  const finishWin = () => {
    statusRef.current = 'won';
    const par = boardRef.current?.par ?? 1;
    setRank(computeRank(foldsUsedRef.current, par));
    setStatus('won');
  };

  const checkOutcome = (g: GameGrid) => {
    if (isWinState(g)) {
      finishWin();
      return;
    }
    const budget = boardRef.current?.foldBudget ?? Infinity;
    if (foldsUsedRef.current >= budget) {
      statusRef.current = 'lost';
      setStatus('lost');
      return;
    }
    // Dead-state detection: no fold sequence can still empty the board.
    if (!validateSolvable(g, SOLVER_BUDGET)) {
      statusRef.current = 'lost';
      setStatus('lost');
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
    const { newGrid } = calculateFold(grid, dir);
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
    foldsUsedRef.current += 1;
    setFoldsUsed(foldsUsedRef.current);
    setFoldingPhase(dir);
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
      setGenerating(false);
    }, 20);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [replayTick]);

  const canFold = status === 'playing' && !foldingPhase && !generating;
  const hint = (d: FoldDirection) =>
    hintDir === d ? 'ring-4 ring-emerald-400 ring-offset-1 ring-offset-[#f5f1e8]' : '';

  return (
    <div className="min-h-screen bg-[#f5f1e8] font-sans text-stone-800 flex flex-col items-center py-6 px-4 touch-none select-none overflow-hidden">
      <div className="w-full max-w-sm mb-4">
        <button
          onClick={onExit}
          className="mb-2 flex items-center gap-1 text-sm font-bold text-stone-500 hover:text-stone-800 transition-colors"
        >
          <ArrowLeft size={16} /> Difficulty
        </button>
        <h1 className="text-3xl font-black tracking-tighter text-stone-800">Collapse · {config.label}</h1>
        <p className="text-sm font-medium text-stone-500">Fold the board until it's empty.</p>
      </div>

      <div className="w-full max-w-sm mb-6 flex justify-between items-center bg-white p-3 rounded-xl shadow-sm border border-stone-200">
        <div>
          <div className="text-xs uppercase tracking-wider font-bold text-stone-400">Folds</div>
          <div className="text-2xl font-black leading-none">
            {foldsUsed}
            <span className="text-base text-stone-400 font-bold"> / {board?.foldBudget ?? '–'}</span>
          </div>
        </div>
        <div className="flex flex-col items-end">
          <div className="text-xs uppercase tracking-wider font-bold text-stone-400">Par</div>
          <div className="text-2xl font-black leading-none">{board?.par ?? '–'}</div>
        </div>
      </div>

      <div className="flex-1 w-full max-w-sm flex flex-col items-center justify-center relative">
        {generating || !board ? (
          <div className="text-stone-400 font-bold animate-pulse py-20">Generating board…</div>
        ) : (
          <div className="relative">
            <FoldButton dir="tb" show={canFold} onClick={() => startFold('tb')} className={`absolute -top-12 left-1/2 -translate-x-1/2 ${hint('tb')}`}>
              <ChevronDown strokeWidth={3} />
            </FoldButton>
            <FoldButton dir="bt" show={canFold} onClick={() => startFold('bt')} className={`absolute -bottom-12 left-1/2 -translate-x-1/2 ${hint('bt')}`}>
              <ChevronUp strokeWidth={3} />
            </FoldButton>
            <FoldButton dir="lr" show={canFold} onClick={() => startFold('lr')} className={`absolute -left-12 top-1/2 -translate-y-1/2 ${hint('lr')}`}>
              <ChevronRight strokeWidth={3} />
            </FoldButton>
            <FoldButton dir="rl" show={canFold} onClick={() => startFold('rl')} className={`absolute -right-12 top-1/2 -translate-y-1/2 ${hint('rl')}`}>
              <ChevronLeft strokeWidth={3} />
            </FoldButton>

            <GridUI grid={grid} gridRef={gridRef} preview={null} foldingPhase={foldingPhase} onFoldComplete={resolveFold} />
          </div>
        )}
      </div>

      {/* Controls */}
      <div className="w-full max-w-sm mt-auto flex items-center justify-center gap-3 pt-6">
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

      {(status === 'won' || status === 'lost') && board && (
        <div className="absolute inset-0 bg-[#f5f1e8]/85 backdrop-blur-sm z-50 flex flex-col items-center justify-center p-6 text-center">
          {status === 'won' ? (
            <>
              <div className="text-7xl font-black mb-1 text-emerald-500 drop-shadow-sm">{rank}</div>
              <h2 className="text-3xl font-black mb-2 text-stone-800">Board Cleared!</h2>
              <p className="text-lg text-stone-600 mb-1 font-medium">
                {foldsUsed} fold{foldsUsed === 1 ? '' : 's'} · par {board.par}
              </p>
              <p className="text-sm text-stone-400 mb-8 font-semibold">
                {rank === 'S' ? 'Perfect efficiency.' : rank === 'A' ? 'Excellent.' : rank === 'B' ? 'Solid.' : 'Cleared — try for fewer folds.'}
              </p>
            </>
          ) : (
            <>
              <h2 className="text-4xl font-black mb-2 text-stone-800">No Way Out</h2>
              <p className="text-lg text-stone-600 mb-8 font-medium">
                {foldsUsed >= board.foldBudget ? 'Out of folds.' : 'This board can no longer be emptied.'}
              </p>
            </>
          )}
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
      <div>Par: {board.par} · budget {board.foldBudget}</div>
      <div>Used: {foldsUsed}</div>
      <div>Solvable now: {solvable ? 'yes' : 'NO'}</div>
      <div className="break-all">Witness: {board.solution.join(' ')}</div>
    </div>
  );
}
