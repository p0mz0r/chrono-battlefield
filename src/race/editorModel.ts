import { WATER, type CellGrid } from '../battlefield/grid.js';
import { drivable, findRoute, hullFits, hullsOverlap, SHIP_HULL, spotSpeed, STEPS, type Cell } from '../movement/index.js';
import { courseGrid, factoryCells, factoryDoor, finishAreaOf, foundationOf, loadCourse, mapHash, obstacleCells, startFacing, type Course, type CourseFile, type LinePoint } from './course.js';
import type { Race } from './race.js';

/** The editor's working copy: a new course has no finish until the course maker places one. */
export type CourseDraft = Omit<CourseFile, 'finish'> & { finish?: CourseFile['finish'] };

/**
 * A live inspection of the file the editor will save, against the grid its course type races on (`mapGrid`'s naval grid
 * on a naval course), so switching the type lists every placed cell that no longer fits. The game loader remains the
 * authority for the ideal line.
 */
export function inspectCourse(draft: CourseDraft, bytes: Uint8Array, mapGrid: CellGrid): {
  errors: string[]; course?: Course; seconds?: number; suggestedBridges: [number, number][];
} {
  const errors: string[] = [], grid = courseGrid(draft, mapGrid);
  if (!draft.finish) errors.push('Place the finish.');
  const file = draft as CourseFile; // `finish` is only read once it is placed
  const valid = (p: [number, number] | undefined) => p && Number.isInteger(p[0]) && Number.isInteger(p[1]) &&
    p[0] >= 0 && p[1] >= 0 && p[0] < grid.width && p[1] < grid.height;
  const index = (p: [number, number]) => p[1] * grid.width + p[0];
  const high = (p: [number, number]) => grid.deck[index(p)]! >= 0;
  if (!file.name.trim()) errors.push('Enter a course name.');
  if (file.mapHash !== mapHash(bytes)) errors.push('Map hash differs from the loaded map.');
  if (file.startGrid.length !== 10) errors.push('Place exactly 10 start cells.');
  if (!file.startGrid.length || !file.finish) return { errors: [...errors, ...obstacleErrors(file, mapGrid)], suggestedBridges: [] };
  const seen = new Set<string>();
  for (const [n, p] of file.startGrid.entries()) {
    if (!valid(p)) { errors.push(`Start ${n + 1} is outside the map.`); continue; }
    const key = p.join(',');
    if (seen.has(key)) errors.push(`Start ${n + 1} must be distinct.`);
    seen.add(key);
    if (!drivable(grid, ...p)) errors.push(`Start ${n + 1} is not drivable.`);
    if (grid.bridge[index(p)]! >= 0) errors.push(`Start ${n + 1} is on a bridge.`);
    if (high(p)) errors.push(`Start ${n + 1} is on or under a high bridge deck.`);
  }
  for (const [label, p] of [...file.waypoints.map((p, i) => [`Waypoint ${i + 1}`, p] as const), ['Finish', file.finish] as const]) {
    if (!valid(p)) { errors.push(`${label} is outside the map.`); continue; }
    if (!drivable(grid, ...p)) errors.push(`${label} is not drivable.`);
    if (high(p)) errors.push(`${label} is on or under a high bridge deck.`);
  }
  const forkStarts = new Set<number>();
  for (const [n, fork] of (file.forks ?? []).entries()) {
    const merge = fork.to ?? fork.from + 1;
    if (!Number.isInteger(fork.from) || !Number.isInteger(merge) || fork.from < 0 || merge <= fork.from ||
      merge >= file.waypoints.length || forkStarts.has(fork.from)) errors.push(`Fork ${n + 1} needs a unique split and a later merge waypoint.`);
    if (fork.weight !== undefined && (!Number.isInteger(fork.weight) || fork.weight < 0 || fork.weight > 100)) errors.push(`Fork ${n + 1} needs a weight from 0 to 100%.`);
    forkStarts.add(fork.from);
    if (!fork.via.length) errors.push(`Fork ${n + 1} needs a fork cell.`);
    for (const p of fork.via) {
      if (!valid(p) || !drivable(grid, ...p) || high(p)) errors.push(`Fork ${n + 1} has a fork cell that is not drivable ground.`);
    }
  }
  let last = -1;
  for (const [n, lap] of [...file.laps].sort((a, b) => a.from - b.from).entries()) {
    if (!Number.isInteger(lap.from) || !Number.isInteger(lap.to) || !Number.isInteger(lap.count) ||
      lap.from < 0 || lap.to >= file.waypoints.length || lap.from >= lap.to || lap.count < 2) errors.push(`Lap section ${n + 1} needs two or more waypoints and a count of at least 2.`);
    if (lap.from <= last) errors.push(`Lap section ${n + 1} overlaps another.`);
    last = Math.max(last, lap.to);
    if (valid(file.waypoints[lap.from]) && valid(file.waypoints[lap.to]) &&
      !findRoute(grid, { ...point(file.waypoints[lap.to]!), deck: false }, point(file.waypoints[lap.from]!))) errors.push(`Lap section ${n + 1} cannot close.`);
  }
  const chosen = new Set<number>();
  for (const [n, p] of file.bridges.entries()) {
    if (!valid(p) || grid.bridge[index(p)]! < 0) { errors.push(`B${n + 1} is not a bridge.`); continue; }
    const id = grid.bridge[index(p)]!;
    if (chosen.has(id)) errors.push(`B${n + 1} repeats a bridge.`);
    if (file.type === 'naval' && grid.bridges[id]!.kind === 'high') errors.push(`B${n + 1} is a high bridge: ships sail under it, so it can't be in play.`);
    chosen.add(id);
  }
  try {
    const course = loadCourse(file, bytes, mapGrid);
    const first = file.waypoints[0] ?? file.finish;
    for (const [n, p] of file.startGrid.entries()) if (!findRoute(course.grid, { ...point(p), deck: false }, point(first))) errors.push(`Start ${n + 1} cannot reach the course.`);
    let seconds = 0;
    for (let n = 1; n < course.line.length; n++) {
      const a = course.line[n - 1]!, b = course.line[n]!;
      // Rhino Speed=6, GameSpeedBias=1.6, 30 Hz; add a modest turn allowance.
      seconds += Math.hypot(b.x - a.x, b.y - a.y) * 256 / (Math.floor(6 * 256 / 100) * 1.6 * 30 * spotSpeed(grid, { x: Math.floor(b.x), y: Math.floor(b.y), deck: b.deck })) * 1.15;
    }
    errors.push(...factoryErrors(file, grid), ...obstacleErrors(file, mapGrid), ...(file.type === 'naval' ? shipErrors(course, mapGrid) : []));
    const suggestedBridges = file.type === 'naval' ? shortcuts(file, bytes, mapGrid, course) : crossedBridges(grid, [course.line, ...[...course.forks.values()].map((fork) => fork.line)]);
    return { errors, course, seconds, suggestedBridges };
  } catch (error) {
    errors.push((error as Error).message, ...factoryErrors(file, grid), ...obstacleErrors(file, mapGrid));
    return { errors, suggestedBridges: [] };
  }
}

