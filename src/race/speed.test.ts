import { describe, expect, it } from 'vitest';
import { ticksDue } from './race.js';
import { TICK_HZ } from '../movement/index.js';

/** Ticks run over `frames` frames of `seconds` each at `speed`, then once the backlog is drawn down at 1×. */
function run(frames: number, seconds: number, speed: number) {
  let acc = 0, ticks = 0;
  for (let i = 0; i < frames; i++) { const [n, rest] = ticksDue(acc, seconds, speed); ticks += n; acc = rest; }
  return { ticks, acc };
}

describe('trial race speed', () => {
  it('runs 3× the ticks at 300% in the same wall time, at the same tick length', () => {
    expect(run(60, 1 / 60, 1).ticks).toBe(TICK_HZ);
    expect(run(60, 1 / 60, 3).ticks).toBe(3 * TICK_HZ);
  });

  it('skips no tick after a stall: the catch-up limit carries the rest over', () => {
    const [n, acc] = ticksDue(0, 2, 3); // a 2 s hitch at 300% owes 180 ticks
    expect(n).toBe(30);
    expect(n + Math.round(acc * TICK_HZ)).toBe(180);
  });
});
