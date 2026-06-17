import { ArrowLeft, ChevronDown, ChevronLeft, ChevronRight, ChevronUp, RotateCcw } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import React, { useEffect, useRef, useState } from 'react';
import { GridUI } from './GridUI';
import { Piece } from './Piece';
import { FoldButton } from './FoldButton';
import { useFitCellSize } from './useFitCellSize';
import { BLOCK_SIZE, ENERGY_START, GRID_SIZE, MAX_ENERGY } from '../lib/constants';
import {
  calculateFold,
  canPlacePiece,
  cleanMerging,
  createEmptyGrid,
  findClears,
  hasPossibleMoves,
  markClears,
  placePiece,
  removeCleared,
} from '../lib/gameLogic';
import { DifficultyManager } from '../lib/DifficultyManager';
import { FoldDirection, GameGrid, PieceData, PieceShape } from '../lib/types';

interface ClassicGameProps {
  onExit?: () => void;
}

export function ClassicGame({ onExit }: ClassicGameProps) {
  const [grid, setGrid] = useState<GameGrid>(createEmptyGrid());
  const [pieces, setPieces] = useState<PieceData[]>([]);
  const [score, setScore] = useState(0);
  const [combo, setCombo] = useState(0);
  const [energy, setEnergy] = useState(ENERGY_START);
  const [gameOver, setGameOver] = useState(false);
  const [foldingPhase, setFoldingPhase] = useState<FoldDirection | null>(null);

  const [preview, setPreview] = useState<{ row: number; col: number; shape: PieceShape; color: string } | null>(null);

  const gridRef = useRef<HTMLDivElement>(null);

  // Responsive board: fit the 8×8 grid (and its fold buttons) to the playfield.
  const { ref: playRef, cell: cellSize } = useFitCellSize(GRID_SIZE, { maxCell: BLOCK_SIZE, gutter: 110 });

  // Hidden Dynamic Difficulty Adjustment engine — persists across renders.
  const ddaRef = useRef<DifficultyManager>(new DifficultyManager());

  // Initialize
  useEffect(() => {
    setPieces(ddaRef.current.generatePieces(grid));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Check Game Over
  useEffect(() => {
    if (pieces.length > 0 && !foldingPhase) {
      if (!hasPossibleMoves(grid, pieces) && energy === 0) {
        setGameOver(true);
      }
    }
  }, [grid, pieces, energy, foldingPhase]);

  const handleDragMove = (x: number, y: number, shape: PieceShape, color: string) => {
    if (!gridRef.current) return;
    const gRect = gridRef.current.getBoundingClientRect();
    const cell = gRect.width / grid.length || BLOCK_SIZE;

    const col = Math.round((x - gRect.left) / cell);
    const row = Math.round((y - gRect.top) / cell);

    if (canPlacePiece(grid, shape, row, col)) {
      if (!preview || preview.row !== row || preview.col !== col) {
        setPreview({ row, col, shape, color });
      }
    } else {
      setPreview(null);
    }
  };

  // Animates clears for a grid that has already been committed to state.
  // Energy reward is routed through the DDA energy economy. Returns lines cleared.
  const executeLineClears = (currentGrid: GameGrid, currentCombo: number) => {
    const { rows, cols } = findClears(currentGrid);
    const linesCleared = rows.size + cols.size;

    if (linesCleared > 0) {
      // Mark as clearing for animation
      const markedGrid = markClears(currentGrid, rows, cols);
      setGrid(markedGrid);

      // Give points and (adaptive) energy immediately
      const energyGain = ddaRef.current.getAdaptiveEnergyReward(linesCleared);
      setScore((s) => s + linesCleared * 100 * (currentCombo + 1));
      setEnergy((e) => Math.min(MAX_ENERGY, e + energyGain));
      setCombo(currentCombo + 1);

      // Remove blocks after 300ms
      setTimeout(() => {
        setGrid((g) => removeCleared(g));
      }, 300);

      return linesCleared;
    } else {
      setCombo(0);
      return 0;
    }
  };

  const handleDrop = (piece: PieceData, x: number, y: number) => {
    setPreview(null);
    if (!gridRef.current) return;

    const gRect = gridRef.current.getBoundingClientRect();
    const cell = gRect.width / grid.length || BLOCK_SIZE;
    const col = Math.round((x - gRect.left) / cell);
    const row = Math.round((y - gRect.top) / cell);

    if (!canPlacePiece(grid, piece.shape, row, col)) return;

    const gridBefore = grid;
    const piecesBefore = pieces;

    // Place piece
    const placed = placePiece(grid, piece, row, col);

    // Resolve clears for scoring/energy and to know the post-move board state.
    const { rows, cols } = findClears(placed);
    const linesCleared = rows.size + cols.size;
    const resolvedGrid =
      linesCleared > 0 ? removeCleared(markClears(placed, rows, cols)) : placed;

    setGrid(placed);
    setScore((s) => s + 10);

    let energyAfter = energy;
    const newCombo = linesCleared > 0 ? combo + 1 : 0;

    if (linesCleared > 0) {
      const markedGrid = markClears(placed, rows, cols);
      setGrid(markedGrid);
      const energyGain = ddaRef.current.getAdaptiveEnergyReward(linesCleared);
      energyAfter = Math.min(MAX_ENERGY, energy + energyGain);
      setScore((s) => s + linesCleared * 100 * (combo + 1));
      setEnergy(energyAfter);
      setCombo(newCombo);
      setTimeout(() => setGrid((g) => removeCleared(g)), 300);
    } else {
      setCombo(0);
    }

    // Remove from tray (refilling via the difficulty-aware generator)
    const remaining = pieces.filter((p) => p.id !== piece.id);
    if (remaining.length === 0) {
      energyAfter = Math.min(MAX_ENERGY, energyAfter + 1);
      setEnergy(energyAfter);
      setPieces(ddaRef.current.generatePieces(resolvedGrid));
    } else {
      setPieces(remaining);
    }

    ddaRef.current.recordMove({
      kind: 'place',
      gridBefore,
      gridAfter: resolvedGrid,
      piecesBefore,
      linesCleared,
      overlaps: 0,
      combo: newCombo,
      energy: energyAfter,
    });
  };

  const startFold = (direction: FoldDirection) => {
    if (energy <= 0 || foldingPhase) return;
    setEnergy((e) => e - 1);
    setFoldingPhase(direction);
  };

  const resolveFold = () => {
    if (!foldingPhase) return;

    const gridBefore = grid;
    const piecesBefore = pieces;
    const { newGrid, overlaps } = calculateFold(grid, foldingPhase);
    setGrid(newGrid);
    setFoldingPhase(null);

    const comboAfter = overlaps > 0 ? combo + 1 : combo;

    // Give points for overlap clears
    if (overlaps > 0) {
      setScore((s) => s + overlaps * 50 * (combo + 1));
      setCombo(comboAfter);
    }

    // Clean merging animation states after 400ms, then check for newly formed lines!
    setTimeout(() => {
      setGrid((g) => {
        const cleanedGrid = cleanMerging(g);
        // After cleaning merges, lines might have perfectly formed!
        setTimeout(() => executeLineClears(cleanedGrid, comboAfter), 50);
        return cleanedGrid;
      });
    }, 400);

    // Record the fold for difficulty analysis using a logically-resolved board
    // (fold applied, merges cleaned, and any resulting lines removed).
    const cleanedLogical = cleanMerging(newGrid);
    const { rows, cols } = findClears(cleanedLogical);
    const foldLines = rows.size + cols.size;
    const resolvedGrid =
      foldLines > 0 ? removeCleared(markClears(cleanedLogical, rows, cols)) : cleanedLogical;

    ddaRef.current.recordMove({
      kind: 'fold',
      gridBefore,
      gridAfter: resolvedGrid,
      piecesBefore,
      linesCleared: foldLines,
      overlaps,
      combo: comboAfter,
      energy,
    });
  };

  const restart = () => {
    ddaRef.current.reset();
    const fresh = createEmptyGrid();
    setGrid(fresh);
    setPieces(ddaRef.current.generatePieces(fresh));
    setScore(0);
    setCombo(0);
    setEnergy(ENERGY_START);
    setGameOver(false);
  };

  return (
    <div className="min-h-[100svh] bg-[#f5f1e8] font-sans text-stone-800 flex flex-col items-center py-4 sm:py-6 px-4 touch-none select-none overflow-hidden">

      <div className="w-full max-w-sm mb-3 sm:mb-4">
        {onExit && (
          <button
            onClick={onExit}
            className="mb-2 flex items-center gap-1 text-sm font-bold text-stone-500 hover:text-stone-800 transition-colors"
          >
            <ArrowLeft size={16} /> Menu
          </button>
        )}
        <h1 className="text-3xl font-black tracking-tighter text-stone-800">Fold Puzzle</h1>
        <p className="text-sm font-medium text-stone-500 mb-2">Place, clear, and fold the board.</p>
      </div>

      <div className="w-full max-w-sm mb-4 sm:mb-6 flex justify-between items-center bg-white p-3 rounded-xl shadow-sm border border-stone-200">
        <div>
          <div className="text-xs uppercase tracking-wider font-bold text-stone-400">Score</div>
          <div className="text-2xl font-black leading-none">{score}</div>
        </div>
        <div className="flex flex-col items-end">
          <div className="text-xs uppercase tracking-wider font-bold text-stone-400">Energy</div>
          <div className="flex gap-1 mt-1">
            {Array.from({ length: MAX_ENERGY }).map((_, i) => (
              <div
                key={i}
                className={`w-3 h-4 rounded-sm transition-colors ${i < energy ? 'bg-amber-400 shadow-sm' : 'bg-stone-200'}`}
              />
            ))}
          </div>
        </div>
      </div>

      <div ref={playRef} className="flex-1 min-h-0 w-full max-w-sm flex flex-col items-center justify-center relative">
        <div className="relative">

          {/* FOLD BUTTONS */}
          <FoldButton
            dir="tb"
            show={energy > 0 && !foldingPhase}
            onClick={() => startFold('tb')}
            className="absolute -top-12 left-1/2 -translate-x-1/2"
          >
            <ChevronDown strokeWidth={3} />
          </FoldButton>

          <FoldButton
            dir="bt"
            show={energy > 0 && !foldingPhase}
            onClick={() => startFold('bt')}
            className="absolute -bottom-12 left-1/2 -translate-x-1/2"
          >
            <ChevronUp strokeWidth={3} />
          </FoldButton>

          <FoldButton
            dir="lr"
            show={energy > 0 && !foldingPhase}
            onClick={() => startFold('lr')}
            className="absolute -left-12 top-1/2 -translate-y-1/2"
          >
            <ChevronRight strokeWidth={3} />
          </FoldButton>

          <FoldButton
            dir="rl"
            show={energy > 0 && !foldingPhase}
            onClick={() => startFold('rl')}
            className="absolute -right-12 top-1/2 -translate-y-1/2"
          >
            <ChevronLeft strokeWidth={3} />
          </FoldButton>

          {/* GAME BOARD */}
          <GridUI
            grid={grid}
            gridRef={gridRef}
            preview={preview}
            foldingPhase={foldingPhase}
            onFoldComplete={resolveFold}
            cellSize={cellSize}
          />
        </div>
      </div>

      {combo > 1 && (
        <motion.div
          initial={{ scale: 0.5, opacity: 0 }}
          animate={{ scale: 1, opacity: 1 }}
          exit={{ scale: 1.5, opacity: 0 }}
          className="absolute top-1/4 right-8 font-black text-amber-500 text-3xl rotate-12 z-50 pointer-events-none drop-shadow-md"
        >
          {combo}x Combo!
        </motion.div>
      )}

      {/* DEV-ONLY: live DDA telemetry (stripped from production builds) */}
      <DebugOverlay dda={ddaRef.current} score={score} pieces={pieces} foldingPhase={foldingPhase} />

      {/* PIECE TRAY */}
      <div className="w-full max-w-sm h-28 sm:h-32 mt-auto bg-stone-200/50 rounded-xl border border-stone-300 p-3 sm:p-4 flex items-center justify-center gap-4 sm:gap-6">
        <AnimatePresence>
          {pieces.map((piece) => (
            <motion.div
              key={piece.id}
              initial={{ scale: 0, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0, opacity: 0 }}
              layout
            >
              <Piece
                piece={piece}
                cellSize={cellSize}
                isDraggable={!foldingPhase && !gameOver}
                onDragStart={() => setPreview(null)}
                onDragMove={(x, y) => handleDragMove(x, y, piece.shape, piece.color)}
                onDrop={handleDrop}
              />
            </motion.div>
          ))}
        </AnimatePresence>
      </div>

      {gameOver && (
        <div className="absolute inset-0 bg-[#f5f1e8]/80 backdrop-blur-sm z-50 flex flex-col items-center justify-center p-6 text-center">
          <h2 className="text-4xl font-black mb-2 text-stone-800">Game Over</h2>
          <p className="text-lg text-stone-600 mb-8 font-medium">No moves left and out of fold energy!</p>
          <div className="text-3xl font-bold mb-8">Score: {score}</div>
          <button
            onClick={restart}
            className="bg-zinc-800 text-white px-8 py-4 rounded-xl flex items-center gap-2 font-bold text-lg hover:bg-black active:scale-95 transition-all shadow-xl"
          >
            <RotateCcw /> Play Again
          </button>
        </div>
      )}
    </div>
  );
}

// Dev-only overlay visualizing the hidden DDA state. `import.meta.env.DEV` is
// statically false in production, so Vite tree-shakes this out of the bundle.
// The unused props exist only to force a re-read of the manager on every move.
function DebugOverlay({ dda }: { dda: DifficultyManager; score: number; pieces: PieceData[]; foldingPhase: FoldDirection | null }) {
  if (!import.meta.env.DEV) return null;
  const s = dda.getDebugState();
  const band =
    s.difficulty <= 3 ? 'Beginner' : s.difficulty <= 6 ? 'Intermediate' : s.difficulty <= 8 ? 'Advanced' : 'Expert';
  return (
    <div className="fixed top-2 left-2 z-[100] bg-black/80 text-white text-[11px] font-mono px-3 py-2 rounded-lg pointer-events-none leading-relaxed shadow-lg">
      <div className="font-bold text-amber-300 mb-1">DDA · dev only</div>
      <div>PSR: {s.psr.toFixed(1)} / 100</div>
      <div>Difficulty: {s.difficulty.toFixed(2)} ({band})</div>
      <div>Assist: {s.assistanceActive ? `on · ${s.assistanceStrength.toFixed(2)}` : 'off'}</div>
      <div>Dry streak: {s.movesSinceClear}</div>
      <div>History: {s.history} moves</div>
    </div>
  );
}
