import { expect, it } from 'vitest';
import { bridgeLabels, dropRipple, RIPPLE_LIFE, paintNames, readable, thrownAt, type Ripple } from './view.js';
import type { CellGrid } from '../battlefield/grid.js';

it('labels only bridges in play in course order, beside their decks and huts, even after destruction and repair', () => {
  const grid: CellGrid = {
    width: 10, height: 10, land: Array(100).fill('Clear'), speed: Array(100).fill(1),
    level: Array(100).fill(0), ramp: Array(100).fill(0), blocked: Array(100).fill(false),
    deck: Array(100).fill(-1), deckSpeed: 1, float: { speed: Array(100).fill(0), deckSpeed: 0 }, bridge: Array(100).fill(-1),
    bridges: [{ kind: 'low', cells: [22, 23] }, { kind: 'low', cells: [55] },
      { kind: 'high', cells: [66, 67], huts: [{ x: 8, y: 6 }] }],
  };
  grid.bridges.forEach((bridge, id) => bridge.cells.forEach((i) => { grid.bridge[i] = id; }));
  const field = { grid, objects: [{ image: 0, x: 150, y: 70, z: 0, kind: 'building' as const, cellX: 8, cellY: 6 }], images: [{ width: 80 }] };
  const project = (x: number, y: number, z: number) => ({ x: (x - y) * 30, y: (x + y - z) * 15 });
  const labels = () => bridgeLabels([[7, 6], [2, 2]], field, project);
  expect(labels()).toEqual([{ id: 2, text: 'B1', x: 230, y: 142.5 }, { id: 0, text: 'B2', x: 60, y: 82.5 }]);
  grid.bridges[2]!.destroyed = true;
  grid.deck.fill(-1);
  expect(labels()[0]).toEqual({ id: 2, text: 'B1', x: 230, y: 142.5 });
  grid.bridges[2]!.destroyed = false;
  expect(labels()).toHaveLength(2);
  expect(bridgeLabels([], field, project)).toEqual([]);
});

it('paints whole racer names in their colour, escaped, and leaves the rest of a feed line alone', () => {
  const names = new Map([['Kane', '#ff1919'], ['Kane#2', '#2269d4'], ['<b>', '#fcff10']]);
  expect(paintNames('Kane#2 ▸ shield ▸ Kane', names)).toBe('<span style="color:#2269d4">Kane#2</span> ▸ shield ▸ <span style="color:#ff1919">Kane</span>');
  expect(paintNames('Kane: cooldown 3 s', names)).toBe('<span style="color:#ff1919">Kane</span>: cooldown 3 s');
  expect(paintNames('Kaneda ▸ boost ▸ <b>', names)).toBe('Kaneda ▸ boost ▸ <span style="color:#fcff10">&lt;b&gt;</span>');
});

it('lifts only a dark house colour toward white, for names on the near-black panels', () => {
  expect(readable(0xfcff10)).toBe(0xfcff10); // Gold, already light
  expect(readable(0x000000)).toBe(0x808080); // black, half way to white
});

it('throws a knocked-back tank along its path fast at first, then slowing, from its first point to its last', () => {
  const path = [{ x: 0, y: 0 }, { x: 0, y: 0 }, { x: 2, y: 0 }, { x: 2, y: 2 }]; // 4 cells long, drawn from where it stood
  expect(thrownAt(path, 0)).toEqual({ x: 0, y: 0 });
  expect(thrownAt(path, 0.5)).toEqual({ x: 2, y: 1.5 }); // half the time: 7/8 of the way (cubic ease-out)
  expect(thrownAt(path, 1)).toEqual({ x: 2, y: 2 });
  expect(thrownAt(path, 2)).toEqual({ x: 2, y: 2 });
  expect(thrownAt(path, -1)).toEqual({ x: 0, y: 0 });
});

it('a sailing ship drops a wake ripple at its stern, then the next once it has sailed 0.75 cells on, as WAKE1 trails in game', () => {
  const wake: Ripple[] = [];
  // Top speed is 24 leptons a tick, 0.09375 cells; the stern tip is 0.9 cells behind the centre (keel reach 0.5 + radius 0.4).
  dropRipple(wake, { x: 5.5, y: 6 }, { x: 5.5, y: 5.90625, facing: 0 }, 100);
  expect(wake).toHaveLength(1);
  expect(wake[0]!.x).toBeCloseTo(5.5);
  expect(wake[0]!.y).toBeCloseTo(6.80625);
  expect(wake[0]!.at).toBe(100);
  // 0.65625 cells on (7 ticks): no ripple yet; 0.75 cells on (8 ticks): the next.
  dropRipple(wake, { x: 5.5, y: 5.34375 }, { x: 5.5, y: 5.25, facing: 0 }, 107);
  expect(wake).toHaveLength(1);
  dropRipple(wake, { x: 5.5, y: 5.25 }, { x: 5.5, y: 5.15625, facing: 0 }, 108);
  expect(wake.map((f) => f.at)).toEqual([100, 108]);
});

it('a stopped ship drops no wake, nor does a ship moved further than it can sail in a tick (a swap or pull)', () => {
  const wake: Ripple[] = [];
  dropRipple(wake, { x: 5.5, y: 6 }, { x: 5.5, y: 6, facing: 0 }, 100);
  dropRipple(wake, { x: 5.5, y: 6 }, { x: 9.5, y: 2, facing: 0 }, 101);
  expect(wake).toEqual([]);
});

it('a ripple drops off the wake once it has played out', () => {
  const wake: Ripple[] = [];
  dropRipple(wake, { x: 5.5, y: 6 }, { x: 5.5, y: 5.90625, facing: 0 }, 100);
  dropRipple(wake, { x: 5.5, y: 3 }, { x: 5.5, y: 2.90625, facing: 0 }, 100 + RIPPLE_LIFE);
  expect(wake.map((f) => f.at)).toEqual([100 + RIPPLE_LIFE]);
});
