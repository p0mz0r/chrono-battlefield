import { describe, expect, it } from 'vitest';
import { SHIP_FOOTPRINT_PX } from '../assets/rhino.js';
import { addTank, bow, createField, findRoute, GHOST_AFTER, hullFits, hullsOverlap, isDriving, orderMove, poseOf, SHIP_HULL, tick, type CellGrid, type Field, type Tank } from './index.js';

/** Water from rows of chars: `.` open water, `#` land. */
function water(rows: string[]): CellGrid {
  const cells = rows.join(''), n = cells.length;
  return {
    width: rows[0]!.length, height: rows.length, speed: Array.from(cells, (c) => (c === '#' ? 0 : 1)),
    level: new Array(n).fill(0), ramp: new Array(n).fill(0), blocked: new Array(n).fill(false), deck: new Array(n).fill(-1),
  };
}

const SOUTH = 32768;

/** Fails if a hull touches land, or two hulls overlap with neither ghosting. */
function expectClear(field: Field) {
  for (const t of field.tanks) {
    if (!hullFits(field.grid, SHIP_HULL, poseOf(t))) expect.fail(`ship ${t.id} touches land at ${poseOf(t).x},${poseOf(t).y} on frame ${field.frame}`);
    for (const o of field.tanks) if (o.id > t.id && !t.ghost && !o.ghost && hullsOverlap(SHIP_HULL, poseOf(t), poseOf(o))) expect.fail(`ships ${t.id} and ${o.id} overlap on frame ${field.frame}`);
  }
}

/** Ticks until no ship drives, checking clearance every tick; returns the frame each ship's centre first passed row `y`. */
function sail(field: Field, y: number, maxTicks = 3000) {
  const passed = field.tanks.map(() => -1);
  while (field.tanks.some(isDriving) && field.frame < maxTicks) {
    tick(field);
    expectClear(field);
    field.tanks.forEach((t, i) => { if (passed[i]! < 0 && t.y / 256 > y) passed[i] = field.frame; });
  }
  return passed;
}

describe('ship hulls', () => {
  it('are as long as the drawn Destroyer: 60 px a cell along the hull', () => {
    expect(2 * (SHIP_HULL.reach + SHIP_HULL.radius)).toBeCloseTo(SHIP_FOOTPRINT_PX / 60);
  });

  it('take a narrow straight channel aligned, but navigation rejects a bend too tight for the hull', () => {
    const straight = water(Array(8).fill('#.#'));
    expect(findRoute(straight, { x: 1, y: 1, deck: false }, { x: 1, y: 6 }, undefined, { hull: SHIP_HULL, facing: SOUTH })).toHaveLength(5);
    const bend = water(['#.#####', '#.#####', '#.#####', '#......', '#######']);
    expect(findRoute(bend, { x: 1, y: 1, deck: false }, { x: 5, y: 3 })).toBeDefined(); // a tank fits
    expect(findRoute(bend, { x: 1, y: 1, deck: false }, { x: 5, y: 3 }, undefined, { hull: SHIP_HULL, facing: SOUTH })).toBeUndefined();
    const wide = water(['#..#####', '#..#####', '#..#####', '#.......', '#.......', '########']);
    expect(findRoute(wide, { x: 2, y: 1, deck: false }, { x: 6, y: 3 }, undefined, { hull: SHIP_HULL, facing: SOUTH })).toBeDefined();
  });

  it('never let a diagonal corner cut override clearance', () => {
    const corner = water(['.#', '#.']);
    expect(findRoute(corner, { x: 0, y: 0, deck: false }, { x: 1, y: 1 })).toHaveLength(1);
    expect(findRoute(corner, { x: 0, y: 0, deck: false }, { x: 1, y: 1 }, undefined, { hull: SHIP_HULL, facing: 3 * 8192 })).toBeUndefined();
  });

  // Open water above and below a wall at row 6 with a one-ship gap at x = 7.
  const gap = () => water(Array.from({ length: 13 }, (_, y) => Array.from({ length: 15 }, (_, x) => (y === 6 && x !== 7 ? '#' : '.')).join('')));

  it('send two ships through a one-ship gap one at a time, the first to arrive first, never overlapping', () => {
    for (const seed of [1, 2, 3, 4]) {
      const field = createField(gap(), seed, SHIP_HULL);
      const near = addTank(field, { x: 6, y: 3 }, { facing: SOUTH }), far = addTank(field, { x: 10, y: 1 }, { facing: SOUTH });
      orderMove(field, near, { x: 5, y: 10 });
      orderMove(field, far, { x: 9, y: 10 });
      const [first, second] = sail(field, 7);
      expect(first).toBeGreaterThan(0);
      expect(second).toBeGreaterThan(first!);
      expect(field.tanks.some((t) => t.ghost)).toBe(false);
    }
  });

  it('settle simultaneous arrivals at a gap by the race seed', () => {
    const firstThrough = (seed: number) => {
      const field = createField(gap(), seed, SHIP_HULL);
      const a = addTank(field, { x: 4, y: 2 }, { facing: SOUTH }), b = addTank(field, { x: 10, y: 2 }, { facing: SOUTH });
      orderMove(field, a, { x: 5, y: 10 });
      orderMove(field, b, { x: 9, y: 10 });
      const passed = sail(field, 7);
      expect(passed.every((p) => p > 0)).toBe(true);
      return passed[0]! < passed[1]! ? 'a' : 'b';
    };
    const seeds = Array.from({ length: 12 }, (_, i) => i + 1);
    const winners = seeds.map(firstThrough);
    expect(new Set(winners)).toEqual(new Set(['a', 'b']));
    expect(seeds.map(firstThrough)).toEqual(winners); // replays from its seed
  });

  it('ghost a ship blocked for 10 s through the ship in its way, never through land, until its whole hull is clear', () => {
    const field = createField(water(Array(12).fill('#.#')), 1, SHIP_HULL);
    const stuck = addTank(field, { x: 1, y: 1 }, { facing: SOUTH }), blocker: Tank = addTank(field, { x: 1, y: 5 }, { facing: SOUTH });
    blocker.stunnedUntil = 100_000; // can't make way
    orderMove(field, stuck, { x: 1, y: 9 });
    let ghostedAt = -1, clearedAt = -1, overlapped = false;
    while (isDriving(stuck) && field.frame < 3000) {
      tick(field);
      expectClear(field);
      const overlap = hullsOverlap(SHIP_HULL, poseOf(stuck), poseOf(blocker));
      if (overlap) { overlapped = true; expect(stuck.ghost).toBe(true); }
      if (stuck.ghost && ghostedAt < 0) ghostedAt = field.frame;
      if (ghostedAt > 0 && !stuck.ghost && clearedAt < 0) { clearedAt = field.frame; expect(overlap).toBe(false); }
    }
    expect(ghostedAt).toBeGreaterThanOrEqual(GHOST_AFTER);
    expect(overlapped).toBe(true);
    expect(clearedAt).toBeGreaterThan(ghostedAt);
    expect(stuck.y / 256).toBeCloseTo(9.5);
  });

  it('put the bow tip a hull half-length ahead of the centre', () => {
    const tip = bow(SHIP_HULL, { x: 5.5, y: 5.5, facing: 16384 }); // facing east (+x)
    expect(tip.x).toBeCloseTo(5.5 + SHIP_FOOTPRINT_PX / 120);
    expect(tip.y).toBeCloseTo(5.5);
  });
});
