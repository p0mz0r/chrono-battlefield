import { describe, expect, it } from 'vitest';
import type { CellGrid } from '../battlefield/grid.js';
import { mapHash, type CourseFile, type CourseObstacle } from './course.js';
import { closestSegment, createHistory, freeMapName, inspectCourse, mapUpload, trialKey, type CourseDraft } from './editorModel.js';

const bytes = new TextEncoder().encode('map');
const grid: CellGrid = {
  width: 12, height: 12, land: Array(144).fill('Clear'), speed: Array(144).fill(1),
  level: Array(144).fill(0), ramp: Array(144).fill(0), blocked: Array(144).fill(false),
  deck: Array(144).fill(-1), deckSpeed: 1, float: { speed: Array(144).fill(1), deckSpeed: 0 }, bridge: Array(144).fill(-1), bridges: [],
};
const file = (): CourseFile => ({
  name: 'Loop', map: 'test.map', mapHash: mapHash(bytes), source: 'install', author: 'Westwood', link: '',
  startGrid: [[1, 1], [2, 1], [3, 1], [4, 1], [5, 1], [1, 2], [2, 2], [3, 2], [4, 2], [5, 2]],
  waypoints: [[9, 2], [9, 9], [2, 9]], laps: [{ from: 0, to: 2, count: 3 }], finish: [1, 8], bridges: [],
});

it('validates placements and lap sections before saving', () => {
  expect(inspectCourse(file(), bytes, grid).errors).toEqual([]);
  const invalid = file();
  invalid.startGrid[1] = [1, 1];
  invalid.startGrid[2] = [0, 0]; grid.blocked[0] = true;
  invalid.startGrid[3] = [6, 6]; grid.bridge[78] = 0; grid.bridges.push({ kind: 'low', cells: [78] });
  invalid.waypoints[0] = [7, 7]; grid.deck[91] = 4;
  invalid.laps.push({ from: 1, to: 2, count: 2 });
  expect(inspectCourse(invalid, bytes, grid).errors.join(' ')).toMatch(/distinct.*drivable.*bridge.*deck.*overlap/i);
});

it('places a war factory only where its 5×3 foundation has room: flat clear ground, off the course and other factories, with a way out', () => {
  const open: CellGrid = { ...grid, width: 20, height: 20, speed: Array(400).fill(1), level: Array(400).fill(0), ramp: Array(400).fill(0),
    blocked: Array(400).fill(false), deck: Array(400).fill(-1), bridge: Array(400).fill(-1), bridges: [] };
  const draft = { ...file(), waypoints: [[17, 2], [17, 17], [2, 17]] as [number, number][], laps: [], finish: [1, 15] as [number, number], factories: [[6, 6], [12, 6]] as [number, number][] };
  expect(inspectCourse(draft, bytes, open).errors).toEqual([]); // side by side inside the loop, the first's door clear of the second
  draft.factories = [[6, 6], [9, 4], [1, 0], [17, 6], [6, 10], [6, 13], [0, 4], [1, 7]];
  open.level[11 * 20 + 7] = 1; // one cell of the fifth raised
  open.blocked[13 * 20 + 10] = true; // a tree under the sixth
  open.blocked[5 * 20 + 5] = true; // a tree on the seventh's door, the cell east of its middle
  expect(inspectCourse(draft, bytes, open).errors).toEqual([
    // The start check drives the course's own grid, so starts walled in under the third factory can't leave.
    'Start 2 cannot reach the course.', 'Start 3 cannot reach the course.', 'Start 4 cannot reach the course.',
    'War factory 2 overlaps another.', 'War factory 3 is on the course.' /* the start grid */, 'War factory 4 does not fit on the map.',
    'War factory 5 needs flat ground.', 'War factory 6 needs clear drivable ground.', 'War factory 7 needs a clear way out on its east side.',
    'War factory 8 needs a clear way out on its east side.', // its door is the first factory's foundation
  ]);
});

it('reports an empty start grid without exposing a loader error', () => {
  const draft = file();
  draft.startGrid = [];
  expect(inspectCourse(draft, bytes, grid).errors).toEqual(['Place exactly 10 start cells.']);
});

it('asks for a finish on a new course instead of placing one', () => {
  const { finish: _, ...draft } = file();
  expect(inspectCourse(draft, bytes, grid).errors).toEqual(['Place the finish.']);
});