/**
 * Where war factories have no room: each foundation must fit on the map on flat, clear drivable ground off bridges, overlap
 * no other factory and stay off the start cells and finish area. A factory is a building, so the ideal line routes round it.
 * On a naval course they are naval shipyards, and `grid` (the naval grid) makes that ground open water.
 */
function factoryErrors(file: CourseFile, grid: CellGrid): string[] {
  const errors: string[] = [], taken = new Set<number>(), w = grid.width, size = foundationOf(file), naval = file.type === 'naval';
  const onCourse = new Set([...file.startGrid.map(([x, y]) => y * w + x), ...finishAreaOf(grid, { x: file.finish[0], y: file.finish[1] })]);
  const name = (n: number) => `${naval ? 'Naval shipyard' : 'War factory'} ${n + 1}`;
  for (const [n, [x, y]] of (file.factories ?? []).entries()) {
    const label = name(n), cells = factoryCells(grid, { x, y }, size);
    if (x + size[0] > w || y + size[1] > grid.height) { errors.push(`${label} does not fit on the map.`); continue; }
    if (cells.some((i) => taken.has(i))) errors.push(`${label} overlaps another.`);
    else if (cells.some((i) => !drivable(grid, i % w, Math.floor(i / w)) || grid.bridge[i]! >= 0 || grid.deck[i]! >= 0)) errors.push(`${label} needs ${naval ? 'open water' : 'clear drivable ground'}.`);
    else if (cells.some((i) => grid.ramp[i] || grid.level[i] !== grid.level[cells[0]!])) errors.push(`${label} needs flat ground.`);
    else if (cells.some((i) => onCourse.has(i))) errors.push(`${label} is on the course.`);
    for (const i of cells) taken.add(i);
  }
  // Its terror drones (giant squids) drive (swim) out of the door, which no factory may stand in front of.
  for (const [n, [x, y]] of (file.factories ?? []).entries()) {
    const door = factoryDoor({ x, y }, size), i = door.y * w + door.x;
    if (x + size[0] > w || y + size[1] > grid.height) continue;
    if (!drivable(grid, door.x, door.y) || grid.deck[i]! >= 0 || taken.has(i)) errors.push(`${name(n)} needs a clear way out on its east side.`);
  }
  return errors.sort((a, b) => Number(a.match(/\d+/)![0]) - Number(b.match(/\d+/)![0]));
}

