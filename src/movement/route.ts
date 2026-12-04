import { hullFits, sweepFits, TURN_SAMPLE, turnBy, type Hull, type Pose } from './hull.js';

/** `[HTNK]` in rulesmd: `Speed=6`, `ROT=5`; ships move as the Rhino does. */
const RHINO = { speed: 6, rot: 5 };
/** Speed → leptons/frame (×256/100, truncated) × `GameSpeedBias=1.6`: 24 for the Rhino. */
export const TOP_SPEED = Math.floor((RHINO.speed * 256) / 100) * 1.6;
/** Turn in place, 1/65536 turn a frame. */
export const ROT_PER_TICK = RHINO.rot * 256;

/** A cell on the battlefield grid: x grows south-east on screen, y south-west. */
export interface Cell {
  x: number;
  y: number;
}

/** A cell on one layer: the ground, or the high-bridge deck above it. Occupancy is per spot. */
export interface Spot extends Cell {
  deck: boolean;
}

/**
 * What movement reads from a battlefield: the plain arrays of `battlefield/grid.ts`'s `CellGrid`
 * (index `y * width + x`), so the imported grid is passed straight in.
 */
export interface CellGrid {
  readonly width: number;
  readonly height: number;
  /** Ground `Track=` fraction (1 clear, 0.7 ore…); 0 = impassable. */
  readonly speed: ArrayLike<number>;
  /** Height level 0–15. */
  readonly level: ArrayLike<number>;
  /** TMP ramp type, 0 = flat. */
  readonly ramp: ArrayLike<number>;
  /** Trees, walls, buildings. */
  readonly blocked: ArrayLike<boolean>;
  /** High-bridge deck level (cell level + 4), or -1. */
  readonly deck: ArrayLike<number>;
  /** Speed on a high-bridge deck (rulesmd `[Road]` for the grid's SpeedType); 1 when absent, 0 closes every deck. */
  readonly deckSpeed?: number;
  /** Imported bridge run index, when available. */
  readonly bridge?: ArrayLike<number>;
}

const deckSpeed = (g: CellGrid) => g.deckSpeed ?? 1;

/** True if a tank can be on (x, y) at all: its ground, or an open high-bridge deck above it. */
export const enterable = (g: CellGrid, x: number, y: number) => drivable(g, x, y) || (inside(g, x, y) && g.deck[y * g.width + x]! >= 0 && deckSpeed(g) > 0);

/** Steps for the 8 facings, RA1 order: 0 = north (-y), clockwise. */
export const STEPS: readonly Cell[] = [
  { x: 0, y: -1 }, { x: 1, y: -1 }, { x: 1, y: 0 }, { x: 1, y: 1 },
  { x: 0, y: 1 }, { x: -1, y: 1 }, { x: -1, y: 0 }, { x: -1, y: -1 },
];

const inside = (g: CellGrid, x: number, y: number) => x >= 0 && y >= 0 && x < g.width && y < g.height;

/** True if a tank can stand on the ground of (x, y). */
export function drivable(g: CellGrid, x: number, y: number): boolean {
  if (!inside(g, x, y)) return false;
  const i = y * g.width + x;
  return g.speed[i]! > 0 && !g.blocked[i];
}

/** Height level of a spot. */
export function spotLevel(g: CellGrid, s: Spot): number {
  const i = s.y * g.width + s.x;
  return s.deck ? g.deck[i]! : g.level[i]!;
}

/**
 * RA2's slope planes (`0x47B3A0`, docs/research/ra2-height-level-drawing.md §1), in levels over the
 * cell's x and y in 0..1: [a, b, c, max] for `clamp(a·x + b·y + c, 0, max)`. Index = ramp type − 1.
 */