it('undoes exactly, removing a key the earlier snapshot lacks', () => {
  const { finish: _, ...rest } = file(), draft: CourseDraft = rest;
  const history = createHistory(draft);
  draft.finish = [1, 8]; history.record(draft);
  expect(history.step(draft, -1)).toBe(true);
  expect('finish' in draft).toBe(false);
  expect(history.step(draft, -1)).toBe(false);
  expect(history.step(draft, 1)).toBe(true);
  expect(draft.finish).toEqual([1, 8]);
});

it('records typing in one field as one step', () => {
  const draft = file(), history = createHistory(draft);
  for (const name of ['L', 'Lo', 'Loo']) { draft.name = name; history.record(draft, 'name'); }
  draft.author = 'Me'; history.record(draft, 'author');
  history.step(draft, -1);
  expect(draft.name).toBe('Loo');
  history.step(draft, -1);
  expect(draft.name).toBe('Loop');
  expect(history.canUndo).toBe(false);
});

it('updates time and ignores a low bridge with no water to cross', () => {
  const one = file();
  grid.bridge[33] = grid.bridges.length; grid.bridges.push({ kind: 'low', cells: [33] }); // (9, 2) in open ground
  const report = inspectCourse(one, bytes, grid);
  expect(report.errors).toEqual([]);
  expect(report.seconds).toBeGreaterThan(0);
  expect(report.suggestedBridges).toEqual([]);
  one.waypoints = [[2, 3]]; one.laps = [];
  expect(inspectCourse(one, bytes, grid).seconds).toBeLessThan(report.seconds!);
});

it('suggests low bridges the ideal line crosses water on', () => {
  // Water along row 5, low bridges at (9, 5) and (2, 5).
  for (let x = 0; x < 12; x++) grid.speed[60 + x] = 0;
  const ids = [69, 62].map((i) => { grid.speed[i] = 1; grid.bridge[i] = grid.bridges.length; return grid.bridges.push({ kind: 'low', cells: [i] }) - 1; });
  try {
    const one = file();
    expect(inspectCourse(one, bytes, grid).suggestedBridges).toEqual([[9, 5]]);
    one.forks = [{ from: 0, to: 1, via: [[2, 5]] }]; // the fork crosses the western bridge
    expect(inspectCourse(one, bytes, grid).suggestedBridges).toEqual([[9, 5], [2, 5]]);
  } finally {
    for (let x = 0; x < 12; x++) { grid.speed[60 + x] = 1; grid.bridge[60 + x] = -1; }
    grid.bridges.length = ids[0]!;
  }
});

it('suggests a high bridge only when the ideal line is on its deck', () => {
  const id = grid.bridges.length; // (9, 5), between waypoints (9, 2) and (9, 9)
  grid.bridge[69] = id; grid.bridges.push({ kind: 'high', cells: [69] });
  try {
    grid.deck[69] = 4; // overhead: the line drives under it
    expect(inspectCourse(file(), bytes, grid).suggestedBridges).not.toContainEqual([9, 5]);
    grid.deck[69] = 0; // level with the ground: the line drives over it
    expect(inspectCourse(file(), bytes, grid).suggestedBridges).toContainEqual([9, 5]);
  } finally {
    grid.bridge[69] = -1; grid.deck[69] = -1; grid.bridges.pop();
  }
});

it('validates alternate via cells and traces their route to the merge waypoint', () => {
  const one = file();
  one.forks = [{ from: 0, to: 2, via: [[3, 7]] }];
  const report = inspectCourse(one, bytes, grid);
  expect(report.errors).toEqual([]);
  expect(report.course!.forks.get(0)!.via).toEqual([{ x: 3, y: 7 }]);
  expect(report.course!.forks.get(3)!.via).toEqual([{ x: 3, y: 7 }]); // repeated lap
  expect(report.course!.forks.get(0)!.to).toBe(2);
  one.forks.push({ from: 0, to: 1, via: [[0, 0]] });
  grid.blocked[0] = true;
  expect(inspectCourse(one, bytes, grid).errors.join(' ')).toMatch(/unique split.*not drivable/i);
  one.forks[0]!.weight = 101;
  expect(inspectCourse(one, bytes, grid).errors.join(' ')).toMatch(/weight from 0 to 100/i);
  const crossing = file();
  crossing.laps = [{ from: 0, to: 1, count: 2 }];
  crossing.forks = [{ from: 0, to: 2, via: [[3, 7]] }];
  expect(inspectCourse(crossing, bytes, grid).errors.join(' ')).toMatch(/crosses a lap boundary/i);
});

