import { describe, expect, it } from 'vitest';
import { addTank, createField, findRoute, hullCells, hullFits, moveTank, orderMove, poseOf, SHIP_HULL, type Tank } from '../movement/index.js';
import { navalGrid, type CellGrid } from '../battlefield/grid.js';
import { destroyBridge, repairBridge, repairChannel } from './bridge.js';
import { loadCourse, mapHash, type CourseFile } from './course.js';
import { chat, createRace, endRace, openJoinWindow, simulateRace, tickRace } from './race.js';
import { TICK_HZ } from '../movement/index.js';
import { bridgeLabels } from './view.js';

function grid(rows: string[], kind: 'high' | 'low'): CellGrid {
  const width = rows[0]!.length, cells = rows.join(''), n = cells.length;
  const bridge = Array.from(cells, (c) => c === '=' || c === '+' ? 0 : -1);
  const span = bridge.flatMap((id, i) => id === 0 ? [i] : []);
  return {
    width, height: rows.length, land: new Array(n).fill('Clear'),
    speed: Array.from(cells, (c) => c === '~' || (kind === 'high' && c === '=') ? 0 : 1),
    level: Array.from(cells, (c) => c === '.' && kind === 'high' ? 4 : 0), ramp: new Array(n).fill(0),
    blocked: new Array(n).fill(false), deck: Array.from(cells, (c) => (c === '=' || c === '+') && kind === 'high' ? 4 : -1),
    deckSpeed: 1, float: { speed: new Array(n).fill(0), deckSpeed: 0 }, bridge, bridges: [{ kind, cells: span }],
  };
}

const racer = (tank: Tank, goals: { x: number; y: number }[]) => ({ tank, goals });

