// Runs without the install, so CI covers the grid rules; import.test.ts checks them against real maps.
import { expect, it } from 'vitest';
import { IniFile } from '../ra2/index.js';
import { findRoute, drivable, stepTo } from '../movement/index.js';
import type { TmpTile } from '../ra2/index.js';
import { buildGrid, navalGrid } from './grid.js';
import type { Stock } from './stock.js';

const W = 7;

/** A flat 7×7 Clear battlefield at level 0 with the given overlays. */
function grid(overlays: [number, number, string][]) {
  const types = [...new Set(overlays.map(([, , t]) => t))];
  const overlay = new Uint8Array(512 * 512).fill(0xff);
  for (const [x, y, t] of overlays) overlay[y * 512 + x] = types.indexOf(t);
  const tiles = Array.from({ length: W * W }, (_, i) => ({ x: i % W, y: Math.floor(i / W), z: 0 }));
  const stock = {
    map: { tiles, overlay, terrainObjects: [], structures: [] },
    rules: IniFile.parse('[Clear]\nTrack=100\n'),
    overlayTypes: types,
  } as unknown as Stock;
  return buildGrid(stock, () => undefined);
}

const decks = (g: ReturnType<typeof grid>) => g.deck.flatMap((d, i) => (d >= 0 ? [[i % W, Math.floor(i / W)]] : []));

it('widens a high bridge deck one cell either side across its line, owned by the bridge (#80)', () => {
  const g = grid([[2, 3, 'BRIDGEB1'], [3, 3, 'BRIDGEB1'], [4, 3, 'BRIDGEB1']]);
  expect(decks(g)).toEqual([[2, 2], [3, 2], [4, 2], [2, 3], [3, 3], [4, 3], [2, 4], [3, 4], [4, 4]]);
  expect(g.deck[2 * W + 3]).toBe(4);
  expect(g.bridges).toHaveLength(1);
  expect(g.bridges[0]!.cells).toHaveLength(9);
  expect(g.bridge.filter((b) => b === 0)).toHaveLength(9);
});

it('widens a *2 bridge along x and stops at the map edge', () => {
  const g = grid([[0, 5, 'BRIDGE2'], [0, 6, 'BRIDGE2']]);
  expect(decks(g)).toEqual([[0, 5], [1, 5], [0, 6], [1, 6]]); // (6, 4), one index before (0, 5), stays ground
});

it('gives a low bridge no deck and no side cells', () => {
  const g = grid([[3, 3, 'LOBRDG01']]);
  expect(decks(g)).toEqual([]);
  expect(g.bridges[0]!.cells).toEqual([3 * W + 3]);
});

it("gives a naval grid the rules' Float speeds: water open, beach, land and decks closed, water under a high bridge open", () => {
  // Columns: x 0-1 Clear, x 2 Beach, x 3-5 Water, x 6 Clear; a BRIDGEB2 line along y over the water at x 4.
  const overlay = new Uint8Array(512 * 512).fill(0xff);
  for (let y = 2; y <= 4; y++) overlay[y * 512 + 4] = 0;
  const tiles = Array.from({ length: W * W }, (_, i) => ({ x: i % W, y: Math.floor(i / W), z: 0 }));
  const byte = (x: number) => x === 2 ? 10 : x >= 3 && x <= 5 ? 9 : 0;
  const stock = {
    map: { tiles, overlay, terrainObjects: [], structures: [] },
    rules: IniFile.parse('[Clear]\nTrack=100\nFloat=0\n[Water]\nTrack=0\nFloat=100\n[Beach]\nTrack=0\nFloat=0\n[Road]\nTrack=100\nFloat=0\n'),
    overlayTypes: ['BRIDGEB2'],
  } as unknown as Stock;
  const g = buildGrid(stock, (t) => ({ terrainType: byte(t.x), rampType: 0 }) as unknown as TmpTile);
  const naval = navalGrid(g);
  const open = (x: number) => drivable(naval, x, 0);
  expect([0, 1, 2, 3, 4, 5, 6].map(open)).toEqual([false, false, false, true, true, true, false]);
  expect(drivable(g, 0, 0) && !drivable(g, 3, 0)).toBe(true); // the land grid is unchanged
  // A ship sails down the water column under the deck; nothing steps along the deck itself.
  expect(findRoute(naval, { x: 4, y: 0, deck: false }, { x: 4, y: 6 })).toEqual([4, 4, 4, 4, 4, 4]);
  expect(stepTo(naval, { x: 4, y: 2, deck: true }, 4)).toBeUndefined();
  expect(stepTo(g, { x: 4, y: 2, deck: true }, 4)).toEqual({ x: 4, y: 3, deck: true });
});
