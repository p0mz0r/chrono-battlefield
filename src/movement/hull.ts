import { drivable, type Cell, type CellGrid } from './route.js';

// Ship hulls (ADR 0011): a capsule along the keel, checked against land cell squares and other hulls by
// circles sampled down its keel. Positions in cells (cell centre = x + 0.5), facings in 1/65536 turn.

/** A ship's hull: a capsule `reach` cells either way of its centre along the keel, `radius` cells either side. */
export interface Hull {
  readonly reach: number;
  readonly radius: number;
}

/**
 * The Allied Destroyer as drawn: `SHIP_FOOTPRINT_PX` (108 px) at 60 px a cell along the hull is 1.8 cells long,
 * and `dest.vxl`'s bounds are 0.45 as wide as long (45.3 by 101.5): 0.8 cells.
 */
export const SHIP_HULL: Hull = { reach: 0.5, radius: 0.4 };

/** Where a hull stands: its centre in cells and its facing (0 = north, -y, clockwise). */
export interface Pose {
  x: number;
  y: number;
  facing: number;
}

/** Keel samples this far apart (cells): a hull edge between two is at most 0.003 cells short of the capsule's. */
const SPACING = 0.1;

const axis = (facing: number) => { const a = (facing * Math.PI) / 32768; return { dx: Math.sin(a), dy: -Math.cos(a) }; };

/** Points down the keel, stern to bow: each the centre of a `radius` circle, together the hull. */
function keel(hull: Hull, { x, y, facing }: Pose): [number, number][] {
  const { dx, dy } = axis(facing), n = Math.ceil((2 * hull.reach) / SPACING);
  return Array.from({ length: n + 1 }, (_, i) => { const t = -hull.reach + (2 * hull.reach * i) / n; return [x + dx * t, y + dy * t]; });
}

/** The bow tip: the front of the hull on its keel. */
export function bow(hull: Hull, pose: Pose): { x: number; y: number } {
  const { dx, dy } = axis(pose.facing), t = hull.reach + hull.radius;
  return { x: pose.x + dx * t, y: pose.y + dy * t };
}

/** Every cell the hull reaches into, while `visit` returns true; false if it stopped there. */
export function hullCells(hull: Hull, pose: Pose, visit: (x: number, y: number) => boolean): boolean {
  const r = hull.radius;
  for (const [px, py] of keel(hull, pose)) {
    for (let y = Math.floor(py - r); y <= Math.floor(py + r); y++) for (let x = Math.floor(px - r); x <= Math.floor(px + r); x++) {
      const nx = Math.min(Math.max(px, x), x + 1), ny = Math.min(Math.max(py, y), y + 1);
      if ((px - nx) ** 2 + (py - ny) ** 2 < r * r && !visit(x, y)) return false;
    }
  }
  return true;
}

/** True if the whole hull is over cells it may enter: no shore, island, wreck or map edge under it. */
export const hullFits = (g: CellGrid, hull: Hull, pose: Pose) => hullCells(hull, pose, (x, y) => drivable(g, x, y));

/** True if two hulls overlap: some keel point of `a` is nearer `b`'s keel than both radii. */
export function hullsOverlap(hull: Hull, a: Pose, b: Pose): boolean {
  const reach = hull.reach + hull.radius;
  if (Math.hypot(a.x - b.x, a.y - b.y) >= 2 * reach) return false;
  const { dx, dy } = axis(b.facing), min = (2 * hull.radius) ** 2;
  return keel(hull, a).some(([px, py]) => {
    const t = Math.min(Math.max((px - b.x) * dx + (py - b.y) * dy, -hull.reach), hull.reach);
    return (px - b.x - dx * t) ** 2 + (py - b.y - dy * t) ** 2 < min;
  });
}

const wrap = (f: number) => ((f % 65536) + 65536) % 65536;

/** Signed shortest turn from `from` to `to`, as movement turns (exactly half a turn goes anticlockwise). */
export const turnBy = (from: number, to: number) => wrap(to - from + 32768) - 32768;

/** A turn's sample facings, 1/32 turn apart (the art's facings). */
export const TURN_SAMPLE = 2048;

/**
 * The facings a turn in place sweeps from `from` to `to`: every `TURN_SAMPLE` between, then `to`. Between two samples a
 * hull's tip moves 0.18 cells, so a land corner can show at most 0.01 cells into the hull.
 */
export function turnFacings(from: number, to: number): number[] {
  const d = turnBy(from, to), dir = Math.sign(d), out: number[] = [];
  for (let f = dir > 0 ? (Math.floor(from / TURN_SAMPLE) + 1) * TURN_SAMPLE : (Math.ceil(from / TURN_SAMPLE) - 1) * TURN_SAMPLE; dir * (from + d - f) > 0; f += dir * TURN_SAMPLE) out.push(wrap(f));
  if (d) out.push(wrap(to));
  return out;
}

/**
 * True if a ship at `from`'s centre facing `facing` can turn in place to `face` (0-7) and step one cell that way with its
 * whole hull clear of land throughout: every turn frame, then the hull at the start, half way and at the end of the step.
 */
export function sweepFits(g: CellGrid, hull: Hull, from: Cell, facing: number, face: number, step: Cell,
  fits = (p: Pose) => hullFits(g, hull, p)): boolean {
  const x = from.x + 0.5, y = from.y + 0.5, to = face * 8192;
  return turnFacings(facing, to).every((f) => fits({ x, y, facing: f })) &&
    [0, 0.5, 1].every((t) => fits({ x: x + step.x * t, y: y + step.y * t, facing: to }));
}
