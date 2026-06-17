import { AnimatePresence, motion } from 'motion/react';
import React from 'react';
import { FoldDirection } from '../lib/types';

interface FoldButtonProps {
  children: React.ReactNode;
  onClick: () => void;
  show: boolean;
  className?: string;
  dir?: FoldDirection;
  /** Optional hover/focus hooks (Collapse uses these to drive the fold preview). */
  onHoverStart?: () => void;
  onHoverEnd?: () => void;
}

/** The round amber fold control used by both Classic and Collapse modes. */
export function FoldButton({ children, onClick, show, className, onHoverStart, onHoverEnd }: FoldButtonProps) {
  return (
    <AnimatePresence>
      {show && (
        <motion.button
          initial={{ opacity: 0, scale: 0.8 }}
          animate={{ opacity: 1, scale: 1 }}
          exit={{ opacity: 0, scale: 0.8 }}
          onClick={onClick}
          onHoverStart={onHoverStart}
          onHoverEnd={onHoverEnd}
          onFocus={onHoverStart}
          onBlur={onHoverEnd}
          className={`w-10 h-10 bg-amber-400 text-stone-900 rounded-full flex items-center justify-center shadow-md hover:bg-amber-300 active:scale-90 transition-all z-10 ${className}`}
        >
          {children}
        </motion.button>
      )}
    </AnimatePresence>
  );
}
