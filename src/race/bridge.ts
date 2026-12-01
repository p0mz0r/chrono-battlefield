import type { Bridge, CellGrid } from '../battlefield/grid.js';
import { findLanding, findRoute, moveTank, random, stepTo, TICK_HZ, type Cell, type Field, type Spot, type Tank } from '../movement/index.js';
import type { ChatResult, Race } from './race.js';

export type BridgeGrid = Pick<CellGrid, 'width' | 'height' | 'speed' | 'level' | 'ramp' | 'blocked' | 'deck' | 'bridge' | 'bridges'>;

/** Actor beside a bridge; `at` is the command acceptance frame. */
export type BridgeAction = { id: number; hut: Cell; spawn: Cell; target: Spot; at: number; repair: boolean };

/** Seconds from spawn to planting, followed by the live fuse; the Engineer enters over one second. */
export const BRIDGE_ACTOR = { walk: 0.6, plant: 1, fuse: 3, repair: 1 } as const;

type Traveller = { tank: Tank; goals: Cell[]; finishes?: Cell[] };

const index = (grid: BridgeGrid, spot: Cell) => spot.y * grid.width + spot.x;
const same = (a: Spot, b: Spot) => a.x === b.x && a.y === b.y && a.deck === b.deck;

function reaches(grid: BridgeGrid, from: Spot, goals: Cell[], finishes?: Cell[]): boolean {
  for (const goal of goals) {
    const route = findRoute(grid, from, goal);
    if (!route) return false;
    for (const face of route) from = stepTo(grid, from, face)!;
  }
  return !finishes || finishes.some((finish) => findRoute(grid, from, finish) !== undefined);
}

/** Commit a whole-bridge collapse only if all unfinished tanks can still complete their remaining legs. */
export function destroyBridge(grid: BridgeGrid, field: Field, id: number, travellers: Traveller[], entries = new Map<Tank, Spot>(), checkOnly = false): boolean {
  const bridge = grid.bridges[id];
  if (!bridge || bridge.destroyed) return false;
  const original = bridge.cells.map((i) => [grid.speed[i]!, grid.deck[i]!] as const);
  for (const i of bridge.cells) {
    if (bridge.kind === 'high') grid.deck[i] = -1;
    else grid.speed[i] = 0;
  }

  const xs = bridge.cells.map((i) => i % grid.width), ys = bridge.cells.map((i) => Math.floor(i / grid.width));
  const axis = Math.max(...xs) - Math.min(...xs) >= Math.max(...ys) - Math.min(...ys) ? 'x' : 'y';
  const coordinates = axis === 'x' ? xs : ys, min = Math.min(...coordinates), max = Math.max(...coordinates);
  const displaced = new Map<Tank, Spot>();
  const ghosted = new Set<Tank>();
  let safe = true;
  for (const { tank, goals, finishes } of travellers) {
    const onBridge = grid.bridge[index(grid, tank.cell)] === id;
    let from = tank.cell;
    if (onBridge) {
      const taken = [...displaced.values()], entry = bridge.kind === 'low' || tank.cell.deck ? entries.get(tank) : undefined;
      const entrySide = (s: Spot) => !entry || (entry[axis] < (min + max) / 2 ? s[axis] < min : s[axis] > max);
      const valid = (s: Spot) => entrySide(s) && reaches(grid, s, goals, finishes);
      let landing = findLanding(field, tank, entry ?? tank.cell, (s) => valid(s) && !taken.some((t) => same(t, s)));
      if (!landing) {
        landing = findLanding({ ...field, tanks: [] }, tank, entry ?? tank.cell, valid);
        ghosted.add(tank); // A crowded entry bank cannot cancel an accepted blast.
      }
      if (!landing) { safe = false; break; }
      displaced.set(tank, landing);
      from = landing;
    }
    if (!reaches(grid, from, goals, finishes)) { safe = false; break; }
  }
  if (!safe || checkOnly) {
    bridge.cells.forEach((i, n) => { [grid.speed[i], grid.deck[i]] = original[n]!; });
    return safe;
  }

  bridge.intactSpeed = original.map(([speed]) => speed);
  bridge.destroyed = true;
  for (const tank of field.tanks) {
    const landing = displaced.get(tank);
    tank.path = [];
    tank.goal = undefined;
    if (!landing && !tank.ahead.some((s) => grid.bridge[index(grid, s)] === id)) continue;
    moveTank(field, tank, landing ?? tank.cell);
    if (ghosted.has(tank)) tank.ghost = true;
  }
  return true;
}

/** Repair always restores the imported bridge's passability. */
export function repairBridge(grid: BridgeGrid, id: number): void {
  const bridge: Bridge | undefined = grid.bridges[id];
  if (!bridge?.destroyed) return;
  bridge.cells.forEach((i, n) => {
    if (bridge.kind === 'high') grid.deck[i] = grid.level[i]! + 4;
    else grid.speed[i] = bridge.intactSpeed![n]!;
  });
  bridge.destroyed = false;
}

function labelledBridge(race: Race, label: string | undefined): number | undefined {
  const number = /^b([1-9]\d*)$/i.exec(label ?? '');
  const cell = number ? race.course.file.bridges[Number(number[1]) - 1] : undefined;
  return cell && race.bridgeGrid?.bridge[cell[1] * race.bridgeGrid.width + cell[0]];
}

