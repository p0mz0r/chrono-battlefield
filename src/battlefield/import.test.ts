import { describe, expect, it } from 'vitest';
import { describeInstall, readFromDir } from '../../test/install.js';
import { MixFile } from '../ra2/index.js';
import { importBattlefield } from './import.js';
import { drivable, findRoute, stepTo } from '../movement/index.js';
import { navalGrid } from './grid.js';

describeInstall('importBattlefield on the install', () => {
  it.each([['amazon.mmx', 'TEMPERATE'], ['Arena.mmx', 'URBAN'], ['Break.mmx', 'SNOW'], ['HighExpR.yro', 'DESERT'], ['IrvineCa.yro', 'NEWURBAN'], ['MoonPatr.yro', 'LUNAR']])('imports every art layer of %s', async (path, theater) => {
    const battlefield = await importBattlefield(readFromDir, path!);
    expect(battlefield.theater).toBe(theater);
    expect(battlefield.terrain.missing).toBe(0);
    expect(battlefield.images.length).toBeGreaterThan(0);
  }, 30_000);

  it('passes the support rule for a Westwood map and finds its bridges', async () => {
    const battlefield = await importBattlefield(readFromDir, 'Hills.mmx');
    const { grid } = battlefield;
    // Hills has one wooden high bridge (BRIDGEB1/2, overlay 237/238 by [OverlayTypes] position).
    expect(grid.bridges.map((b) => b.kind)).toContain('high');
    expect(grid.bridges.map((b) => b.huts)).toEqual([
      [{ x: 68, y: 74 }, { x: 62, y: 64 }],
      [{ x: 100, y: 78 }, { x: 73, y: 73 }],
      [{ x: 110, y: 83 }, { x: 106, y: 74 }],
    ]);
    const deck = grid.bridges.find((b) => b.kind === 'high')!.cells[0]!;
    expect(grid.deck[deck]).toBe(grid.level[deck]! + 4);
    expect(grid.blocked.some(Boolean)).toBe(true);
    expect(battlefield.objects.length).toBeGreaterThan(0);

    // Hills' long east-west bridge has a deck at level 6 and drivable ground at level 2 underneath.
    let over = { x: 75, y: 75, deck: false };
    const overRoute = findRoute(grid, over, { x: 98, y: 75 })!;
    expect(overRoute).toHaveLength(23);
    for (const face of overRoute) {
      over = stepTo(grid, over, face)!;
      if (over.x >= 76 && over.x <= 97) expect(over.deck).toBe(true);
    }
    let under = { x: 85, y: 74, deck: false };
    const underRoute = findRoute(grid, under, { x: 85, y: 76 })!;
    expect(underRoute).toHaveLength(2);
    for (const face of underRoute) {
      under = stepTo(grid, under, face)!;
      expect(under.deck).toBe(false);
    }
    expect(under).toEqual({ x: 85, y: 76, deck: false });

    // #80: the deck is the overlay line ±1 across it, end cells included, owned by the same bridge (docs/research/ra2-bridge-deck-sides.md).
    const at = (x: number, y: number) => y * grid.width + x;
    const id = grid.bridge[at(86, 75)]!;
    for (const [x, y] of [[86, 74], [86, 76], [76, 74], [97, 76]] as const) {
      expect(grid.deck[at(x, y)]).toBe(6);
      expect(grid.bridge[at(x, y)]).toBe(id);
    }
    for (const [x, y] of [[86, 73], [86, 77], [75, 74], [98, 76]] as const) expect(grid.deck[at(x, y)]).toBe(-1);
    for (const [x, y] of [[64, 69], [66, 69]] as const) expect(grid.deck[at(x, y)]).toBeGreaterThanOrEqual(0); // BRIDGEB2 line (65, 67..71)
    for (const [x, y] of [[63, 69], [67, 69], [65, 66], [65, 72]] as const) expect(grid.deck[at(x, y)]).toBe(-1);
    // A side lane drives the whole bridge at deck height.
    let lane = { x: 75, y: 74, deck: false };
    for (const face of findRoute(grid, lane, { x: 98, y: 74 })!) {
      lane = stepTo(grid, lane, face)!;
      if (lane.x >= 76 && lane.x <= 97) expect(lane).toMatchObject({ y: 74, deck: true });
    }
  }, 30_000);
  it('refuses an invalid tile index instead of silently drawing clear ground', async () => {
    // One LZO literal cell at (1,1), tile 999999, sub-tile 0, height 0.
    const pack = Buffer.from([15, 0, 11, 0, 28, 1, 0, 1, 0, 63, 66, 15, 0, 0, 0, 0, 17, 0, 0]).toString('base64');
    const text = `[Map]\nTheater=TEMPERATE\n[IsoMapPack5]\n1=${pack}\n`;
    const read = (path: string) => path === 'invalid.map' ? Promise.resolve(new TextEncoder().encode(text)) : readFromDir(path);
    const reason = await importBattlefield(read, 'invalid.map').then(() => 'accepted', (error: Error) => error.message);
    expect(reason).toMatch(/cells have no tile art/);
  }, 30_000);

  it('honours map Image overrides and refuses missing art in its theater', async () => {
    const source = MixFile.parse(await readFromDir('Hills.mmx')).read('hills.map')!;
    const text = new TextDecoder().decode(source) + '\n[TerrainTypes]\n999=TESTTREE\n[Terrain]\n100100=TESTTREE\n[TESTTREE]\nImage=MISSING_TEST_ART\n';
    const read = (path: string) => path === 'custom.map' ? Promise.resolve(new TextEncoder().encode(text)) : readFromDir(path);
    await expect(importBattlefield(read, 'custom.map')).rejects.toThrow(/no art in TEMPERATE for.*TESTTREE/);
  }, 30_000);

  it('warns when dropping units and gameplay overrides including SpecialFlags', async () => {
    const source = MixFile.parse(await readFromDir('Hills.mmx')).read('hills.map')!;
    const text = new TextDecoder().decode(source) + '\n[Units]\n999=Neutral,HTNK,256,100,100,0,Guard,none,0,-1,0,-1,1,0\n[SpecialFlags]\nDestroyableBridges=no\n[General]\nCliffBackImpassability=0\n';
    const read = (path: string) => path === 'custom.map' ? Promise.resolve(new TextEncoder().encode(text)) : readFromDir(path);
    const result = await importBattlefield(read, 'custom.map');
    expect(result.warnings.join(';')).toMatch(/dropped .*units/);
    expect(result.warnings.join(';')).toContain('SpecialFlags');
    expect(result.warnings.join(';')).toContain('General');
    expect(result.grid.bridges.length).toBeGreaterThan(0);
  }, 30_000);

});