/**
 * Where course obstacles don't belong (#289): each must lie wholly on open, level water off bridges, clear of the start cells, waypoints,
 * fork cells, finish area, naval shipyards and other obstacles.
 */
function obstacleErrors(file: CourseFile, grid: CellGrid): string[] {
  const errors: string[] = [], taken = new Set<number>(), w = grid.width, at = ([x, y]: [number, number]) => y * w + x;
  const onCourse = new Set([...file.startGrid, ...file.waypoints, ...(file.forks ?? []).flatMap((f) => f.via)].map(at));
  if (file.finish) for (const i of finishAreaOf(courseGrid(file, grid), { x: file.finish[0], y: file.finish[1] })) onCourse.add(i);
  for (const f of file.factories ?? []) for (const i of factoryCells(grid, { x: f[0], y: f[1] }, foundationOf(file))) onCourse.add(i);
  if (file.obstacles?.length && file.type !== 'naval') return ['Obstacles belong to a naval course.'];
  for (const [n, o] of (file.obstacles ?? []).entries()) {
    const label = `Obstacle ${n + 1}`;
    let covered: number[];
    try { covered = obstacleCells(grid, o).covered; } catch (error) { errors.push(`${label}: ${(error as Error).message}.`); continue; }
    if (covered.some((i) => grid.land[i] !== 'Water' || grid.blocked[i] || grid.bridge[i]! >= 0 || grid.deck[i]! >= 0)) errors.push(`${label} must be on open water.`);
    else if (covered.some((i) => grid.level[i] !== grid.level[at(o.at)])) errors.push(`${label} needs level water.`);
    else if (covered.some((i) => taken.has(i))) errors.push(`${label} overlaps another.`);
    else if (covered.some((i) => onCourse.has(i))) errors.push(`${label} covers a start cell, waypoint, fork cell, the finish or a naval shipyard.`);
    for (const i of covered) taken.add(i);
  }
  return errors;
}

/**
 * Where ships can't race a naval course (ADR 0011): a start cell without room for a ship at its start facing, clear of land
 * and the other starts, or one from which no ship can sail the waypoints (and every fork) to the finish under full-hull
 * clearance, turns included. All bridges stand, as at the start of every race.
 */