describe('bridges in play', () => {
  it('refuses the only crossing without changing passability or moving a tank', () => {
    const g = grid(['~~~~~', '.===.', '~~~~~'], 'high'), field = createField(g, 1);
    const tank = addTank(field, { x: 0, y: 1 });
    expect(findRoute(g, tank.cell, { x: 4, y: 1 })).toBeDefined();
    expect(destroyBridge(g, field, 0, [racer(tank, [{ x: 4, y: 1 }])])).toBe(false);
    expect(g.deck[7]).toBe(4);
    expect(tank.cell).toEqual({ x: 0, y: 1, deck: false });
    expect(findRoute(g, tank.cell, { x: 4, y: 1 })).toBeDefined();
  });

  it.each(['high', 'low'] as const)('removes and restores a %s bridge, moving deck and ground tanks off it', (kind) => {
    const g = grid(['.......', kind === 'high' ? '.=+=...' : '.===...', '.......'], kind), field = createField(g, 1);
    const on = addTank(field, { x: 2, y: 1 });
    if (kind === 'high') on.cell.deck = true;
    const under = kind === 'high' ? addTank(field, { x: 2, y: 1 }) : undefined;
    const other = addTank(field, { x: 0, y: 1 });
    orderMove(field, other, { x: 6, y: 1 });
    const before = g.speed[8];
    expect(destroyBridge(g, field, 0, [racer(on, [{ x: 6, y: 1 }]), ...(under ? [racer(under, [{ x: 6, y: 1 }])] : []), racer(other, [{ x: 6, y: 1 }])])).toBe(true);
    expect(g.bridge[on.cell.y * g.width + on.cell.x]).toBe(-1);
    if (under) expect(g.bridge[under.cell.y * g.width + under.cell.x]).toBe(-1);
    expect(on.cell.deck).toBe(false);
    expect(other.path).toEqual([]);
    expect(g.deck[8]).toBe(-1);
    if (kind === 'low') expect(g.speed[8]).toBe(0);
    repairBridge(g, 0);
    expect(g.deck[8]).toBe(kind === 'high' ? 4 : -1);
    expect(g.speed[8]).toBe(before);
  });

  it('still collapses when a tank occupies the only landing on the entry bank', () => {
    const g = grid(['.===.'], 'low'), field = createField(g, 1);
    const caught = addTank(field, { x: 2, y: 0 });
    const entries = new Map([[caught, { x: 0, y: 0, deck: false }]]);
    const travellers = [racer(caught, [{ x: 0, y: 0 }])];
    expect(destroyBridge(g, field, 0, travellers, entries, true)).toBe(true);
    addTank(field, { x: 0, y: 0 });
    expect(destroyBridge(g, field, 0, travellers, entries)).toBe(true);
    expect(caught.cell).toEqual({ x: 0, y: 0, deck: false });
    expect(caught.ghost).toBe(true);
  });

  it('checks the remaining waypoint leg as well as the finish', () => {
    const g = grid(['~~~~~', '.===.', '.~~~.', '.~~~.'], 'high'), field = createField(g, 1);
    const tank = addTank(field, { x: 0, y: 3 });
    expect(destroyBridge(g, field, 0, [racer(tank, [{ x: 4, y: 1 }, { x: 0, y: 3 }])])).toBe(false);
  });

  it('accepts any reachable cell of the finish area', () => {
    const g = grid(['~~~~~', '.===.', '~~~~~'], 'high'), field = createField(g, 1);
    const tank = addTank(field, { x: 0, y: 1 });
    expect(destroyBridge(g, field, 0, [{ tank, goals: [], finishes: [{ x: 4, y: 1 }, { x: 0, y: 1 }] }])).toBe(true);
  });

  it('spends viewer cooldown only on a successful toggle and locks bridge changes for 10 s', () => {
    const g = grid(['............', '.....==.....', '............', '............'], 'low');
    const map = new TextEncoder().encode('bridge test');
    const file: CourseFile = {
      name: 'Bridge test', map: 'test.map', mapHash: mapHash(map), source: 'shipped', author: 'tests', link: '',
      startGrid: Array.from({ length: 10 }, (_, x): [number, number] => [x, 0]),
      waypoints: [[8, 1]], laps: [], finish: [11, 1], bridges: [[5, 1]],
    };
    const race = createRace(loadCourse(file, map, g), 1);
    openJoinWindow(race, { joinSeconds: 1 });
    chat(race, { viewerId: 'r', name: 'Racer', text: '!rhino' });
    for (let i = 0; i < 4 * TICK_HZ; i++) tickRace(race);
    expect(race.phase).toBe('racing');
    const say = (viewerId: string) => chat(race, { viewerId, name: viewerId, text: '!bridge B1' });
    expect(say('a')).toEqual({ ok: true, reason: 'bridge B1 demolition started' });
    expect(race.feed).toEqual(['a sent Crazy Ivan to bridge B1']);
    expect(g.speed[17]).toBe(1);
    expect(race.bridgeActions).toHaveLength(1);
    expect(say('a')).toEqual({ ok: false, reason: 'ignored' });
    expect(say('b')).toEqual({ ok: false, reason: 'ignored' });
    expect(race.feed).toEqual(['a sent Crazy Ivan to bridge B1']);
    expect(race.cooldowns.has('b')).toBe(false);
    race.frame += 4 * TICK_HZ - 1;
    tickRace(race);
    expect(g.speed[17]).toBe(0);
    expect(race.bridgeActions).toHaveLength(0);
    expect(say('b')).toEqual({ ok: false, reason: 'bridge cooldown 6 s' });
    expect(race.cooldowns.has('b')).toBe(false);
    expect(race.feed.at(-1)).toContain('bridge cooldown 6 s');
    race.frame += 10 * TICK_HZ;
    expect(say('b')).toEqual({ ok: true, reason: 'bridge B1 repair started' });
    expect(race.feed.at(-1)).toBe('b sent an Engineer to bridge B1');
    expect(g.speed[17]).toBe(0);
    race.frame += TICK_HZ - 1;
    tickRace(race);
    expect(g.speed[17]).toBe(1);
    expect(say('b')).toEqual({ ok: false, reason: 'cooldown 59 s' });
  });

  it.each([false, true])('returns a tank crossing during the fuse to its entry end (from right: %s)', (fromRight) => {
    const g = grid(Array.from({ length: 6 }, (_, y) => y === 3 ? '..........=========.....................' : '.'.repeat(40)), 'low');
    g.bridges[0]!.huts = [{ x: 9, y: 2 }, { x: 19, y: 2 }];
    const map = new TextEncoder().encode('fuse crossing');
    const file: CourseFile = {
      name: 'Fuse', map: 'test.map', mapHash: mapHash(map), source: 'shipped', author: 'tests', link: '',
      startGrid: Array.from({ length: 10 }, (_, x): [number, number] => [x, 0]),
      waypoints: [], laps: [], finish: [fromRight ? 0 : 39, 3], bridges: [[10, 3]],
    };
    const race = createRace(loadCourse(file, map, g), 1);
    openJoinWindow(race, { joinSeconds: 1 });
    chat(race, { viewerId: 'r', name: 'Racer', text: '!rhino' });
    for (let i = 0; i < 4 * TICK_HZ; i++) tickRace(race);
    for (const r of race.racers) { r.botNext = Infinity; r.tank!.stunnedUntil = Infinity; }
    const tank = race.racers.find((r) => !r.bot)!.tank!;
    moveTank(race.field, tank, { x: fromRight ? 19 : 9, y: 3, deck: false });
    tank.facing = fromRight ? 49152 : 16384;
    tank.stunnedUntil = 0;
    expect(chat(race, { viewerId: 'v', name: 'Viewer', text: '!bridge B1' }).ok).toBe(true);
    expect(g.bridges[0]!.huts).toContainEqual(race.bridgeActions[0]!.hut);
    expect(race.bridgeActions[0]!.target).toEqual({ ...race.bridgeActions[0]!.hut, deck: false });
    for (let i = 0; i < TICK_HZ; i++) tickRace(race);
    expect(g.bridges[0]!.destroyed).toBeUndefined();
    expect(race.sounds.filter((s) => s === 'bridgeTick')).toHaveLength(1);
    expect(g.bridge[tank.cell.y * g.width + tank.cell.x]).toBe(0);
    tank.stunnedUntil = Infinity;
    for (let i = 0; i < 3 * TICK_HZ - 1; i++) tickRace(race);
    expect(g.speed[3 * g.width + 10]).toBe(1);
    tickRace(race);
    expect(g.bridges[0]!.destroyed).toBe(true);
    expect(tank.cell).toEqual({ x: fromRight ? 19 : 9, y: 3, deck: false });
    expect(tank.ahead).toEqual([]);
    tank.stunnedUntil = 0;
    for (let i = 0; i < 7 * TICK_HZ; i++) tickRace(race);
    expect(fromRight ? tank.cell.x < 9 : tank.cell.x > 19).toBe(true);
  });

  it('checks pending bombs together and cancels actors at race end', () => {
    const g = grid(Array.from({ length: 10 }, (_, y) => y === 3 || y === 6 ? '..===..' : '..~~~..'), 'low');
    const second = [6 * 7 + 2, 6 * 7 + 3, 6 * 7 + 4];
    g.bridges[0]!.cells = g.bridges[0]!.cells.filter((i) => !second.includes(i));
    g.bridges.push({ kind: 'low', cells: second });
    for (const i of second) g.bridge[i] = 1;
    const map = new TextEncoder().encode('two crossings');
    const file: CourseFile = {
      name: 'Two crossings', map: 'test.map', mapHash: mapHash(map), source: 'shipped', author: 'tests', link: '',
      startGrid: Array.from({ length: 10 }, (_, y): [number, number] => [0, y]),
      waypoints: [], laps: [], finish: [6, 5], bridges: [[3, 6], [3, 3]],
    };
    const race = createRace(loadCourse(file, map, g), 1);
    openJoinWindow(race, { joinSeconds: 1 });
    chat(race, { viewerId: 'r', name: 'Racer', text: '!rhino' });
    for (let i = 0; i < 4 * TICK_HZ; i++) tickRace(race);
    const labels = bridgeLabels(file.bridges, { grid: g, objects: [], images: [] }, (x, y) => ({ x, y }));
    expect(labels.map(({ id, text }) => ({ id, text }))).toEqual([{ id: 1, text: 'B1' }, { id: 0, text: 'B2' }]);
    const say = (text: string) => chat(race, { viewerId: text, name: 'Viewer', text });
    expect(say(`!bridge ${labels[0]!.text}`).ok).toBe(true);
    expect(race.bridgeActions[0]!.id).toBe(labels[0]!.id);
    expect(say(`!bridge ${labels[1]!.text}`)).toEqual({ ok: false, reason: 'bridge B2 refused: route to finish lost' });
    expect(race.bridgeActions).toHaveLength(1);
    expect(g.speed[3 * 7 + 3]).toBe(1);
    expect(g.speed[6 * 7 + 3]).toBe(1);
    endRace(race);
    expect(race.bridgeActions).toEqual([]);
    for (let i = 0; i < 5 * TICK_HZ; i++) tickRace(race);
    expect(g.bridges[0]!.destroyed).toBeUndefined();
  });

  it('shows a refused collapse in the feed without spending viewer cooldown', () => {
    const g = grid(Array.from({ length: 10 }, (_, y) => y === 5 ? '.===.' : '.~~~.'), 'high');
    const map = new TextEncoder().encode('one crossing');
    const file: CourseFile = {
      name: 'One crossing', map: 'test.map', mapHash: mapHash(map), source: 'shipped', author: 'tests', link: '',
      startGrid: Array.from({ length: 10 }, (_, y): [number, number] => [0, y]),
      waypoints: [], laps: [], finish: [4, 5], bridges: [[2, 5]],
    };
    const race = createRace(loadCourse(file, map, g), 1);
    openJoinWindow(race, { joinSeconds: 1 });
    chat(race, { viewerId: 'r', name: 'Racer', text: '!rhino' });
    for (let i = 0; i < 4 * TICK_HZ; i++) tickRace(race);
    const result = chat(race, { viewerId: 'v', name: 'Viewer', text: '!bridge B1' });
    expect(result).toEqual({ ok: false, reason: 'bridge B1 refused: route to finish lost' });
    expect(race.feed.at(-1)).toContain(result.reason);
    expect(race.cooldowns.has('v')).toBe(false);
    expect(g.deck[5 * g.width + 2]).toBe(4);
    expect(race.bridgeActions).toEqual([]);
    expect(race.sounds).not.toContain('bridgeTick');
  });
});