const SLOPES: readonly (readonly [number, number, number, number])[] = [
  [1, 0, 0, 1], [0, 1, 0, 1], [-1, 0, 1, 1], [0, -1, 1, 1],
  [1, 1, -1, 1], [-1, 1, 0, 1], [-1, -1, 1, 1], [1, -1, 0, 1],
  [1, 1, 0, 1], [-1, 1, 1, 1], [-1, -1, 2, 1], [1, -1, 1, 1],
  [1, 1, 0, 2], [-1, 1, 1, 2], [-1, -1, 2, 2], [1, -1, 1, 2],
  [0, 0, 0.5, 0.5], [0, 0, 0.5, 0.5], [0, 0, 0.5, 0.5], [0, 0, 0.5, 0.5],
];

/** Ground height in levels at a fractional cell position, rising smoothly across the containing cell's ramp. */
export function floorLevel(g: CellGrid, fx: number, fy: number): number {
  const x = Math.floor(fx), y = Math.floor(fy), i = y * g.width + x;
  const s = SLOPES[g.ramp[i]! - 1];
  if (!s) return g.level[i]!;
  const [a, b, c, max] = s;
  return g.level[i]! + Math.min(Math.max(a * (fx - x) + b * (fy - y) + c, 0), max);
}

/** Speed fraction a tank drives at into a spot. */
export function spotSpeed(g: CellGrid, s: Spot): number {
  return s.deck ? deckSpeed(g) : g.speed[s.y * g.width + s.x]!;
}

/** Same level, or one level apart with the lower spot on a ramp (a deck is flat). */
function climbable(fromLevel: number, fromRamp: number, toLevel: number, toRamp: number): boolean {
  const d = toLevel - fromLevel;
  return d === 0 || (d === 1 && fromRamp !== 0) || (d === -1 && toRamp !== 0);
}

/**
 * The spot one step in `face` from `from`, or undefined if a tank can't drive there. A tank at deck
 * height drives onto a neighbouring deck; otherwise it stays on (or under it, on) the ground.
 * Diagonals are allowed between two blocked orthogonals (#18).
 */
export function stepTo(g: CellGrid, from: Spot, face: number): Spot | undefined {
  const x = from.x + STEPS[face]!.x, y = from.y + STEPS[face]!.y;
  if (!inside(g, x, y)) return undefined;
  const i = y * g.width + x, j = from.y * g.width + from.x;
  const level = spotLevel(g, from), ramp = from.deck ? 0 : g.ramp[j]!;
  if (g.deck[i]! >= 0 && deckSpeed(g) > 0 && climbable(level, ramp, g.deck[i]!, 0)) return { x, y, deck: true };
  if (drivable(g, x, y) && climbable(level, ramp, g.level[i]!, g.ramp[i]!)) return { x, y, deck: false };
  return undefined;
}

/** Spot index for per-layer arrays: (y * width + x) * 2 + deck. */
export const spotIndex = (g: CellGrid, s: Spot) => (s.y * g.width + s.x) * 2 + (s.deck ? 1 : 0);

/**
 * 8-neighbour A* where a step costs its travel time: distance (1, or √2 on diagonals) over the
 * entered spot's speed (ADR 0005), times `price(spotIndex)` (occupancy pricing, default 1).
 * Returns the facings (0-7) to step, or undefined when `to` (either layer) can't be reached.
 * A `ship` searches cells × 8 headings (ADR 0011): each step first turns in place, priced at its frames, and
 * only steps whose whole turn and step keep the hull clear of land count.
 */