it('reuses an identical uploaded map and never replaces a different one silently', () => {
  const a = new TextEncoder().encode('map a'), b = new TextEncoder().encode('map b');
  expect(mapUpload(undefined, a)).toBe('write');
  expect(mapUpload(a, a.slice())).toBe('same');
  expect(mapUpload(a, b)).toBe('conflict');
  const taken = new Set(['oasis.map', 'oasis-2.map']);
  expect(freeMapName('oasis.map', (name) => taken.has(name))).toBe('oasis-3.map');
});

it('inserts a route waypoint between the closest two existing points', () => {
  const path = [{ x: 0, y: 0 }, { x: 0, y: 10 }, { x: 10, y: 10 }, { x: 10, y: 0 }];
  expect(closestSegment(path, { x: 1, y: 4 })).toBe(0);
  expect(closestSegment(path, { x: 5, y: 9 })).toBe(1);
  expect(closestSegment(path, { x: 9, y: 4 })).toBe(2);
});

it('gives C and the digits to the camera while a trial race is going, and the digits back to the tools otherwise', () => {
  const going = { trial: true, phase: 'racing' } as const;
  expect(trialKey(going, 'c')).toBe('camera');
  expect(trialKey(going, 'C')).toBe('camera');
  expect(trialKey(going, '5')).toBe(4); // 5th place
  expect(trialKey(going, '0')).toBe(9); // 10th
  expect(trialKey({ trial: true, phase: 'countdown' }, '1')).toBe(0);
  expect(trialKey(going, 'x')).toBeUndefined();
  expect(trialKey({ trial: true, phase: 'results' }, '1')).toBeUndefined();
  expect(trialKey({ trial: true, phase: 'results' }, 'c')).toBeUndefined();
  expect(trialKey({ trial: false, phase: 'racing' }, '1')).toBeUndefined();
});

it('lists the cells a ship cannot enter when the course turns naval, keeping every one, and none once it is land again', () => {
  const water: CellGrid = { ...grid, float: { speed: Array(144).fill(1), deckSpeed: 0 } };
  water.float.speed[1 * 12 + 1] = 0; // start 1 on a beach
  water.float.speed[9 * 12 + 9] = 0; // waypoint 2 on an island
  const draft = { ...file(), type: 'naval' as const }, placed = JSON.stringify(draft);
  expect(inspectCourse(draft, bytes, water).errors).toEqual(['Start 1 is not drivable.', 'Waypoint 2 is not drivable.', 'Course "Loop": 9,9 can\'t be reached from 9,2']);
  expect(JSON.stringify(draft)).toBe(placed);
  delete (draft as CourseDraft).type;
  expect(inspectCourse(draft, bytes, water).errors).toEqual([]);
});