describe('importBattlefield', () => {
  it('refuses a map with an unknown theater', async () => {
    const read = async () => new TextEncoder().encode('[Map]\nTheater=MARS\n');
    await expect(importBattlefield(read, 'mars.map')).rejects.toThrow(/Unknown theater: MARS/);
  });
});

describeInstall('the naval grid on the install (#285)', () => {
  it('opens only water on Tsunami: beach and every land type are closed', async () => {
    const { grid } = await importBattlefield(readFromDir, 'Tsunami.mmx'), naval = navalGrid(grid);
    const open = new Set<string>(), closed = new Set<string>();
    grid.land.forEach((land, i) => (drivable(naval, i % grid.width, Math.floor(i / grid.width)) ? open : closed).add(land));
    expect([...open]).toEqual(['Water']);
    for (const land of ['Beach', 'Clear', 'Rough', 'Road', 'Tiberium']) expect(closed).toContain(land);
  }, 30_000);

  it('lets a ship sail under a high bridge on Bay of Pigs but never onto its deck, and walls off the water at an intact low bridge on Oceanside', async () => {
    const bay = navalGrid((await importBattlefield(readFromDir, 'BayOPigs.mmx')).grid);
    // The western bridge's deck runs along y over x 111-113; the ship crosses it along x, on the water.
    let at = { x: 108, y: 143, deck: false };
    const route = findRoute(bay, at, { x: 116, y: 143 })!;
    expect(route).toHaveLength(8);
    for (const face of route) { at = stepTo(bay, at, face)!; expect(at.deck).toBe(false); }
    expect(stepTo(bay, { x: 112, y: 143, deck: true }, 4)).toBeUndefined();

    const ocean = (await importBattlefield(readFromDir, 'Oceansid.mmx')).grid, naval = navalGrid(ocean);
    const low = ocean.bridges.filter((b) => b.kind === 'low');
    expect(low.length).toBe(7);
    for (const b of low) for (const i of b.cells) expect(drivable(naval, i % ocean.width, Math.floor(i / ocean.width))).toBe(false);
  }, 60_000);
});

describeInstall('course obstacles on the install (#289)', () => {
  it('blocks only the Arizona wreck\'s row (0,3)–(2,3) of its 3×6 template, offered on temperate only, and islands and boats on every theater with water', async () => {
    const { grid, obstacleImages } = await importBattlefield(readFromDir, 'Tsunami.mmx');
    const [arizona] = grid.obstacles!['arizona']!.footprints;
    expect(arizona!.cells).toHaveLength(18);
    expect(arizona!.blocked).toEqual([[0, 3], [1, 3], [2, 3]]);
    expect(obstacleImages['arizona']![0]!.width).toBeGreaterThan(0);
    // An island is all shoreline: its every cell is land or beach.
    expect(grid.obstacles!['island-small']!.footprints[0]!.blocked).toHaveLength(16);
    // A cruise ship is 3.1 cells long and 0.6 wide at the Destroyer's scale: centred on its cell and facing east, x -1.05 to 2.05.
    const cruise = grid.obstacles!['cruise']!.footprints;
    expect(cruise).toHaveLength(8);
    expect([...cruise[2]!.blocked].sort((a, b) => a[0] - b[0])).toEqual([[-2, 0], [-1, 0], [0, 0], [1, 0], [2, 0]]);
    expect(obstacleImages['tug']).toHaveLength(8);
    expect(Object.keys((await importBattlefield(readFromDir, 'HighExpR.yro')).grid.obstacles!)).toEqual(['island-small', 'island-long', 'island-tall', 'cruise', 'tug', 'cdest']);
    expect((await importBattlefield(readFromDir, 'MoonPatr.yro')).grid.obstacles).toEqual({});
  }, 60_000);
});
