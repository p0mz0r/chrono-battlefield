import { navalGrid, type CellGrid as BattlefieldGrid } from '../battlefield/grid.js';
import { drivable, findRoute, stepTo, type Cell, type CellGrid, type Spot } from '../movement/index.js';
import { crc32 } from '../ra2/mix/crc.js';

// A course laid over a battlefield (#10, ADR 0006): plain data, no rendering.

type XY = [number, number];

/** `courses/<name>.json`. Cells are `[x, y]` in RA2 cell coordinates. */
export interface CourseFile {
  name: string;
  /** Map file path: inside the install (`source: 'install'`) or under `courses/maps/` (`'shipped'`). */
  map: string;
  /** `mapHash(bytes)` of the map file; a mismatch is refused. */
  mapHash: string;
  source: 'install' | 'shipped';
  /** The map file's author and where it came from (credit, ADR 0006). */
  author: string;
  link: string;
  /** Ten cells, drivable and off bridges. */
  startGrid: XY[];
  waypoints: XY[];
  /** Alternate route to a later waypoint. Missing `to`/`weight` in older files mean the next waypoint/50%. */
  forks?: { from: number; to?: number; via: XY[]; weight?: number }[];
  /** Waypoint index ranges (inclusive), driven `count` times; non-overlapping. */
  laps: { from: number; to: number; count: number }[];
  finish: XY;
  /** One cell of each bridge in play, `B1`… in the order the ideal line meets them. */
  bridges: XY[];
  /** War factories (#207), naval shipyards on a naval course (#292): the north (top-left) cell of each one's foundation. Missing in older files means none. */
  factories?: XY[];
  /** Land (tanks) or naval (ships, water only). Missing means land, so the editor writes it only for a naval course. */
  type?: 'land' | 'naval';
  /** Course obstacles, on a naval course only. Missing means none. */
  obstacles?: CourseObstacle[];
}

/**
 * A course obstacle (#289): a kind from the battlefield's `grid.obstacles`, the cell it is placed at (a template's north
 * cell, a boat's centre) and, for a boat, its facing in eighths of a turn clockwise from north (missing means 0).
 */
export interface CourseObstacle { kind: string; at: XY; facing?: number }

/** A course's file name: `courses/<slug>.json`. */
export const courseSlug = (name: string) => name.toLowerCase().trim().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

/** Whether untrusted JSON has a course file's shape; install maps are paths inside the install, custom maps plain file names. */
export function isCourseFile(file: unknown): file is CourseFile {
  if (!file || typeof file !== 'object') return false;
  const f = file as Record<string, unknown>;
  const cell = (p: unknown) => Array.isArray(p) && p.length === 2 && p.every((n) => Number.isInteger(n) && n >= 0);
  return typeof f.name === 'string' && !!f.name.trim() && typeof f.mapHash === 'string' && /^crc32:[0-9a-f]{8}$/.test(f.mapHash) &&
    typeof f.map === 'string' && !f.map.includes('..') &&
    (f.source === 'install' ? /^[\w .\-\\/]+\.(mmx|yro|map|yrm|mpr)$/i : f.source === 'shipped' ? /^[\w.-]+\.(map|yrm|mpr)$/i : /$^/).test(f.map) &&
    typeof f.author === 'string' && typeof f.link === 'string' &&
    Array.isArray(f.startGrid) && f.startGrid.length === 10 && Array.isArray(f.waypoints) && Array.isArray(f.laps) && Array.isArray(f.bridges) &&
    [...f.startGrid, ...f.waypoints, f.finish, ...f.bridges].every(cell) &&
    (f.forks === undefined || (Array.isArray(f.forks) && f.forks.every((fork) => fork && typeof fork === 'object' &&
      Number.isInteger(fork.from) && fork.from >= 0 &&
      (fork.to === undefined || Number.isInteger(fork.to)) &&
      (fork.to ?? fork.from + 1) > fork.from && (fork.to ?? fork.from + 1) < (f.waypoints as unknown[]).length &&
      (fork.weight === undefined || (Number.isInteger(fork.weight) && fork.weight >= 0 && fork.weight <= 100)) &&
      Array.isArray(fork.via) && fork.via.length > 0 && fork.via.every(cell)) &&
      new Set(f.forks.map((fork) => fork.from)).size === f.forks.length)) &&
    (f.type === undefined || f.type === 'land' || f.type === 'naval') &&
    (f.factories === undefined || (Array.isArray(f.factories) && f.factories.every(cell))) &&
    (f.obstacles === undefined || (Array.isArray(f.obstacles) && f.obstacles.every((o) => o && typeof o === 'object' && typeof o.kind === 'string' && cell(o.at) &&
      (o.facing === undefined || (Number.isInteger(o.facing) && o.facing >= 0 && o.facing < 8))))) &&
    f.laps.every((lap) => lap && typeof lap === 'object' && ['from', 'to', 'count'].every((key) => Number.isInteger((lap as Record<string, unknown>)[key])));
}

