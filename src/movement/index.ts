import { hullCells, hullFits, hullsOverlap, sweepFits, turnFacings, type Hull, type Pose } from './hull.js';
import { drivable, findRoute, ROT_PER_TICK, spotIndex, stepTo, spotSpeed, STEPS, TOP_SPEED, type Cell, type CellGrid, type Spot } from './route.js';
import { F_D, F_T, F_X, F_Y, RAW_TRACKS, TRACKS, TRACK_CONTROL } from './tracks.js';

export { bow, hullCells, hullFits, hullsOverlap, SHIP_HULL, type Hull, type Pose } from './hull.js';
export { drivable, enterable, findRoute, floorLevel, spotLevel, spotSpeed, stepTo, STEPS, type Cell, type CellGrid, type Spot } from './route.js';

// Pure RA2 cell locomotion (ADR 0005): one tick = one game frame, positions in leptons, facings in
// 1/65536 turn. Turn in place at ROT before a step, then follow RA1's curved tracks.

/** Simulation ticks per second (RA2 frames). Changing it changes game speed. */
export const TICK_HZ = 30;
export const LEPTONS_PER_CELL = 256;

/** `[DRON]` in rulesmd: `Speed=10`, converted as the Rhino's: 40 leptons/frame. */
export const DRONE_SPEED = Math.floor((10 * 256) / 100) * 1.6;
/** Leptons a track step costs: RA1 has 24 steps per cell. */
const STEP_LEPTONS = LEPTONS_PER_CELL / 24;
/** rulesmd `BlockagePathDelay=60`: frames a blocked tank prices moving tanks at 4× before 1000×. */
const BLOCKAGE_PATH_DELAY = 60;
/** rulesmd `PathDelay=.01` minutes ≈ 9 frames between route searches while blocked. */
const PATH_DELAY = 9;
/** A tank (or ship) that wants to move but enters no new cell for this many frames (10 s) ghosts. */
export const GHOST_AFTER = 10 * TICK_HZ;

export interface Tank {
  readonly id: number;
  /** Position in leptons (cell × 256 + 128 = cell centre). */
  x: number;
  y: number;
  /** Body facing in 1/65536 turn, 0 = north (-y), clockwise. */
  facing: number;
  /** Speed multiplier (boost, handicap): scales speed, never `ROT`. Takes effect the next frame. */
  speedFactor: number;
  /** Field frame through which a hit stops movement without releasing occupied or reserved spots. */
  stunnedUntil: number;
  /** The spot the tank stands in. */
  cell: Spot;
  /** Ghosting: drives through other tanks until it stands on a free cell. */
  ghost: boolean;
  /** Where the tank was ordered to, until it gets there. */
  goal: Cell | undefined;
  /** Facings (0-7) of the steps still to drive. */
  path: number[];
  /** Index into TRACK_CONTROL, or -1 when not on a track. */
  track: number;
  trackIndex: number;
  /** The spot the current track ends in. */
  headTo: Spot;
  /** Track spots not yet entered (a two-cell track's middle, then headTo): reserved, as RA1 `Mark_Track`. */
  ahead: Spot[];
  /** Leptons per tick on the current track, before `speedFactor`. */
  speed: number;
  /** Leptons moved but not yet spent on a track step. */
  accum: number;
  /** Frame the tank was first blocked since its last step, or -1. */
  blockedSince: number;
  /** Frame of the next route search while blocked. */
  nextSearch: number;
  /** Last frame the tank entered a new cell, or didn't want to move. */
  lastNewCell: number;
}

/** All tanks on one battlefield, stepped together. */
export interface Field {
  readonly grid: CellGrid;
  readonly tanks: Tank[];
  /** On a naval course, the ships' hull: every move keeps it clear of land and other hulls (ADR 0011). */
  readonly hull?: Hull;
  /** Frames since the field was created. */
  frame: number;
  /** mulberry32 state: the per-race seed's random stream. */
  rng: number;
}

const centre = (c: number) => c * LEPTONS_PER_CELL + LEPTONS_PER_CELL / 2;
const wrap = (f: number) => ((f % 65536) + 65536) % 65536;

export function createField(grid: CellGrid, seed: number, hull?: Hull): Field {
  return { grid, tanks: [], frame: 0, rng: seed >>> 0, hull };
}

/** Where a tank's hull stands, in cells. */
export const poseOf = (tank: Pose): Pose => ({ x: tank.x / LEPTONS_PER_CELL, y: tank.y / LEPTONS_PER_CELL, facing: tank.facing });
/** A hull at a cell's centre, facing step direction `face` (0-7). */
const at = (c: Cell, face: number): Pose => ({ x: c.x + 0.5, y: c.y + 0.5, facing: face * 8192 });

