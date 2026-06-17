import { Layers, Shapes } from 'lucide-react';
import { motion } from 'motion/react';
import React, { useState } from 'react';
import { ClassicGame } from './components/ClassicGame';
import { CollapseGame } from './components/collapse/CollapseGame';
import { DifficultySelect } from './components/collapse/DifficultySelect';
import { Difficulty } from './lib/collapseMode';

type Screen = 'menu' | 'classic' | 'collapse-select' | 'collapse-play';

export default function App() {
  const [screen, setScreen] = useState<Screen>('menu');
  const [difficulty, setDifficulty] = useState<Difficulty>('easy');

  if (screen === 'classic') {
    return <ClassicGame onExit={() => setScreen('menu')} />;
  }

  if (screen === 'collapse-select') {
    return (
      <DifficultySelect
        onBack={() => setScreen('menu')}
        onSelect={(d) => {
          setDifficulty(d);
          setScreen('collapse-play');
        }}
      />
    );
  }

  if (screen === 'collapse-play') {
    return (
      <CollapseGame
        difficulty={difficulty}
        onExit={() => setScreen('collapse-select')}
      />
    );
  }

  return (
    <div className="min-h-[100svh] bg-[#f5f1e8] font-sans text-stone-800 flex flex-col items-center justify-center py-6 px-4 select-none">
      <div className="w-full max-w-sm">
        <h1 className="text-4xl sm:text-5xl font-black tracking-tighter text-stone-800">Fold Puzzle</h1>
        <p className="text-sm font-medium text-stone-500 mb-8">Choose a mode to play.</p>

        <div className="flex flex-col gap-4">
          <ModeCard
            title="Classic"
            subtitle="Place pieces, clear lines, fold to merge and chase a high score."
            icon={<Shapes strokeWidth={2.5} />}
            accent="bg-amber-400"
            onClick={() => setScreen('classic')}
          />
          <ModeCard
            title="Collapse"
            subtitle="A pre-filled board. No pieces — fold only, until nothing remains."
            icon={<Layers strokeWidth={2.5} />}
            accent="bg-emerald-400"
            onClick={() => setScreen('collapse-select')}
          />
        </div>
      </div>
    </div>
  );
}

function ModeCard({
  title,
  subtitle,
  icon,
  accent,
  onClick,
}: {
  title: string;
  subtitle: string;
  icon: React.ReactNode;
  accent: string;
  onClick: () => void;
}) {
  return (
    <motion.button
      whileTap={{ scale: 0.97 }}
      onClick={onClick}
      className="w-full text-left bg-white p-5 rounded-2xl shadow-sm border border-stone-200 hover:border-stone-300 hover:shadow-md transition-all flex items-center gap-4"
    >
      <div className={`w-12 h-12 shrink-0 rounded-xl ${accent} text-stone-900 flex items-center justify-center shadow-sm`}>
        {icon}
      </div>
      <div>
        <div className="text-xl font-black leading-tight">{title}</div>
        <div className="text-sm text-stone-500 font-medium">{subtitle}</div>
      </div>
    </motion.button>
  );
}