/** A course loaded over its battlefield's grid. */
export interface Course {
  file: CourseFile;
  startGrid: Cell[];
  /** Waypoints with lap sections unrolled. */
  waypoints: Cell[];
  finish: Cell;
  /** Ground cell indices (`y * width + x`) of the finish area. */
  finishArea: Set<number>;
  /** Ideal line from the start grid through every waypoint to the finish cell. */
  line: LinePoint[];
  /** Distance along the line (cells) at each line point. */
  along: number[];
  /** Distance along the line of each unrolled waypoint. */
  waypointAlong: number[];
  /** Alternate traced legs, indexed by the unrolled split waypoint. */
  forks: Map<number, { to: number; weight: number; via: Cell[]; line: LinePoint[]; along: number[]; length: number }>;
  /** Length of the ideal line in cells. */
  length: number;
  /** War factories: the north cell of each one's foundation. */
  factories: Cell[];
  /** The battlefield grid the race drives on: the map's (its naval grid on a naval course), with every war factory's foundation and obstacle's blocked cells blocked. */
  grid: CellGrid;
}

/** A grid that may carry a battlefield's `Float=` speeds; a naval course needs them. */
export type MapGrid = CellGrid & Partial<Pick<BattlefieldGrid, 'float' | 'obstacles'>>;

/** The grid every tank or ship in a race on `file` drives: the battlefield's own, or its naval grid on a naval course. */
export function courseGrid<G extends MapGrid>(file: Pick<CourseFile, 'name' | 'type'>, grid: G): G {
  if (file.type !== 'naval') return grid;
  if (!grid.float) throw new Error(`Course "${file.name}" is naval, but its battlefield has no water speeds`);
  return navalGrid(grid as G & Pick<BattlefieldGrid, 'float'>);
}

/** A war factory's foundation in cells, x by y (artmd `[NAWEAP] Foundation=5x3`). */
export const FACTORY_SIZE = [5, 3] as const;
/** A naval shipyard's (artmd `[NAYARD] Foundation=4x4`). */
export const SHIPYARD_SIZE = [4, 4] as const;
/** The foundation of a course's war factories: a naval course's are naval shipyards. */
export const foundationOf = (file: Pick<CourseFile, 'type'>): readonly [number, number] => file.type === 'naval' ? SHIPYARD_SIZE : FACTORY_SIZE;
/** The point (cells) a war factory's range is measured from: the middle of its foundation. */
export const factoryCentre = (f: Cell, size: readonly [number, number]) => ({ x: f.x + size[0] / 2, y: f.y + size[1] / 2 });
/**
 * The cell a war factory's terror drones drive out onto: in front of its vehicle bay door, east of its middle row. A naval
 * shipyard's squids swim out of the same place, its offset (4, 2), as RA2 launches a sub (docs/research/naval-effects-in-game.md on research/naval-effects-in-game).
 */
export const factoryDoor = (f: Cell, size: readonly [number, number]): Spot => ({ x: f.x + size[0], y: f.y + (size[1] >> 1), deck: false });
/** Ground cell indices of a war factory's foundation. */
export const factoryCells = (grid: { width: number }, f: Cell, size: readonly [number, number]) => Array.from({ length: size[0] * size[1] }, (_, i) => (f.y + Math.floor(i / size[0])) * grid.width + f.x + i % size[0]);