function shipErrors(course: Course, map: CellGrid): string[] {
  // Sailing every start takes a while on a big map: only again once the map or a placement it reads changes, not per keystroke.
  const key = JSON.stringify([course.file.startGrid, course.file.waypoints, course.file.laps, course.file.forks, course.file.finish, course.file.factories, course.file.obstacles]);
  if (lastShipCheck?.map === map && lastShipCheck.key === key) return lastShipCheck.errors;
  const errors: string[] = [], { grid, startGrid, waypoints, finish, forks } = course;
  const poses = startGrid.map((c) => ({ x: c.x + 0.5, y: c.y + 0.5, facing: startFacing(c, waypoints[0] ?? finish) }));
  const arrivals = waypoints.map(() => new Set<number>()); // facings ships reach each waypoint on, where forks set off
  /** Sails `points` from leg `i` on: the first point a ship at `at`, `facing` can't reach, or undefined. Memoised, as every start soon sails the same legs. */
  const sail = (points: Cell[], main = false, memo = new Map<string, Cell | undefined>()) => function from(i: number, at: Cell, facing: number): Cell | undefined {
    if (i === points.length) return undefined;
    const key = `${i},${at.x},${at.y},${facing}`;
    if (!memo.has(key)) {
      const route = findRoute(grid, { ...at, deck: false }, points[i]!, undefined, { hull: SHIP_HULL, facing });
      const on = route?.length ? route.at(-1)! * 8192 : facing;
      if (route && main && i < waypoints.length) arrivals[i]!.add(on);
      memo.set(key, route ? from(i + 1, points[i]!, on) : points[i]);
    }
    return memo.get(key);
  };
  const main = sail([...waypoints, finish], true);
  for (const [n, pose] of poses.entries()) {
    const close = poses.findIndex((p, m) => m !== n && hullsOverlap(SHIP_HULL, pose, p));
    if (!hullFits(grid, SHIP_HULL, pose)) errors.push(`Start ${n + 1} has no room for a ship.`);
    else if (close >= 0) errors.push(`Start ${n + 1} is too close to start ${close + 1} for two ships.`);
    else {
      const stuck = main(0, startGrid[n]!, pose.facing);
      if (stuck) errors.push(`Start ${n + 1}: a ship can't sail to ${stuck.x},${stuck.y}.`);
    }
  }
  for (const [i, fork] of forks) {
    const leg = sail([...fork.via, waypoints[fork.to]!]);
    for (const facing of arrivals[i]!) {
      const stuck = leg(0, waypoints[i]!, facing);
      if (stuck) { errors.push(`A ship can't sail the fork from ${waypoints[i]!.x},${waypoints[i]!.y} to ${stuck.x},${stuck.y}.`); break; }
    }
  }
  lastShipCheck = { map, key, errors };
  return errors;
}
// ponytail: remembers one result; key by map too if the editor ever inspects two maps at once.
let lastShipCheck: { map: CellGrid; key: string; errors: string[] } | undefined;

/** Undo history of draft snapshots; typing in one text field is one step, not one per key. */
export function createHistory(draft: CourseDraft) {
  const steps = [JSON.stringify(draft)];
  let at = 0, typed = '';
  return {
    get canUndo() { return at > 0; },
    get canRedo() { return at < steps.length - 1; },
    /** Records `draft` if it changed; `field` names the text field just typed in, if any. */
    record(draft: CourseDraft, field = '') {
      const snapshot = JSON.stringify(draft);
      if (snapshot === steps[at]) return;
      if (field && field === typed && at === steps.length - 1) steps[at] = snapshot;
      else { steps.splice(at + 1); steps.push(snapshot); at++; }
      typed = field;
    },
    /** Moves `by` steps (-1 undo, +1 redo) and makes `draft` exactly that snapshot; false past either end. */
    step(draft: CourseDraft, by: number): boolean {
      if (at + by < 0 || at + by >= steps.length) return false;
      at += by; typed = '';
      for (const key of Object.keys(draft)) delete draft[key as keyof CourseDraft]; // a key the snapshot lacks (`finish`) goes too
      Object.assign(draft, JSON.parse(steps[at]!));
      return true;
    },
  };
}

const point = ([x, y]: [number, number]) => ({ x, y });

/**
 * One cell of each bridge the lines cross, in the order they meet them (the ideal line, then fork routes): a high bridge on its deck, a low one from
 * one shore to another. Decks overhead and the leftover pieces of a map's broken bridges don't count.
 */
function crossedBridges(grid: CellGrid, lines: readonly (readonly LinePoint[])[]): [number, number][] {
  const crossed: [number, number][] = [], seen = new Set<number>();
  const at = (p: LinePoint) => Math.floor(p.y) * grid.width + Math.floor(p.x);
  for (const line of lines) {
    for (let s = 0, e = 0; s < line.length; s = e + 1) {
      const id = grid.bridge[at(line[s]!)]!;
      for (e = s; e + 1 < line.length && grid.bridge[at(line[e + 1]!)] === id; e++);
      if (id < 0 || seen.has(id)) continue;
      const bridge = grid.bridges[id]!;
      const across = bridge.kind === 'high' ? line.slice(s, e + 1).some((p) => p.deck)
        : s > 0 && e + 1 < line.length && !besideBridge(grid, bridge.cells, at(line[s - 1]!), at(line[e + 1]!));
      if (across) { seen.add(id); crossed.push([Math.floor(line[s]!.x), Math.floor(line[s]!.y)]); }
    }
  }
  return crossed;
}