describe('bridges on a naval course (#290)', () => {
  /** Two basins either side of a land wall down x = 6–7, joined by a low bridge at y = 3–5 and, with `detour`, by open water at y = 8–10. */
  const strait = (detour: boolean) => {
    const rows = Array.from({ length: detour ? 12 : 9 }, (_, y) => {
      if (y === 0 || y === (detour ? 11 : 8)) return '#'.repeat(14);
      if (y >= 3 && y <= 5) return '#.....==.....#';
      return y >= 8 ? '#............#' : '#.....##.....#';
    });
    const g = grid(rows, 'low'), cells = rows.join('');
    g.float.speed = Array.from(cells, (c) => (c === '.' ? 1 : 0));
    g.float.deckSpeed = 0;
    const sea = navalGrid(g), field = createField(sea, 1, SHIP_HULL);
    return { g, sea, field, strip: g.bridges[0]!.cells };
  };
  const east = { x: 10, y: 4 };
  const sails = (sea: CellGrid, tank: Tank) => findRoute(sea, tank.cell, east, undefined, { hull: SHIP_HULL, facing: tank.facing }) !== undefined;

  it('blowing a low bridge opens its channel, and a ship routes through it', () => {
    const { sea, field, strip } = strait(false);
    const ship = addTank(field, { x: 3, y: 4 }, { facing: 16384 });
    expect(sails(sea, ship)).toBe(false);
    expect(destroyBridge(sea, field, 0, [racer(ship, [east])])).toBe(true);
    expect(strip.map((i) => sea.speed[i])).toEqual(strip.map(() => 1));
    expect(sails(sea, ship)).toBe(true);
  });

  it('refuses a repair that would cut a ship off, leaving the channel open', () => {
    const { sea, field, strip } = strait(false);
    const ship = addTank(field, { x: 3, y: 4 }, { facing: 16384 });
    destroyBridge(sea, field, 0, [racer(ship, [east])]);
    expect(repairChannel(sea, field, 0, [racer(ship, [east])])).toBe(false);
    expect(sea.bridges[0]!.destroyed).toBe(true);
    expect(strip.map((i) => sea.speed[i])).toEqual(strip.map(() => 1));
    expect(sails(sea, ship)).toBe(true);
  });

  it('stands a channel left open in a naval trial back up before a land race on the same battlefield', () => {
    const { g, strip } = strait(false), map = new TextEncoder().encode('strait');
    const file = (type?: 'naval'): CourseFile => ({
      name: 'Strait', map: 'test.map', mapHash: mapHash(map), source: 'shipped', author: 'tests', link: '', type,
      startGrid: Array.from({ length: 10 }, (_, n): [number, number] => [1 + (n % 5), 1 + Math.floor(n / 5)]),
      waypoints: [], laps: [], finish: [3, 6], bridges: [[6, 4]],
    });
    const race = createRace(loadCourse(file('naval'), map, g), 1);
    expect(destroyBridge(race.bridgeGrid!, race.field, 0, [])).toBe(true);
    simulateRace(race, loadCourse(file(), map, g));
    expect(strip.map((i) => g.float.speed[i])).toEqual(strip.map(() => 0));
    expect(strip.map((i) => g.speed[i])).toEqual(strip.map(() => 1));
    expect(g.bridges[0]!.destroyed).toBe(false);
  });

  it('moves a ship whose hull reaches onto the strip clear of it before the bridge closes', () => {
    const { sea, field, strip } = strait(true);
    const ship = addTank(field, { x: 3, y: 4 }, { facing: 16384 });
    destroyBridge(sea, field, 0, [racer(ship, [east])]);
    moveTank(field, ship, { x: 5, y: 4, deck: false }); // bow at x = 6.4, over the strip
    expect(repairChannel(sea, field, 0, [racer(ship, [east])])).toBe(true);
    expect(sea.bridges[0]!.destroyed).toBe(false);
    expect(strip.map((i) => sea.speed[i])).toEqual(strip.map(() => 0));
    const pose = poseOf(ship);
    expect(hullCells(SHIP_HULL, pose, (x, y) => !strip.includes(y * sea.width + x))).toBe(true);
    expect(hullFits(sea, SHIP_HULL, pose)).toBe(true);
    expect(sails(sea, ship)).toBe(true);
  });
});