/** mulberry32: a uniform float in [0, 1) from the field's seeded stream. */
export function random(field: Field): number {
  let t = (field.rng = (field.rng + 0x6d2b79f5) >>> 0);
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

/** Puts a tank on the ground of `cell`. */
export function addTank(field: Field, cell: Cell, opts: { facing?: number; speedFactor?: number } = {}): Tank {
  const spot = { x: cell.x, y: cell.y, deck: false };
  const tank: Tank = {
    id: field.tanks.length, x: centre(cell.x), y: centre(cell.y), facing: opts.facing ?? 0,
    speedFactor: opts.speedFactor ?? 1, stunnedUntil: 0, cell: spot, ghost: false, goal: undefined,
    path: [], track: -1, trackIndex: 0, headTo: { ...spot }, ahead: [], speed: 0, accum: 0, blockedSince: -1, nextSearch: 0, lastNewCell: field.frame,
  };
  field.tanks.push(tank);
  return tank;
}

export function tankCell(tank: Tank): Spot {
  return { ...tank.cell };
}

export function isDriving(tank: Tank): boolean {
  return tank.track !== -1 || tank.path.length > 0;
}

/** Routes the tank to `to` from where its current track ends. False if `to` can't be reached. */
export function orderMove(field: Field, tank: Tank, to: Cell): boolean {
  const route = findRoute(field.grid, tank.track === -1 ? tank.cell : tank.headTo, to, pricing(field, tank), sailing(field, tank));
  if (!route) return false;
  tank.goal = { x: to.x, y: to.y };
  tank.path = route;
  tank.lastNewCell = field.frame;
  return true;
}

/**
 * Where a move lands: the drivable ground cell nearest `near` that is off every bridge, held by no other
 * tank and passes `ok` (e.g. can still reach the next waypoint), or undefined. Given a `bridge` (index into
 * `grid.bridges`), the nearest spot on that bridge's own level instead: its deck if high, its strip if low.
 * A ship lands only where its whole hull, at the heading it keeps, is clear of land and of every other ship's claim.
 */
// ponytail: sorts every cell of the battlefield per move; a ring search outwards if moves get frequent.
export function findLanding(field: Field, tank: Tank, near: { x: number; y: number }, ok: (spot: Spot) => boolean, bridge = -1): Spot | undefined {
  const { grid, hull } = field;
  const clear = (s: Spot) => { const p = { x: s.x + 0.5, y: s.y + 0.5, facing: tank.facing }; return !hull || (hullFits(grid, hull, p) && !field.tanks.some((t) => t !== tank && claims(t, false).some((c) => hullsOverlap(hull, p, c)))); };
  return Array.from({ length: grid.width * grid.height }, (_, i) => ({ x: i % grid.width, y: Math.floor(i / grid.width), deck: bridge >= 0 && grid.deck[i]! >= 0 }))
    .filter((s, i) => (bridge < 0 ? drivable(grid, s.x, s.y) && grid.deck[i]! < 0 && (grid.bridge?.[i] ?? -1) < 0 : grid.bridge?.[i] === bridge && (s.deck || drivable(grid, s.x, s.y))) && !holder(field, s, tank))
    .sort((a, b) => Math.hypot(a.x - near.x, a.y - near.y) - Math.hypot(b.x - near.x, b.y - near.y))
    .find((s) => clear(s) && ok(s));
}

/** True if `tank`, put on `from` at the heading it has now, can drive on to `to`: a ship with its hull clear all the way. */
export const reaches = (field: Field, tank: Tank, from: Spot, to: Cell) =>
  findRoute(field.grid, from, to, undefined, field.hull && { hull: field.hull, facing: tank.facing }) !== undefined;

/** A move: puts the tank on `spot` at once, dropping its old cells and route. A stun carries on. */
export function moveTank(field: Field, tank: Tank, spot: Spot): void {
  tank.cell = { ...spot };
  tank.x = centre(spot.x);
  tank.y = centre(spot.y);
  tank.track = -1;
  tank.trackIndex = 0;
  tank.headTo = { ...spot };
  tank.ahead = [];
  tank.path = [];
  tank.goal = undefined;
  tank.accum = 0;
  tank.blockedSince = -1;
  tank.ghost = false;
  tank.lastNewCell = field.frame;
}

const same = (a: Spot, b: Spot) => a.x === b.x && a.y === b.y && a.deck === b.deck;

/** The other tank standing in or reserving `spot`. */
// ponytail: linear scan over ≤ 10 tanks × 3 spots; an occupancy array if fields grow.
function holder(field: Field, spot: Spot, self: Tank): Tank | undefined {
  return field.tanks.find((t) => t !== self && (same(t.cell, spot) || t.ahead.some((a) => same(a, spot))));
}

/**
 * RA2 occupancy pricing for `tank`'s route search, as a factor on the step cost into a spot other tanks
 * hold: a standing tank 8×, a moving one 1×, or once `tank` is blocked 4× and after
 * `BlockagePathDelay` 1000×. Never infinite: a tank never gives up.
 */
function pricing(field: Field, tank: Tank): (spot: number) => number {
  const blocked = tank.blockedSince < 0 ? -1 : field.frame - tank.blockedSince;
  const moving = blocked < 0 ? 1 : blocked < BLOCKAGE_PATH_DELAY ? 4 : 1000;
  const factor = new Map<number, number>();
  for (const t of field.tanks) {
    if (t === tank) continue;
    const price = isDriving(t) ? moving : 8;
    for (const s of [t.cell, ...t.ahead]) factor.set(spotIndex(field.grid, s), price);
    if (field.hull) hullCells(field.hull, poseOf(t), (x, y) => { if (drivable(field.grid, x, y)) factor.set(spotIndex(field.grid, { x, y, deck: false }), price); return true; });
  }
  return (spot) => factor.get(spot) ?? 1;
}

/** A ship's route search from where it stands: its facing, or the one its current track ends on. */
export const sailing = (field: Field, tank: Tank) => field.hull && { hull: field.hull, facing: tank.track === -1 ? tank.facing : TRACK_CONTROL[tank.track]![1] * 8192 };

/**
 * The other ship whose claim `tank`'s hull would newly overlap at any of `poses`: none for tanks, or while ghosting. A ship
 * claims where it stands and the rest of its track, so a ship under way is never stopped by one that set off after it.
 * Setting off (`starting`) also keeps clear of a waiting ship's turn onto its way, so the first to a gap keeps it.
 */
function hullBlocker(field: Field, tank: Tank, poses: Pose[], starting = false): Tank | undefined {
  const { hull } = field;
  if (!hull || tank.ghost) return undefined;
  const now = poseOf(tank);
  return field.tanks.find((t) => t !== tank && !hullsOverlap(hull, now, poseOf(t)) && claims(t, starting).some((c) => poses.some((p) => hullsOverlap(hull, p, c))));
}

/** A ship's claim: its hull where it stands, and along the rest of its track (or, `turning`, through the turn it waits on). */
export function claims(t: Tank, turning = false): Pose[] {
  const now = poseOf(t);
  if (t.track !== -1) return [now, ...trackPoses(t.track, t.trackIndex, t.headTo)];
  return turning && t.path.length ? [now, ...turnFacings(t.facing, t.path[0]! * 8192).map((facing) => ({ ...now, facing }))] : [now];
}

/** Another ship overlapping `tank`'s hull; for tanks, another tank in its spot. */
const crowding = (field: Field, tank: Tank) => field.hull
  ? field.tanks.find((t) => t !== tank && hullsOverlap(field.hull!, poseOf(tank), poseOf(t)))
  : holder(field, tank.cell, tank);

/** The next `n` spots on a tank's path. */
function upcoming(grid: CellGrid, tank: Tank, n: number): Spot[] {
  const out: Spot[] = [];
  let at: Spot | undefined = tank.cell;
  for (const face of tank.path.slice(0, n)) {
    at = at && stepTo(grid, at, face);
    if (at) out.push(at);
  }
  return out;
}

/**
 * RA1 `Incoming`: a stationary tank asked by `asker` steps to a free neighbouring spot, preferring
 * one off the asker's next steps, then picks its own route up again. A tank on a track can't be asked.
 */
function makeWay(field: Field, tank: Tank, asker: Tank): void {
  if (tank.track !== -1 || field.frame < tank.stunnedUntil) return;
  // A ship turning onto its own way keeps its place (the first to a gap goes through); only an idle or jammed one makes way.
  if (field.hull && wantsToMove(tank) && tank.blockedSince < 0) return;
  const { grid } = field;
  const avoid = upcoming(grid, asker, 3);
  let fallback: number | undefined;
  for (let face = 0; face < 8; face++) {
    const to = stepTo(grid, tank.cell, face);
    if (!to || holder(field, to, tank)) continue;
    // A ship only makes way where its whole hull turns and steps clear.
    // Ships can't reverse, so never into a nook it can't sail on out of.
    if (field.hull && (!sweepFits(grid, field.hull, tank.cell, tank.facing, face, STEPS[face]!) || hullBlocker(field, tank, [at(to, face)], true) ||
      (tank.goal && !findRoute(grid, to, tank.goal, undefined, { hull: field.hull, facing: face * 8192 })))) continue;
    if (!avoid.some((a) => same(a, to))) {
      tank.path = [face];
      return;
    }
    fallback ??= face;
  }
  if (fallback !== undefined) tank.path = [fallback];
}

/** The tank keeping `tank` out of `spot`: none while ghosting. */
const blocking = (field: Field, spot: Spot, tank: Tank) => (tank.ghost ? undefined : holder(field, spot, tank));

/** Advances every tank one frame, in an order shuffled from the race seed so no tank always goes first. */
export function tick(field: Field): void {
  const order = [...field.tanks];
  for (let i = order.length - 1; i > 0; i--) {
    const j = Math.floor(random(field) * (i + 1));
    [order[i], order[j]] = [order[j]!, order[i]!];
  }
  for (const tank of order) tickTank(field, tank);
  field.frame++;
}

function tickTank(field: Field, tank: Tank): void {
  if (field.frame < tank.stunnedUntil) {
    tank.lastNewCell = field.frame;
    return;
  }
  const wants = wantsToMove(tank);
  if (!wants) tank.lastNewCell = field.frame;
  else if (!tank.ghost && field.frame - tank.lastNewCell >= GHOST_AFTER) tank.ghost = true;
  if (tank.ghost && !wants) {
    // Stopped on its goal while ghosting: whoever else is here makes way.
    const other = crowding(field, tank);
    if (!other) tank.ghost = false;
    else makeWay(field, other, tank);
  }
  if (tank.track === -1 && !startTrack(field, tank)) return;
  tank.accum += tank.speed * tank.speedFactor;
  while (tank.accum >= STEP_LEPTONS) {
    tank.accum -= STEP_LEPTONS;
    if (followTrack(field, tank)) continue;
    // Track done: carry on into the next one this frame, unless it needs a turn first.
    if (!startTrack(field, tank)) {
      tank.accum = 0;
      return;
    }
  }
}

/** Driving, or short of its goal. */
const wantsToMove = (tank: Tank) => isDriving(tank) || (tank.goal !== undefined && !(tank.cell.x === tank.goal.x && tank.cell.y === tank.goal.y));

/** RA1 `Start_Of_Move`: turn in place toward the next step, then pick its track. True once on a track. */
function startTrack(field: Field, tank: Tank): boolean {
  const { grid } = field;
  if (!tank.path.length && tank.goal && !(tank.cell.x === tank.goal.x && tank.cell.y === tank.goal.y)) {
    const route = findRoute(grid, tank.cell, tank.goal, pricing(field, tank), sailing(field, tank)); // after making way, or a stale route
    if (route) tank.path = route;
    else tank.goal = undefined; // the grid changed under it (a bridge went): nothing to drive to
  }
  const face = tank.path[0];
  if (face === undefined) return false;
  const diff = wrap(face * 8192 - tank.facing + 32768) - 32768;
  if (diff) {
    const facing = wrap(tank.facing + Math.sign(diff) * Math.min(Math.abs(diff), ROT_PER_TICK));
    const blocker = hullBlocker(field, tank, [{ ...poseOf(tank), facing }]);
    if (blocker) return blocked(field, tank, blocker);
    tank.facing = facing;
    return false;
  }
  const dest = stepTo(grid, tank.cell, face);
  if (!dest) {
    tank.path = [];
    return false;
  }
  const blocker = blocking(field, dest, tank);
  if (blocker) return blocked(field, tank, blocker);
  let next = tank.path[1] ?? face;
  // RA1 has no track for turns over 90°: drive straight in, then turn in place there.
  if (!TRACK_CONTROL[face * 8 + next]![0]) next = face;
  let two = (TRACK_CONTROL[face * 8 + next]![2] & F_D) !== 0;
  let far = two ? stepTo(grid, dest, next) : undefined;
  // A ship curves only where its whole hull clears land and other ships' claims; else it steps straight and turns in place.
  if (far && (blocking(field, far, tank) || (field.hull && (!trackFits(grid, field.hull, face * 8 + next, far) || hullBlocker(field, tank, trackPoses(face * 8 + next, 0, far), true))))) far = undefined;
  if (!far) {
    next = face;
    two = false;
    const ship = hullBlocker(field, tank, trackPoses(face * 9, 0, dest), true);
    if (ship) return blocked(field, tank, ship);
  }
  tank.blockedSince = -1;
  tank.track = face * 8 + next;
  tank.trackIndex = 0;
  tank.headTo = far ?? dest;
  tank.ahead = far ? [dest, far] : [dest];
  tank.path.splice(0, far ? 2 : 1);
  tank.speed = TOP_SPEED * spotSpeed(grid, dest);
  return true;
}

/** Waiting for `blocker`: asks it to make way, and re-searches the route every `PATH_DELAY` frames. */
function blocked(field: Field, tank: Tank, blocker: Tank): false {
  makeWay(field, blocker, tank);
  if (tank.blockedSince < 0) {
    tank.blockedSince = field.frame;
    tank.nextSearch = field.frame + PATH_DELAY;
  } else if (field.frame >= tank.nextSearch && tank.goal) {
    tank.nextSearch = field.frame + PATH_DELAY;
    tank.path = findRoute(field.grid, tank.cell, tank.goal, pricing(field, tank), sailing(field, tank)) ?? tank.path;
  }
  return false;
}

/** Position (leptons) and facing at step `index` of `track` (index into TRACK_CONTROL) ending in `headTo`. */
function trackPose(track: number, index: number, headTo: Cell): Pose {
  const [trackNo, , flags] = TRACK_CONTROL[track]!;
  let [dx, dy, dir] = TRACKS[trackNo - 1]![index]!;
  if (flags & F_T) [dx, dy, dir] = [dy, dx, 192 - dir];
  if (flags & F_X) [dx, dir] = [-dx, -dir];
  if (flags & F_Y) [dy, dir] = [-dy, 128 - dir];
  return { x: centre(headTo.x) + dx, y: centre(headTo.y) + dy, facing: wrap(dir * 256) };
}

/** A hull's poses (cells) along `track` ending in `headTo`, from step `index`: every 4th step (0.17 cells apart) and the end. */
function trackPoses(track: number, index: number, headTo: Cell): Pose[] {
  const last = TRACKS[TRACK_CONTROL[track]![0] - 1]!.length - 1, out: Pose[] = [];
  for (let i = index; i < last; i += 4) out.push(poseOf(trackPose(track, i, headTo)));
  out.push(poseOf(trackPose(track, last, headTo)));
  return out;
}

/** True if a hull clears land all along `track` ending in `headTo`. */
const trackFits = (grid: CellGrid, hull: Hull, track: number, headTo: Cell) => trackPoses(track, 0, headTo).every((p) => hullFits(grid, hull, p));

/** RA1 `While_Moving` for one track step. False when the track has ended. */
function followTrack(field: Field, tank: Tank): boolean {
  const { grid } = field;
  const [trackNo, endFacing] = TRACK_CONTROL[tank.track]!;
  const raw = RAW_TRACKS[trackNo - 1]!;
  const step = TRACKS[trackNo - 1]![tank.trackIndex]!;
  if (tank.trackIndex && !step[0] && !step[1]) {
    tank.x = centre(tank.headTo.x);
    tank.y = centre(tank.headTo.y);
    tank.cell = { ...tank.headTo };
    tank.ahead = [];
    tank.track = -1;
    if (tank.ghost && !crowding(field, tank)) tank.ghost = false;
    if (!tank.path.length && tank.goal && tank.cell.x === tank.goal.x && tank.cell.y === tank.goal.y) tank.goal = undefined;
    return false;
  }
  const pose = trackPose(tank.track, tank.trackIndex, tank.headTo);
  if (hullBlocker(field, tank, [poseOf(pose)])) {
    tank.accum = 0; // a ship stops short of another's hull and waits there
    return true;
  }
  Object.assign(tank, pose);
  const near = (c: Cell) => Math.hypot(centre(c.x) - tank.x, centre(c.y) - tank.y);
  while (tank.ahead[0] && near(tank.ahead[0]) < near(tank.cell)) {
    tank.cell = tank.ahead.shift()!;
    tank.lastNewCell = field.frame;
  }

  // Track jumping: at the jump point of a curve, chain straight into the next curve.
  const nextFace = tank.path[0];
  if (!field.hull && tank.trackIndex === raw.jump && nextFace !== undefined && nextFace !== endFacing) {
    const jumpTo = endFacing * 8 + nextFace;
    const target = TRACK_CONTROL[jumpTo]![0];
    const c = stepTo(grid, tank.headTo, nextFace);
    if (target && RAW_TRACKS[target - 1]!.entry && c && !blocking(field, c, tank)) {
      tank.track = jumpTo;
      tank.trackIndex = RAW_TRACKS[target - 1]!.entry;
      tank.headTo = c;
      tank.ahead.push(c);
      tank.path.shift();
      tank.speed = TOP_SPEED * spotSpeed(grid, c);
      return true;
    }
  }
  tank.trackIndex++;
  return true;
}