/** Ground cell indices an obstacle covers and those of them it blocks; throws if the battlefield has no such kind or it leaves the map. */
export function obstacleCells(grid: MapGrid, o: CourseObstacle): { covered: number[]; blocked: number[] } {
  const kind = grid.obstacles?.[o.kind], footprint = kind?.footprints[o.facing ?? 0];
  if (!kind || !footprint) throw new Error(`Obstacle "${o.kind}" isn't available on this battlefield${kind ? ' at that facing' : ''}`);
  const index = ([dx, dy]: XY) => {
    const x = o.at[0] + dx, y = o.at[1] + dy;
    if (x < 0 || y < 0 || x >= grid.width || y >= grid.height) throw new Error(`Obstacle "${kind.name}" at ${o.at[0]},${o.at[1]} doesn't fit on the map`);
    return y * grid.width + x;
  };
  return { covered: footprint.cells.map(index), blocked: footprint.blocked.map(index) };
}

/** The facing a tank or ship starts on at start cell `c`: toward `first`, the first waypoint (or the finish). */
export const startFacing = (c: Cell, first: Cell) => Math.round((Math.atan2(first.x - c.x, c.y - first.y) / (2 * Math.PI)) * 65536) & 0xffff;

/** Finish area radius in cells (3 tanks wide). */
export const FINISH_RADIUS = 1.5;

/** CRC-32 of the map file (the OBS page isn't a secure context, so no `crypto.subtle`). */
export const mapHash = (bytes: Uint8Array) => `crc32:${crc32(bytes).toString(16).padStart(8, '0')}`;

const cell = ([x, y]: XY): Cell => ({ x, y });

/** Lap sections repeated into one flat waypoint list. */
function unroll(file: CourseFile): { points: Cell[]; sources: number[] } {
  const out: Cell[] = [], sources: number[] = [];
  for (let i = 0; i < file.waypoints.length; i++) {
    out.push(cell(file.waypoints[i]!)); sources.push(i);
    const lap = file.laps.find((l) => l.to === i);
    if (lap) for (let n = 1; n < lap.count; n++) for (let j = lap.from; j <= lap.to; j++) { out.push(cell(file.waypoints[j]!)); sources.push(j); }
  }
  return { points: out, sources };
}

/** A point of a traced line: a cell centre (cell units, centre = x + 0.5), on the deck or the ground. */
export type LinePoint = { x: number; y: number; deck: boolean };

/**
 * Loads a course over the grid imported from `mapBytes` (its naval grid on a naval course), its war factories' foundations blocked as buildings and
 * its obstacles' land and beach as terrain. Throws on a hash mismatch, an obstacle the battlefield lacks or an unreachable leg.
 */
