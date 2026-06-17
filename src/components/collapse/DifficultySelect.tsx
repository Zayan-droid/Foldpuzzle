import { ArrowLeft } from 'lucide-react';
import { motion } from 'motion/react';
import React from 'react';
import { DIFFICULTIES, Difficulty, getDifficultyConfig } from '../../lib/collapseMode';

interface DifficultySelectProps {
  onSelect: (difficulty: Difficulty) => void;
  onBack: () => void;
}

const ACCENTS: Record<Difficulty, string> = {
  easy: 'bg-emerald-400',
  normal: 'bg-cyan-400',
  hard: 'bg-amber-400',
  expert: 'bg-orange-500',
  insane: 'bg-rose-500',
};

export function DifficultySelect({ onSelect, onBack }: DifficultySelectProps) {
  return (
    <div className="min-h-[100svh] bg-[#f5f1e8] font-sans text-stone-800 flex flex-col items-center py-6 px-4 select-none">
      <div className="w-full max-w-sm">
        <button
          onClick={onBack}
          className="mb-2 flex items-center gap-1 text-sm font-bold text-stone-500 hover:text-stone-800 transition-colors"
        >
          <ArrowLeft size={16} /> Menu
        </button>
        <h1 className="text-3xl font-black tracking-tighter text-stone-800">Collapse</h1>
        <p className="text-sm font-medium text-stone-500 mb-6">
          Empty the board using folds only. Pick a difficulty.
        </p>

        <div className="flex flex-col gap-3">
          {DIFFICULTIES.map((id) => {
            const cfg = getDifficultyConfig(id);
            return (
              <motion.button
                key={id}
                whileTap={{ scale: 0.97 }}
                onClick={() => onSelect(id)}
                className="w-full text-left bg-white p-4 rounded-2xl shadow-sm border border-stone-200 hover:border-stone-300 hover:shadow-md transition-all"
              >
                <div className="flex items-center justify-between mb-1">
                  <div className="flex items-center gap-2">
                    <span className={`w-3 h-3 rounded-full ${ACCENTS[id]}`} />
                    <span className="text-lg font-black">{cfg.label}</span>
                  </div>
                  <span className="text-xs font-bold uppercase tracking-wider text-stone-400">
                    {cfg.foldsLabel}
                  </span>
                </div>
                <div className="text-sm text-stone-500 font-medium">{cfg.description}</div>
                <div className="text-[11px] text-stone-400 font-semibold mt-1">
                  {cfg.gridSize}×{cfg.gridSize} · Fill {Math.round(cfg.fillMin * 100)}–{Math.round(cfg.fillMax * 100)}%
                </div>
              </motion.button>
            );
          })}
        </div>
      </div>
    </div>
  );
}