export function findRoute(g: CellGrid, from: Spot, to: Cell, price?: (spot: number) => number, ship?: { hull: Hull; facing: number }): number[] | undefined {
  const k = ship ? 8 : 1, w = g.width, n = w * g.height * 2 * k;
  const cost = new Float64Array(n).fill(Infinity);
  const via = new Int8Array(n).fill(-1);
  const parent = new Int32Array(n).fill(-1);
  const closed = new Uint8Array(n);
  const start = spotIndex(g, from) * k + (ship ? Math.round(ship.facing / 8192) & 7 : 0);
  // Hull checks repeat across headings and neighbours: memoised per search by half-cell position and sample facing
  // (0 unknown, 1 fits, 2 clips). Not across searches: a bridge going down changes the grid in place.
  const fitted = ship ? new Uint8Array((2 * w + 1) * (2 * g.height + 1) * (65536 / TURN_SAMPLE)) : undefined;
  const fits = (p: Pose) => {
    const key = (Math.round(p.y * 2) * (2 * w + 1) + Math.round(p.x * 2)) * (65536 / TURN_SAMPLE) + p.facing / TURN_SAMPLE;
    if (!fitted![key]) fitted![key] = hullFits(g, ship!.hull, p) ? 1 : 2;
    return fitted![key] === 1;
  };
  // A turn and step from a cell keeps a hull within `reach + radius` of the step, so with water `around` cells every way
  // round (no map edge) it fits without checking: most of open water. Land cells counted by a summed-area table.
  const around = ship ? Math.ceil(ship.hull.reach + ship.hull.radius + 0.5) : 0, sw = w + 1;
  const land = ship ? new Int32Array(sw * (g.height + 1)) : undefined;
  if (land) for (let y = 0; y < g.height; y++) for (let x = 0; x < w; x++) land[(y + 1) * sw + x + 1] = (drivable(g, x, y) ? 0 : 1) + land[y * sw + x + 1]! + land[(y + 1) * sw + x]! - land[y * sw + x]!;
  const openWater = (c: Cell) => {
    const x0 = c.x - around, y0 = c.y - around, x1 = c.x + around + 1, y1 = c.y + around + 1;
    return x0 >= 0 && y0 >= 0 && x1 <= w && y1 <= g.height && land![y1 * sw + x1]! - land![y0 * sw + x1]! - land![y1 * sw + x0]! + land![y0 * sw + x0]! === 0;
  };
  const { heap, push, pop } = minHeap();
  let seq = 0;
  const spotOf = (s: number): Spot => { const c = Math.floor(s / k) >> 1; return { x: c % w, y: Math.floor(c / w), deck: (Math.floor(s / k) & 1) === 1 }; };
  // A ship's heuristic is a tank's exact travel time to `to` (a ship takes a subset of a tank's steps, plus turns),
  // weighted 1.5: found in a fraction of the search over cells × headings.
  // ponytail: routes up to 1.5× the shortest (seen ≤ 3 % on Tsunami); lower the weight if ships visibly wander.
  const toGo = ship && travelTimes(g, to);
  const h = (s: Spot) => {
    if (toGo) return toGo[spotIndex(g, s)]!;
    const dx = Math.abs(s.x - to.x), dy = Math.abs(s.y - to.y);
    return Math.max(dx, dy) + (Math.SQRT2 - 1) * Math.min(dx, dy);
  };

  let goal = -1;
  cost[start] = 0;
  push([h(from), seq++, start]);
  while (heap.length) {
    const [, , s] = pop();
    if (closed[s]) continue;
    const here = spotOf(s);
    if (here.x === to.x && here.y === to.y) { goal = s; break; }
    closed[s] = 1;
    const facing = s === start ? ship?.facing ?? 0 : (s % k) * 8192, clear = ship && openWater(here);
    for (let f = 0; f < 8; f++) {
      const next = stepTo(g, here, f);
      if (!next) continue;
      let turn = 0;
      if (ship) {
        if (!clear && !sweepFits(g, ship.hull, here, facing, f, STEPS[f]!, fits)) continue;
        turn = (Math.ceil(Math.abs(turnBy(facing, f * 8192)) / ROT_PER_TICK) * TOP_SPEED) / 256; // frames turning, in cells sailed
      }
      const ns = spotIndex(g, next) * k + (ship ? f : 0);
      const gc = cost[s]! + turn + ((f & 1 ? Math.SQRT2 : 1) / spotSpeed(g, next)) * (price?.(spotIndex(g, next)) ?? 1);
      if (gc < cost[ns]! && h(next) < Infinity) {
        cost[ns] = gc;
        via[ns] = f;
        parent[ns] = s;
        push([gc + h(next) * (ship ? 1.5 : 1), seq++, ns]);
      }
    }
  }
  if (goal < 0) return undefined;
  const facings: number[] = [];
  for (let s = goal; s !== start; ) {
    facings.push(via[s]!);
    s = parent[s]!;
  }
  return facings.reverse();
}