export function loadCourse(file: CourseFile, mapBytes: Uint8Array, mapGrid: MapGrid): Course {
  const hash = mapHash(mapBytes);
  if (hash !== file.mapHash) throw new Error(`Course "${file.name}" is for another version of ${file.map}: map hash ${hash}, course expects ${file.mapHash}`);
  const raced = courseGrid(file, mapGrid), factories = (file.factories ?? []).map(cell);
  const blockedCells = [...factories.flatMap((f) => factoryCells(raced, f, foundationOf(file))), ...(file.obstacles ?? []).flatMap((o) => obstacleCells(mapGrid, o).blocked)];
  const grid = blockedCells.length ? withBlocked(raced, blockedCells) : raced;
  const { points: waypoints, sources } = unroll(file), finish = cell(file.finish), startGrid = file.startGrid.map(cell);
  // The ideal line through `points`, start grid cell 0 to the finish cell.
  const trace = (points: Cell[], start = startGrid[0]!) => {
    const line = [{ x: start.x + 0.5, y: start.y + 0.5, deck: false }], along = [0], waypointAlong: number[] = [];
    let at: Spot = { ...start, deck: false };
    for (const to of points) {
      const route = findRoute(grid, at, to);
      if (!route) throw new Error(`Course "${file.name}": ${to.x},${to.y} can't be reached from ${at.x},${at.y}`);
      for (const face of route) {
        at = stepTo(grid, at, face)!;
        const p = { x: at.x + 0.5, y: at.y + 0.5, deck: at.deck }, q = line[line.length - 1]!;
        line.push(p);
        along.push(along[along.length - 1]! + Math.hypot(p.x - q.x, p.y - q.y));
      }
      waypointAlong.push(along[along.length - 1]!);
    }
    return { line, along, waypointAlong, length: along[along.length - 1]! };
  };
  const traced = trace([...waypoints, finish]);
  traced.waypointAlong.pop(); // the finish cell
  const forks = new Map<number, { to: number; weight: number; via: Cell[]; line: LinePoint[]; along: number[]; length: number }>();
  for (let i = 0; i < sources.length - 1; i++) {
    const fork = file.forks?.find((f) => f.from === sources[i]);
    if (fork) {
      const merge = fork.to ?? fork.from + 1;
      const to = i + merge - fork.from;
      if (sources[to] !== merge || sources.slice(i, to + 1).some((source, offset) => source !== fork.from + offset)) {
        throw new Error(`Course "${file.name}": fork from waypoint ${fork.from + 1} crosses a lap boundary`);
      }
      const via = fork.via.map(cell);
      forks.set(i, { to, weight: fork.weight ?? 50, via, ...trace([...via, waypoints[to]!], waypoints[i]!) });
    }
  }

  return { file, grid, startGrid, waypoints, forks, finish, finishArea: finishAreaOf(grid, finish), factories, ...traced };
}

/** `grid` with `cells` blocked; every other array is shared, so a bridge going down shows in both. */
function withBlocked<G extends CellGrid>(grid: G, cells: number[]): G {
  const blocked = Array.from(grid.blocked);
  for (const i of cells) blocked[i] = true;
  return { ...grid, blocked };
}

/** Ground cell indices of the finish area around `finish`. */
export function finishAreaOf(grid: CellGrid, finish: Cell): Set<number> {
  const area = new Set<number>(), r = Math.ceil(FINISH_RADIUS);
  for (let y = finish.y - r; y <= finish.y + r; y++) for (let x = finish.x - r; x <= finish.x + r; x++) {
    if (Math.hypot(x - finish.x, y - finish.y) <= FINISH_RADIUS && drivable(grid, x, y) && grid.deck[y * grid.width + x]! < 0) area.add(y * grid.width + x);
  }
  return area;
}

/**
 * Course progress (cells along the ideal line) of a point (cell units) heading for waypoint `next`: the nearest
 * point on the ideal line's leg into that waypoint, so a tank on a self-crossing course stays on its own pass and
 * one that drove off the line picks up where it rejoins.
 */
export function courseProgress(course: Course, x: number, y: number, next: number): number {
  const { line, along } = course;
  const from = course.waypointAlong[next - 1] ?? 0, to = course.waypointAlong[next] ?? course.length;
  return from + projectLine(line, along, x, y, from, to);
}

/** Progress on the chosen alternate leg, scaled onto the main course for fair standings. */
export function forkProgress(course: Course, from: number, x: number, y: number): number {
  const fork = course.forks.get(from)!;
  const start = course.waypointAlong[from]!, end = course.waypointAlong[fork.to]!;
  return start + (fork.length ? projectLine(fork.line, fork.along, x, y, 0, fork.length) / fork.length : 0) * (end - start);
}

function projectLine(line: LinePoint[], along: number[], x: number, y: number, from: number, to: number): number {
  let best = from, bestD = Infinity;
  for (let i = 1; i < line.length; i++) {
    if (along[i]! <= from || along[i - 1]! >= to) continue;
    const a = line[i - 1]!, b = line[i]!, dx = b.x - a.x, dy = b.y - a.y;
    const t = Math.max(0, Math.min(1, ((x - a.x) * dx + (y - a.y) * dy) / (dx * dx + dy * dy)));
    const d = Math.hypot(a.x + dx * t - x, a.y + dy * t - y);
    if (d < bestD) [best, bestD] = [along[i - 1]! + (along[i]! - along[i - 1]!) * t, d];
  }
  return best - from;
}
