import { motion } from 'motion/react';
import React, { useRef } from 'react';
import { BLOCK_SIZE, TRAY_SCALE } from '../lib/constants';
import { PieceData } from '../lib/types';

interface PieceProps {
  piece: PieceData;
  onDragStart: () => void;
  onDragMove: (x: number, y: number) => void;
  onDrop: (piece: PieceData, x: number, y: number) => void;
  isDraggable?: boolean;
  /** Block size in px — must match the board's cell size for pixel-accurate drops. */
  cellSize?: number;
}

export function Piece({ piece, onDragStart, onDragMove, onDrop, isDraggable = true, cellSize = BLOCK_SIZE }: PieceProps) {
  const ref = useRef<HTMLDivElement>(null);

  return (
    <motion.div
      ref={ref}
      drag={isDraggable}
      dragMomentum={false}
      dragSnapToOrigin={true}
      onDragStart={onDragStart}
      onDrag={(e, info) => {
        if (!ref.current) return;
        const rect = ref.current.getBoundingClientRect();
        onDragMove(rect.left, rect.top);
      }}
      onDragEnd={(e, info) => {
        if (!ref.current) return;
        const rect = ref.current.getBoundingClientRect();
        onDrop(piece, rect.left, rect.top);
      }}
      whileDrag={{ scale: 1, y: -80, zIndex: 50 }}
      style={{
        scale: isDraggable ? TRAY_SCALE : 1,
        touchAction: 'none',
        display: 'flex',
        flexDirection: 'column',
      }}
      className="relative cursor-pointer"
    >
      {piece.shape.map((row, rStart) => (
        <div key={rStart} className="flex">
          {row.map((cell, cStart) => (
            <div
              key={cStart}
              style={{
                width: cellSize,
                height: cellSize,
                opacity: cell ? 1 : 0,
              }}
              className={`border-black/10 border ${
                cell ? piece.color + ' shadow-sm rounded-sm' : ''
              }`}
            />
          ))}
        </div>
      ))}
    </motion.div>
  );
}
