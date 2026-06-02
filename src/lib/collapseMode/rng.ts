/**
 * Deterministic seeded RNG (mulberry32). Same seed → same sequence, which is
 * what makes "Replay this board" work: the whole generation pipeline is driven
 * by one of these. We intentionally avoid Date.now()/Math.random() inside
 * generation so a board is fully reproducible from its seed.
 */
export type Rng = () => number;

export function mulberry32(seed: number): Rng {
  let a = seed >>> 0;
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A fresh non-deterministic seed for a brand-new board (UI/initial use only). */
export function makeSeed(): number {
  return Math.floor(Math.random() * 0xffffffff) >>> 0;
}

/** Pick a random element using the provided RNG. */
export function pick<T>(arr: T[], rng: Rng): T {
  return arr[Math.floor(rng() * arr.length)];
}