/**
 * One cell of each low bridge whose collapse shortens a naval course's ideal line (#290), ordered by where the shortened line
 * crosses it. Every race starts with them all standing (an intact low bridge is a wall across the water), so each is a shortcut
 * chat can open. Each is opened in turn on `mapGrid`'s water speeds, which the course grid shares, then closed again.
 */
// ponytail: re-traces the course once per low bridge on every inspection; cache like `shipErrors` if editing a many-bridged map lags.
function shortcuts(file: CourseFile, bytes: Uint8Array, mapGrid: CellGrid, course: Course): [number, number][] {
  const speed = mapGrid.float!.speed, w = mapGrid.width, found: [number, [number, number]][] = [];
  for (const [id, bridge] of mapGrid.bridges.entries()) {
    if (bridge.kind !== 'low') continue;
    const intact = bridge.cells.map((i) => speed[i]!);
    for (const i of bridge.cells) speed[i] = WATER;
    try {
      const { line, along, length } = loadCourse(file, bytes, mapGrid);
      const at = line.findIndex((p) => mapGrid.bridge[Math.floor(p.y) * w + Math.floor(p.x)] === id);
      if (length < course.length - 1e-6 && at >= 0) found.push([along[at]!, [Math.floor(line[at]!.x), Math.floor(line[at]!.y)]]);
    } finally {
      bridge.cells.forEach((i, n) => { speed[i] = intact[n]!; });
    }
  }
  return found.sort((a, b) => a[0] - b[0]).map(([, cell]) => cell);
}

/** Whether cells `from` and `to` connect through drivable ground beside the bridge, i.e. without crossing it. */
function besideBridge(grid: CellGrid, cells: number[], from: number, to: number): boolean {
  const w = grid.width, bridge = new Set(cells);
  const onBridge = (x: number, y: number) => x >= 0 && x < w && bridge.has(y * w + x);
  const reached = new Set([from]), stack = [from];
  while (stack.length) {
    const i = stack.pop()!, x = i % w, y = (i - x) / w;
    if (i === to) return true;
    for (const d of STEPS) {
      const nx = x + d.x, ny = y + d.y, j = ny * w + nx;
      if (reached.has(j) || onBridge(nx, ny) || !drivable(grid, nx, ny) || !STEPS.some((n) => onBridge(nx + n.x, ny + n.y))) continue;
      reached.add(j); stack.push(j);
    }
  }
  return false;
}

/** Index of the closest path segment; also the insertion index for a new via waypoint. */
export function closestSegment(path: readonly { x: number; y: number }[], at: { x: number; y: number }): number {
  let best = 0, distance = Infinity;
  for (let i = 0; i < path.length - 1; i++) {
    const a = path[i]!, b = path[i + 1]!, dx = b.x - a.x, dy = b.y - a.y;
    const t = Math.max(0, Math.min(1, ((at.x - a.x) * dx + (at.y - a.y) * dy) / (dx * dx + dy * dy || 1)));
    const d = (at.x - a.x - t * dx) ** 2 + (at.y - a.y - t * dy) ** 2;
    if (d < distance) { distance = d; best = i; }
  }
  return best;
}

/** Uploading a custom map over `existing` (undefined: no file of that name): write it, reuse the identical file, or ask first. */
export function mapUpload(existing: Uint8Array | undefined, incoming: Uint8Array): 'write' | 'same' | 'conflict' {
  if (!existing) return 'write';
  return existing.length === incoming.length && existing.every((byte, i) => byte === incoming[i]) ? 'same' : 'conflict';
}

/** `name-2.map`, `name-3.map`… : the first that isn't taken. */
export function freeMapName(name: string, taken: (name: string) => boolean): string {
  const dot = name.lastIndexOf('.');
  for (let n = 2; ; n++) {
    const next = `${name.slice(0, dot)}-${n}${name.slice(dot)}`;
    if (!taken(next)) return next;
  }
}

/**
 * What a key does to the camera while a trial race is going (#244): `C` toggles Director, a digit follows that place
 * (1 first … 9 ninth, 0 tenth). Undefined otherwise, so the digits pick tools again once the race is over.
 */
export function trialKey(race: Pick<Race, 'trial' | 'phase'>, key: string): 'camera' | number | undefined {
  if (!race.trial || !['countdown', 'racing'].includes(race.phase)) return undefined;
  if (key.toLowerCase() === 'c') return 'camera';
  return /^[0-9]$/.test(key) ? (Number(key) + 9) % 10 : undefined;
}
