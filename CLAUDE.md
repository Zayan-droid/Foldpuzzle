# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Commands

- `npm run dev` — start the Vite dev server on port 3000, host `0.0.0.0`
- `npm run build` — production build to `dist/`
- `npm run preview` — serve the production build
- `npm run lint` — type-check only (`tsc --noEmit`); there is no ESLint config
- `npm run clean` — remove `dist` and `server.js`

There is no test runner configured. `npm run lint` is the only automated check.

## Environment

This is a Google AI Studio applet (see `metadata.json`). `vite.config.ts` injects two env vars that AI Studio provides at runtime; locally you set them in `.env.local` (see `.env.example`):

- `GEMINI_API_KEY` — exposed to client code as `process.env.GEMINI_API_KEY` via Vite's `define`. Note: `@google/genai` is a dependency but the Fold Puzzle game **does not currently make any AI calls** — the game is fully local/deterministic. The key is part of the AI Studio scaffold.
- `DISABLE_HMR` — when `'true'`, HMR and file watching are turned off (set by AI Studio to prevent flicker during agent edits). Don't change this behavior in `vite.config.ts`.

The `@/*` import alias resolves to the repo root.

## Architecture

A single-screen React 19 puzzle game styled with Tailwind v4 and animated with `motion` (Framer Motion). The core mechanic: place Tetris-like pieces on an 8×8 board, clear full rows/columns, and **fold** the board in half to overlap and merge blocks.

### State ownership

`src/App.tsx` is the single source of truth — it holds **all** game state (`grid`, `pieces`, `score`, `combo`, `energy`, `gameOver`, `foldingPhase`, drag `preview`) and orchestrates every transition. The components below are presentational and receive state + callbacks as props:

- `src/components/GridUI.tsx` — renders the 8×8 board, drop preview, and the fold animation overlay
- `src/components/Piece.tsx` — a draggable tray piece; reports drag position and drop coordinates back up to `App`

All pure game rules live in `src/lib/gameLogic.ts` (grid creation, placement validity, line clears, fold resolution). `src/lib/constants.ts` and `src/lib/types.ts` hold the shared shape catalog, colors, sizing, and types.

### The fold mechanic (the non-obvious part)

Folding is split across **two layers that must stay in sync**:

1. **Logic** — `calculateFold(grid, direction)` in `gameLogic.ts` computes the result by mapping each source cell to its mirror via `7 - c` / `7 - r`. When a filled cell folds onto another filled cell it's an *overlap*: the destination is marked `status: 'merging'` (and later cleared); otherwise the block simply moves.
2. **Visuals** — the `Flap` component in `GridUI.tsx` independently renders the moving half and re-derives the same source→destination mapping (`getDst`, the `< 4` / `> 3` half checks) to animate a 3D `rotateX/rotateY` flip. `GridUI` also hides the base-layer blocks that the flap is "carrying" so they don't appear twice.

Because both layers hardcode the mirror math and the half-boundary at index 4, **the fold logic assumes `GRID_SIZE === 8`**. Changing the grid size requires updating the magic numbers (`7 - c`, `< 4`, `c > 3`, `w-1/2`, etc.) in both files.

### Dynamic Difficulty Adjustment (`DifficultyManager.ts`)

`src/lib/DifficultyManager.ts` is a hidden DDA engine that keeps players in the "flow zone". It is a **deterministic, side-effect-free class** held in a `useRef` in `App.tsx` (`ddaRef`) and persists across renders. All gameplay randomness stays in `generatePieces`; the manager only produces *weights*, so identical inputs yield identical decisions.

Three integration points in `App.tsx` drive it — keep these in sync if you change move handling:

1. `ddaRef.current.recordMove({...})` is called once per resolved move (in `handleDrop` for placements, in `resolveFold` for folds). It receives the board *before* and a **logically-resolved** board *after* (placement + clears applied synchronously — separate from the animated grid state), plus lines/overlaps/combo/energy. This is what feeds the rolling 30-move history.
2. `ddaRef.current.generatePieces(grid)` replaces the old direct `generatePieces()` call for the initial tray, refills, and restart — it returns difficulty-weighted pieces.
3. `ddaRef.current.getAdaptiveEnergyReward(linesCleared)` replaces the flat `energy + linesCleared` in `executeLineClears`/`handleDrop`.

Internally it computes a smoothed Player Skill Rating (PSR 0–100, weighted: board 25% / clears 25% / fold 20% / combo 15% / recovery 15%) and maps it to a hidden `difficulty` (1–10). Difficulty rises slowly (`DIFF_UP_RATE`) and falls fast (`DIFF_DOWN_RATE`) with a per-move step cap (anti-spike). `boardHealth()` is a flood-fill over empty cells (fill %, largest contiguous area, fragmentation, isolated holes). Comeback assistance and `isDangerState()` boost helpful/placeable piece weights and energy when the board nears a loss, then decay. Anti-frustration safety nets: a non-zero weight floor on every shape, an anti-repeat penalty, and a guaranteed-placeable piece at least every `GUARANTEE_EVERY_N` turns. Nothing is rendered — `restart()` must also call `ddaRef.current.reset()`.

### Animation choreography (timing coupling)

Game flow is driven by `setTimeout` chains in `App.tsx` whose delays are tuned to `motion` transition durations — this coupling is fragile:

- Line clears: `executeLineClears` marks cells `clearing`, awards score immediately, then removes them after **300ms** (matches the clear fade).
- Fold resolution: `Flap`'s `onAnimationComplete` (≈500ms flip) fires `resolveFold`, which after **400ms** runs `cleanMerging`, then after a further **50ms** re-runs `executeLineClears` — because a fold can complete a line that wasn't full before. If you change a `motion` `duration`, revisit the matching timeout.

### Cell status lifecycle

Each `CellData` carries a `status` of `'idle' | 'clearing' | 'merging'` that gates both rendering and the cleanup timeouts. The flow is always: mutate `filled`/`color` → set a transient `status` for the animation → a timed callback resets `status` back to `'idle'`. `motion`'s `layoutId={cell.id}` drives the block move/merge animations, so cell `id`s must stay stable across grid updates.

### Energy & combo economy

`energy` (0–`MAX_ENERGY`) is the cost/currency of folding: each fold spends 1, clearing lines refills it, and game over fires only when there are no possible placements **and** energy is 0. `combo` multiplies score and carries across both line-clear and fold-overlap scoring within a chain.
