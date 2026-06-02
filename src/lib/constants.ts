export const BLOCK_SIZE = 40; // px size of a single block on the grid
export const TRAY_SCALE = 0.6; // scale of pieces in the bottom tray
export const GRID_SIZE = 8;
export const MAX_ENERGY = 5;
export const ENERGY_START = 3;

export const COLORS = [
  'bg-red-500', 
  'bg-blue-500', 
  'bg-emerald-500',
  'bg-amber-500', 
  'bg-purple-500', 
  'bg-cyan-500',
  'bg-rose-500'
];

export const SHAPES: number[][][] = [
  [[1]], // 1x1
  [[1, 1]], // 2x1
  [[1], [1]], // 1x2
  [[1, 1, 1]], // 3x1
  [[1], [1], [1]], // 1x3
  [[1, 1], [1, 1]], // 2x2 square
  [[1, 1], [1, 0]], // Small L top-right
  [[1, 1], [0, 1]], // Small L top-left
  [[1, 0], [1, 1]], // Small L bottom-right
  [[0, 1], [1, 1]], // Small L bottom-left
  [[1, 1, 1], [1, 0, 0], [1, 0, 0]], // Big L
  [[1, 1, 1], [0, 0, 1], [0, 0, 1]], // Big J
  [[1, 0, 0], [1, 0, 0], [1, 1, 1]], // Big L rev
  [[0, 0, 1], [0, 0, 1], [1, 1, 1]], // Big J rev
  [[1, 1, 1], [0, 1, 0]], // T shape
  [[0, 1, 0], [1, 1, 1]], // T upside down
];
