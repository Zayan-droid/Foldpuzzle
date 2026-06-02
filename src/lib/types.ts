export type FoldDirection = 'lr' | 'rl' | 'tb' | 'bt';

export interface CellData {
  filled: boolean;
  color?: string;
  id: string;
  status: 'idle' | 'clearing' | 'merging';
  isHole?: boolean;
}

export type GameGrid = CellData[][];

export type PieceShape = number[][];

export interface PieceData {
  id: string;
  shape: PieceShape;
  color: string;
}