/** A repeat is silent even when its viewer has already spent their cooldown. */
export const bridgeInProgress = (race: Race, label: string | undefined): boolean =>
  race.bridgeActions.some((a) => a.id === labelledBridge(race, label));

/** Chat effect for a course-labelled bridge. A refused collapse leaves both state and viewer cooldown unchanged. */
export function toggleBridge(race: Race, label: string | undefined): ChatResult {
  const grid = race.bridgeGrid, id = labelledBridge(race, label);
  if (!grid || id === undefined || id < 0) return { ok: false, reason: 'unknown bridge' };
  const bridge = grid.bridges[id]!;
  if (race.bridgeActions.some((a) => a.id === id)) return { ok: false, reason: 'ignored' };
  if (bridge.changedAt !== undefined && race.frame - bridge.changedAt < 10 * TICK_HZ) {
    return { ok: false, reason: `bridge cooldown ${Math.ceil((10 * TICK_HZ - (race.frame - bridge.changedAt)) / TICK_HZ)} s` };
  }
  if (!bridge.destroyed) {
    // Pending bombs count as gone too, so two accepted commands cannot remove each other's alternate route.
    const pending = race.bridgeActions.filter((a) => !a.repair).flatMap((a) => grid.bridges[a.id]!.cells.map((i) => {
      const saved = [i, grid.speed[i]!, grid.deck[i]!] as const;
      if (grid.bridges[a.id]!.kind === 'high') grid.deck[i] = -1;
      else grid.speed[i] = 0;
      return saved;
    }));
    let safe: boolean;
    try { safe = destroyBridge(grid, race.field, id, travellers(race), race.bridgeEntries, true); }
    finally { for (const [i, speed, deck] of pending) { grid.speed[i] = speed; grid.deck[i] = deck; } }
    if (!safe) return { ok: false, reason: `bridge ${label!.toUpperCase()} refused: route to finish lost` };
  }
  const huts = bridge.huts ?? [];
  // shortcut: maps without repair huts stage the actor beside the deck; use authored huts when present.
  const hut = huts[Math.floor(random(race.field) * huts.length)] ?? { x: bridge.cells[0]! % grid.width, y: Math.floor(bridge.cells[0]! / grid.width) };
  const spawn = [{ x: hut.x + 1, y: hut.y }, { x: hut.x, y: hut.y + 1 }, { x: hut.x - 1, y: hut.y }, { x: hut.x, y: hut.y - 1 }]
    .find((s) => s.x >= 0 && s.y >= 0 && s.x < grid.width && s.y < grid.height && grid.speed[index(grid, s)]! > 0 && !grid.blocked[index(grid, s)]) ?? { x: hut.x + 0.75, y: hut.y };
  const nearest = bridge.cells.reduce((best, i) => {
    const distance = (cell: number) => Math.hypot(cell % grid.width - hut.x, Math.floor(cell / grid.width) - hut.y);
    return distance(i) < distance(best) ? i : best;
  });
  const target = bridge.destroyed ? { ...hut, deck: false } : { x: nearest % grid.width, y: Math.floor(nearest / grid.width), deck: bridge.kind === 'high' };
  race.bridgeActions.push({ id, hut, spawn, target, at: race.frame, repair: !!bridge.destroyed });
  bridge.changedAt = race.frame;
  return { ok: true, reason: `bridge ${label!.toUpperCase()} ${bridge.destroyed ? 'repair' : 'demolition'} started` };
}

function travellers(race: Race): Traveller[] {
  const grid = race.bridgeGrid!;
  const finishes = [...race.course.finishArea].map((i) => ({ x: i % grid.width, y: Math.floor(i / grid.width) }));
  return race.racers.filter((r) => r.finishedAt === undefined && r.tank).map((r) => ({ tank: r.tank!, goals: [
    ...(r.fork ? race.course.forks.get(r.fork.from)!.via.slice(r.fork.nextVia) : []),
    ...race.course.waypoints.slice(r.next),
  ], finishes }));
}

/** Remember the last bank before entering a deck, including crossings that started before the command. */
export function tickBridges(race: Race): void {
  const grid = race.bridgeGrid;
  if (!grid) return;
  for (const tank of race.field.tanks) {
    const id = grid.bridge[index(grid, tank.cell)] ?? -1;
    if (id < 0 || (grid.bridges[id]!.kind === 'high' && !tank.cell.deck)) race.bridgeEntries.set(tank, { ...tank.cell });
  }
  race.bridgeActions = race.bridgeActions.filter((a) => {
    const age = race.frame - a.at;
    if (!a.repair && age === BRIDGE_ACTOR.plant * TICK_HZ) race.sounds.push('bridgeTick');
    if (age < (a.repair ? BRIDGE_ACTOR.repair : BRIDGE_ACTOR.plant + BRIDGE_ACTOR.fuse) * TICK_HZ) return true;
    if (a.repair) {
      repairBridge(grid, a.id);
      for (const tank of race.field.tanks) { tank.path = []; tank.goal = undefined; }
      race.sounds.push('bridgeRepair');
    } else if (destroyBridge(grid, race.field, a.id, travellers(race), race.bridgeEntries)) race.sounds.push('bridgeCollapse');
    return false;
  });
}