type Entry = [number, number, number]; // [key, seq, spot]

/** A binary min-heap on [key, seq] with lazy deletion. */
// ponytail: fine for ≤ 512×512 battlefields.
function minHeap() {
  const heap: Entry[] = [];
  const less = (a: Entry, b: Entry) => a[0] < b[0] || (a[0] === b[0] && a[1] < b[1]);
  const push = (item: Entry) => {
    heap.push(item);
    for (let i = heap.length - 1; i > 0; ) {
      const p = (i - 1) >> 1;
      if (!less(heap[i]!, heap[p]!)) break;
      [heap[i], heap[p]] = [heap[p]!, heap[i]!];
      i = p;
    }
  };
  const pop = () => {
    const top = heap[0]!, last = heap.pop()!;
    if (heap.length) {
      heap[0] = last;
      for (let i = 0; ; ) {
        const l = 2 * i + 1, r = l + 1;
        let m = i;
        if (l < heap.length && less(heap[l]!, heap[m]!)) m = l;
        if (r < heap.length && less(heap[r]!, heap[m]!)) m = r;
        if (m === i) break;
        [heap[i], heap[m]] = [heap[m]!, heap[i]!];
        i = m;
      }
    }
    return top;
  };
  return { heap, push, pop };
}

/** Travel times by grid and goal, while the grid's passability (`stamp`) stays the same: a bridge changes it in place. */
const timesCache = new WeakMap<CellGrid, { stamp: number; byGoal: Map<number, Float64Array> }>();

/** A cheap hash of what passability reads: speeds, blockers and decks. */
function stamp(g: CellGrid): number {
  let h = 0;
  for (let i = 0; i < g.width * g.height; i++) h = (Math.imul(h, 31) + Math.round(g.speed[i]! * 100) * 7 + (g.blocked[i] ? 3 : 0) + g.deck[i]! + 1) | 0;
  return h;
}

/** A tank's travel time (as `findRoute` prices it, unoccupied) from every spot to `to`, by spot index: Dijkstra back from `to`. */
function travelTimes(g: CellGrid, to: Cell): Float64Array {
  const now = stamp(g);
  let cached = timesCache.get(g);
  if (cached?.stamp !== now) timesCache.set(g, (cached = { stamp: now, byGoal: new Map() }));
  const key = to.y * g.width + to.x;
  if (!cached.byGoal.has(key)) cached.byGoal.set(key, searchTimes(g, to));
  return cached.byGoal.get(key)!;
}

function searchTimes(g: CellGrid, to: Cell): Float64Array {
  const w = g.width, time = new Float64Array(w * g.height * 2).fill(Infinity), { heap, push, pop } = minHeap();
  for (const deck of [false, true]) { const s = spotIndex(g, { ...to, deck }); time[s] = 0; push([0, 0, s]); }
  while (heap.length) {
    const [t, , s] = pop();
    if (t > time[s]!) continue;
    const c = s >> 1, here: Spot = { x: c % w, y: Math.floor(c / w), deck: (s & 1) === 1 };
    for (let f = 0; f < 8; f++) for (const deck of [false, true]) {
      const from: Spot = { x: here.x - STEPS[f]!.x, y: here.y - STEPS[f]!.y, deck }, to = stepTo(g, from, f);
      if (!to || to.deck !== here.deck || from.x < 0 || from.y < 0 || from.x >= w || from.y >= g.height) continue;
      const ft = t + (f & 1 ? Math.SQRT2 : 1) / spotSpeed(g, here), fs = spotIndex(g, from);
      if (ft < time[fs]!) { time[fs] = ft; push([ft, 0, fs]); }
    }
  }
  return time;
}