describe('a naval course', () => {
  /** 24×24 water, `open(x, y)` saying which cells are water. */
  const sea = (open: (x: number, y: number) => boolean): CellGrid => {
    const speed = Array.from({ length: 576 }, (_, i) => (open(i % 24, Math.floor(i / 24)) ? 1 : 0));
    return { ...grid, width: 24, height: 24, land: Array(576).fill('Clear'), speed: Array(576).fill(1), level: Array(576).fill(0), ramp: Array(576).fill(0),
      blocked: Array(576).fill(false), deck: Array(576).fill(-1), float: { speed, deckSpeed: 0 }, bridge: Array(576).fill(-1), bridges: [] };
  };
  const spread: [number, number][] = [[2, 2], [4, 2], [6, 2], [8, 2], [10, 2], [2, 5], [4, 5], [6, 5], [8, 5], [10, 5]];
  const naval = (startGrid = spread): CourseFile => ({ ...file(), type: 'naval', startGrid, waypoints: [[20, 4]], laps: [], finish: [20, 18] });

  it('needs room for ten ships on the start grid, clear of land and each other', () => {
    const water = sea(() => true);
    expect(inspectCourse(naval(), bytes, water).errors).toEqual([]);
    const cramped = naval([...spread.slice(0, 9), [3, 2]]); // a ship's length behind start 1's bow
    expect(inspectCourse(cramped, bytes, water).errors).toEqual(['Start 1 is too close to start 10 for two ships.', 'Start 2 is too close to start 10 for two ships.', 'Start 10 is too close to start 1 for two ships.']);
    const ashore = sea((x, y) => !(x === 2 && y === 1)); // land just north of start 1, whose hull points east
    expect(inspectCourse(naval(), bytes, ashore).errors).toEqual([]);
    const beached = sea((x, y) => !(x === 3 && y === 2)); // land at start 1's bow and start 2's stern
    expect(inspectCourse(naval(), bytes, beached).errors).toEqual(['Start 1 has no room for a ship.', 'Start 2 has no room for a ship.']);
  });

  it('places a naval shipyard only on open water: its 4×4 foundation and the cell east of it its squids swim out of', () => {
    const island = sea((x, y) => !(x >= 14 && x < 18 && y >= 9 && y < 13)); // land at (14-17, 9-12)
    const draft = { ...naval(), factories: [[6, 14]] as [number, number][] };
    expect(inspectCourse(draft, bytes, island).errors).toEqual([]);
    draft.factories = [[6, 14], [14, 9], [10, 8]]; // the third's squids would swim out at (14, 10), onto the land
    expect(inspectCourse(draft, bytes, island).errors).toEqual(['Naval shipyard 2 needs open water.', 'Naval shipyard 3 needs a clear way out on its east side.']);
  });

  it('rejects a route a ship can only take by clipping a bend too tight for its hull', () => {
    // The start basin drains south through a one-cell channel that bends east at (5, 15) into the finish basin.
    const basins = (x: number, y: number) => (y < 8 && x < 12) || (x >= 16 && y >= 12);
    const bend = sea((x, y) => basins(x, y) || (x === 5 && y < 16) || (y === 15 && x >= 5));
    const errors = inspectCourse({ ...naval(), waypoints: [] }, bytes, bend).errors;
    expect(errors).toHaveLength(10);
    expect(errors[0]).toBe('Start 1: a ship can\'t sail to 20,18.');
    // Widened into a basin where it bends, the channel is sailable.
    const turning = sea((x, y) => basins(x, y) || (x === 5 && y < 16) || (y === 15 && x >= 5) || (x >= 3 && x <= 7 && y >= 13 && y <= 17));
    expect(inspectCourse({ ...naval(), waypoints: [] }, bytes, turning).errors).toEqual([]);
  });

  describe('bridges (#290)', () => {
    // A wall down x = 12, open at y = 20–22. Low bridges A (y = 3–5) and B (y = 14–16) span gaps in it; C stands in a corner
    // of land; a high bridge H crosses the start basin.
    const strait = () => {
      const g = sea((x, y) => x !== 12 || (y >= 20 && y <= 22));
      const add = (kind: 'low' | 'high', cells: [number, number][]) => {
        const id = g.bridges.length, at = cells.map(([x, y]) => y * 24 + x);
        for (const i of at) { g.bridge[i] = id; if (kind === 'high') g.deck[i] = 4; }
        g.bridges.push({ kind, cells: at });
      };
      add('low', [[12, 14], [12, 15], [12, 16]]); // B, first in the map
      add('low', [[12, 3], [12, 4], [12, 5]]); // A
      add('low', [[23, 0]]); // C
      add('high', [[6, 9], [7, 9], [8, 9]]); // H
      return g;
    };

    it('suggests the low bridges whose collapse shortens the line, ordered by where the shortcut joins it', () => {
      const g = strait(), before = JSON.stringify(g);
      expect(inspectCourse(naval(), bytes, g).suggestedBridges).toEqual([[12, 3], [12, 14]]);
      expect(JSON.stringify(g)).toBe(before); // every bridge left standing
    });

    it('refuses a high bridge in play', () => {
      expect(inspectCourse({ ...naval(), bridges: [[12, 3], [7, 9]] }, bytes, strait()).errors)
        .toEqual(['B2 is a high bridge: ships sail under it, so it can\'t be in play.']);
    });
  });
});

