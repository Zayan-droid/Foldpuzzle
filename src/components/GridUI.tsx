import { motion, AnimatePresence } from 'motion/react';
import React, { useEffect, useState } from 'react';
import { BLOCK_SIZE, GRID_SIZE } from '../lib/constants';
import { foldMirror, isMovingHalf } from '../lib/gameLogic';
import { FoldDirection, GameGrid, PieceShape } from '../lib/types';

const getDst = (r: number, c: number, dir: FoldDirection) => {
  const { r: dstR, c: dstC } = foldMirror(dir, r, c);
  return { dstR, dstC };
};

interface FlapProps {
  direction: FoldDirection;
  grid: GameGrid;
  onComplete: () => void;
}

function Flap({ direction, grid, onComplete }: FlapProps) {
  const getTransforms = () => {
    switch (direction) {
      case 'lr':
        return {
          containerClass: 'left-0 top-0 w-1/2 h-full origin-right z-20',
          animate: { rotateY: 180 },
        };
      case 'rl':
        return {
          containerClass: 'right-0 top-0 w-1/2 h-full origin-left z-20',
          animate: { rotateY: -180 },
        };
      case 'tb':
        return {
          containerClass: 'left-0 top-0 w-full h-1/2 origin-bottom z-20',
          animate: { rotateX: -180 },
        };
      case 'bt':
        return {
          containerClass: 'left-0 bottom-0 w-full h-1/2 origin-top z-20',
          animate: { rotateX: 180 },
        };
    }
  };

  const { containerClass, animate } = getTransforms();

  return (
    <motion.div
      initial={{ rotateX: 0, rotateY: 0 }}
      animate={animate}
      transition={{ duration: 0.5, ease: 'easeInOut' }}
      onAnimationComplete={onComplete}
      className={`absolute drop-shadow-2xl ${containerClass}`}
      style={{
        perspective: 1000,
        backfaceVisibility: 'hidden',
        transformStyle: 'preserve-3d',
      }}
    >
      {grid.map((row, r) =>
        row.map((cell, c) => {
          if (!isMovingHalf(direction, r, c)) return null;

          const { dstR, dstC } = getDst(r, c, direction);
          const destinationIsHole = grid[dstR]?.[dstC]?.isHole;
          const willFold = cell.filled && !cell.isHole && !destinationIsHole;

          return (
            <div
              key={cell.id}
              className={`absolute flex items-center justify-center ${cell.isHole ? '' : 'bg-[#f5f1e8] shadow-[inset_0_0_0_1px_rgba(0,0,0,0.05)]'}`}
              style={{
                width: BLOCK_SIZE,
                height: BLOCK_SIZE,
                left: (direction === 'rl' ? c - 4 : c) * BLOCK_SIZE,
                top: (direction === 'bt' ? r - 4 : r) * BLOCK_SIZE,
              }}
            >
              {willFold && (
                <div
                  className={`w-[calc(100%-2px)] h-[calc(100%-2px)] border border-black/10 shadow-sm ${cell.color} rounded-sm`}
                />
              )}
            </div>
          );
        })
      )}
    </motion.div>
  );
}

interface GridUIProps {
  grid: GameGrid;
  gridRef: React.RefObject<HTMLDivElement | null>;
  preview: { row: number; col: number; shape: PieceShape; color: string } | null;
  foldingPhase: FoldDirection | null;
  onFoldComplete: () => void;
}

export function GridUI({ grid, gridRef, preview, foldingPhase, onFoldComplete }: GridUIProps) {
  // Check if cell is part of preview
  const isPreviewCell = (r: number, c: number) => {
    if (!preview) return false;
    const pR = r - preview.row;
    const pC = c - preview.col;
    if (pR >= 0 && pR < preview.shape.length && pC >= 0 && pC < preview.shape[0].length) {
      return preview.shape[pR][pC] === 1;
    }
    return false;
  };

  return (
    <div 
      className="relative p-1 bg-[#ede8df] rounded-md shadow-inner border border-stone-300 mx-auto"
      style={{ perspective: 1000 }}
    >
      <div
        ref={gridRef as any}
        className="relative grid grid-cols-8 grid-rows-8 bg-black/5"
        style={{
          width: BLOCK_SIZE * GRID_SIZE,
          height: BLOCK_SIZE * GRID_SIZE,
        }}
      >
        {/* Cells */}
        {grid.map((row, r) =>
          row.map((cell, c) => {
            const previewing = isPreviewCell(r, c);
            return (
              <div
                key={cell.id}
                className={`relative flex items-center justify-center border border-black/5 ${cell.isHole ? 'bg-stone-300/50 shadow-inner rounded-md' : ''}`}
                style={{ width: BLOCK_SIZE, height: BLOCK_SIZE }}
              >
                {/* The Block */}
                <AnimatePresence>
                  {(cell.filled || previewing) && (() => {
                    let hideOnBase = false;
                    if (foldingPhase) {
                      const { dstR, dstC } = getDst(r, c, foldingPhase);
                      if (isMovingHalf(foldingPhase, r, c)) {
                        const destIsHole = grid[dstR]?.[dstC]?.isHole;
                        if (!cell.isHole && !destIsHole) {
                          hideOnBase = true;
                        }
                      }
                    }
                    if (hideOnBase) return null;
                    
                    return (
                    <motion.div
                      layoutId={cell.id}
                      initial={cell.status === 'idle' && !previewing ? { scale: 0, opacity: 0 } : false}
                      animate={{
                        scale: cell.status === 'merging' ? [1, 1.3, 0] : 1,
                        opacity: previewing && !cell.filled ? 0.5 : cell.status === 'clearing' || cell.status === 'merging' ? 0 : 1,
                      }}
                      exit={{ scale: 0, opacity: 0 }}
                      transition={{ duration: cell.status === 'merging' ? 0.3 : 0.2 }}
                      className={`absolute inset-[1px] rounded-sm shadow-sm border border-black/10
                        ${cell.filled ? cell.color : previewing ? preview.color : ''}
                      `}
                    >
                      {/* Merge Pop effect inner ring */}
                      {cell.status === 'merging' && (
                        <div className="absolute inset-0 rounded-sm border-2 border-white animate-ping" />
                      )}
                    </motion.div>
                    );
                  })()}
                </AnimatePresence>
              </div>
            );
          })
        )}

        {/* Flap Overlay */}
        {foldingPhase && (
          <Flap direction={foldingPhase} grid={grid} onComplete={onFoldComplete} />
        )}
      </div>
    </div>
  );
}