describe('course obstacles (#289)', () => {
  // A 40×40 sea with a wall down x = 20, but for a gap at y = 18–21. A reef blocks its whole 2×2, a bar its 1×4; the wreck only its middle row.
  const N = 40, sea = (): CellGrid => {
    const g: CellGrid = { ...grid, width: N, height: N, land: Array(N * N).fill('Water'), speed: Array(N * N).fill(0), level: Array(N * N).fill(0), ramp: Array(N * N).fill(0),
      blocked: Array(N * N).fill(false), deck: Array(N * N).fill(-1), float: { speed: Array(N * N).fill(1), deckSpeed: 0 }, bridge: Array(N * N).fill(-1), bridges: [] };
    for (let y = 0; y < N; y++) if (y < 18 || y > 21) g.blocked[y * N + 20] = true;
    g.obstacles = {
      reef: { name: 'Reef', footprints: [{ cells: [[0, 0], [1, 0], [0, 1], [1, 1]], blocked: [[0, 0], [1, 0], [0, 1], [1, 1]] }] },
      bar: { name: 'Bar', footprints: [{ cells: [[0, 0], [0, 1], [0, 2], [0, 3]], blocked: [[0, 0], [0, 1], [0, 2], [0, 3]] }] },
      arizona: { name: 'USS Arizona wreck', footprints: [{ cells: Array.from({ length: 18 }, (_, i) => [i % 3, Math.floor(i / 3)] as [number, number]), blocked: [[0, 3], [1, 3], [2, 3]] }] },
      // A three-cell boat about its centre cell: along y facing north (0), along x facing east (2).
      barge: { name: 'Barge', footprints: Array.from({ length: 8 }, (_, f) => {
        const line: [number, number][] = f % 4 === 2 ? [[-1, 0], [0, 0], [1, 0]] : [[0, -1], [0, 0], [0, 1]];
        return { cells: line, blocked: line };
      }) },
    };
    return g;
  };
  const across = (obstacles: CourseObstacle[]): CourseFile => ({ ...file(), type: 'naval', waypoints: [], laps: [], finish: [34, 34], obstacles,
    startGrid: [2, 6, 10, 14, 18].flatMap((x) => [[x, 3], [x, 8]] as [number, number][]) });

  it('blocks only the Arizona wreck\'s three blocked cells for the race', () => {
    const { course, errors } = inspectCourse(across([{ kind: 'arizona', at: [28, 6] }]), bytes, sea());
    expect(errors).toEqual([]);
    const blocked = Array.from(course!.grid.blocked).flatMap((b, i) => b && i % N !== 20 ? [[i % N, Math.floor(i / N)]] : []);
    expect(blocked).toEqual([[28, 9], [29, 9], [30, 9]]);
  });

  it('refuses an obstacle on land or over a waypoint', () => {
    const g = sea();
    g.land[30 * N + 3] = 'Beach';
    const draft = { ...across([{ kind: 'reef', at: [2, 29] }, { kind: 'reef', at: [29, 25] }]), waypoints: [[30, 26]] as [number, number][] };
    expect(inspectCourse(draft, bytes, g).errors).toContain('Obstacle 1 must be on open water.');
    expect(inspectCourse(draft, bytes, g).errors).toContain('Obstacle 2 covers a start cell, waypoint, fork cell, the finish or a naval shipyard.');
  });

  it('fails validation when an obstacle cuts every route to the finish', () => {
    expect(inspectCourse(across([]), bytes, sea()).errors).toEqual([]);
    expect(inspectCourse(across([{ kind: 'bar', at: [20, 18] }]), bytes, sea()).errors).toEqual([`Course "Loop": 34,34 can't be reached from 2,3`]);
  });

  it('lays a moored boat\'s hull along its facing', () => {
    const blockedOff = (facing: number) => {
      const { course, errors } = inspectCourse(across([{ kind: 'barge', at: [30, 30], facing }]), bytes, sea());
      expect(errors).toEqual([]);
      return Array.from(course!.grid.blocked).flatMap((b, i) => b && i % N !== 20 ? [[i % N, Math.floor(i / N)]] : []);
    };
    expect(blockedOff(0)).toEqual([[30, 29], [30, 30], [30, 31]]);
    expect(blockedOff(2)).toEqual([[29, 30], [30, 30], [31, 30]]);
  });

  it('keeps obstacles off a land course', () => {
    expect(inspectCourse({ ...across([{ kind: 'reef', at: [30, 2] }]), type: 'land' }, bytes, sea()).errors).toContain('Obstacles belong to a naval course.');
  });
});
