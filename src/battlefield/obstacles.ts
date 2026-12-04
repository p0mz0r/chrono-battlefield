import { prerenderBoat } from '../assets/rhino.js';
import { hullCells } from '../movement/hull.js';
import { IniFile, TmpFile, type TmpTile } from '../ra2/index.js';
import { buildTileSlots, theaterIniName } from '../ra2/theater.js';
import type { ObjectImage } from './objects.js';
import type { Stock } from './stock.js';

// Course obstacles (#289, docs/naval-course-spec.md §4): stock terrain templates a course stamps onto open water, and
// neutral civilian boats moored there.

type XY = [number, number];

/** Where an obstacle lies at one facing: cells `[dx, dy]` from the cell it is placed at. */
export interface Footprint {
  /** Cells its art covers. */
  cells: XY[];
  /** The covered cells nothing may enter: a template's land and beach (not its water), a boat's hull. */
  blocked: XY[];
}

/** A course obstacle kind as the battlefield's theater has it. */
export interface ObstacleKind {
  name: string;
  /** One per facing it can lie at: a template has one, laid from its north (top-left) cell; a boat 8 (0 north, clockwise) round its centre cell. */
  footprints: Footprint[];
}

/** An obstacle's art: drawn with its top-left `x`, `y` px from the screen point of its placed cell's top corner. */
export type ObstacleImage = ObjectImage & { x: number; y: number };

/**
 * The presets, each a list of terrain templates (theater INI `FileName` + number) laid at a cell offset. Islands use the
 * shore pieces, whose layout is the same in every theater that has them: corners `23` NW, `15` NE, `31` SW, `07` SE; edges
 * `17` north, `01` south, `25` west, `09` east. The Arizona is temperate's one wreck template.
 */
const PRESETS: Record<string, { name: string; templates: [string, number, number][] }> = {
  'island-small': { name: 'Small island', templates: [['shore23', 0, 0], ['shore15', 2, 0], ['shore31', 0, 2], ['shore07', 2, 2]] },
  'island-long': { name: 'Long island', templates: [['shore23', 0, 0], ['shore17', 2, 0], ['shore15', 4, 0], ['shore31', 0, 2], ['shore01', 2, 2], ['shore07', 4, 2]] },
  'island-tall': { name: 'Tall island', templates: [['shore23', 0, 0], ['shore15', 2, 0], ['shore25', 0, 2], ['shore09', 2, 2], ['shore31', 0, 4], ['shore07', 2, 4]] },
  arizona: { name: 'USS Arizona wreck', templates: [['ariz01', 0, 0]] },
};

/** The civilian boats a course can moor (the neutral house's units in rulesmd), by voxel. */
const BOATS: Record<string, string> = { cruise: 'Cruise ship', tug: 'Tug boat', cdest: 'Coast guard boat' };

type Tile = { x: number; y: number; tile: TmpTile };

/**
 * Every preset the theater registers all templates of (`TilesInSet` > 0 for its set: desert carries an Arizona file it
 * doesn't register, lunar has no shore), with its footprint and art in the iso palette; and every boat, in any theater with water.
 */
export function obstacleKinds(stock: Stock): { kinds: Record<string, ObstacleKind>; images: Record<string, ObstacleImage[]> } {
  const ext = stock.ext, registered = new Set(buildTileSlots(IniFile.parse(stock.need(theaterIniName(stock.theater))), stock.theater).map((s) => s.file));
  const rgb = stock.palette('iso'), kinds: Record<string, ObstacleKind> = {}, images: Record<string, ObstacleImage[]> = {};
  for (const [id, preset] of Object.entries(PRESETS)) {
    const tiles: Tile[] = [];
    if (!preset.templates.every(([file, ax, ay]) => {
      const bytes = registered.has(`${file}.${ext}`) ? stock.vfs.openFile(`${file}.${ext}`) : undefined;
      if (!bytes) return false;
      const tmp = TmpFile.parse(bytes);
      for (let sub = 0; sub < Math.min(tmp.tileCount, tmp.blocksX * tmp.blocksY); sub++) {
        const tile = tmp.getTile(sub);
        if (tile) tiles.push({ x: ax + sub % tmp.blocksX, y: ay + Math.floor(sub / tmp.blocksX), tile });
      }
      return true;
    })) continue;
    kinds[id] = { name: preset.name, footprints: [{ cells: tiles.map((t) => [t.x, t.y]), blocked: tiles.filter((t) => t.tile.terrainType !== WATER).map((t) => [t.x, t.y]) }] };
    images[id] = [paint(tiles, rgb)];
  }
  for (const [unit, name] of Object.entries(BOATS)) {
    if (!registered.has(`water01.${ext}`) || !stock.vfs.openFile(`${unit}.vxl`) || !stock.vfs.openFile(`${unit}.hva`)) continue;
    const { sprite, length, width } = prerenderBoat(stock.vfs, stock.theater, unit), radius = width / 2, hull = { reach: Math.max(0, length / 2 - radius), radius };
    kinds[unit] = { name, footprints: Array.from({ length: 8 }, (_, facing) => {
      const blocked: XY[] = [];
      hullCells(hull, { x: 0.5, y: 0.5, facing: facing * 8192 }, (x, y) => { if (!blocked.some((c) => c[0] === x && c[1] === y)) blocked.push([x, y]); return true; });
      return { cells: blocked, blocked };
    }) };
    // Frame `f` faces (f - 8) × 1/32 turn clockwise from north (main.ts `frameOf`); the hull's centre stands on its cell's centre, 15 px below the top corner.
    const [ox, oy] = sprite.origin!;
    images[unit] = Array.from({ length: 8 }, (_, facing) => {
      const f = sprite.frames[(facing * 4 + 8) % 32]!, rgba = new Uint8ClampedArray(f.w * f.h * 4);
      for (let y = 0; y < f.h; y++) rgba.set(sprite.colorRgba.subarray(((f.y + y) * sprite.atlasWidth + f.x) * 4, ((f.y + y) * sprite.atlasWidth + f.x + f.w) * 4), y * f.w * 4);
      return { width: f.w, height: f.h, rgba, x: -ox, y: 15 - oy };
    });
  }
  return { kinds, images };
}

/** TMP terrain byte for Water (`grid.ts`'s table); every other byte a template carries is land or beach. */
const WATER = 9;

/** Paints the tiles back to front as `bakeTerrain` does, each at its own height. */
function paint(tiles: Tile[], rgb: Uint8Array): ObstacleImage {
  const at = (t: Tile) => ({ x: (t.x - t.y) * 30, y: (t.x + t.y - t.tile.height) * 15 });
  const boxes = tiles.flatMap((t) => {
    const p = at(t), e = t.tile.extra;
    return [{ x: p.x, y: p.y, w: 60, h: 30 }, ...e ? [{ x: p.x + e.x - t.tile.x, y: p.y + e.y - t.tile.y, w: e.width, h: e.height }] : []];
  });
  const minX = Math.min(...boxes.map((b) => b.x)), minY = Math.min(...boxes.map((b) => b.y));
  const width = Math.max(...boxes.map((b) => b.x + b.w)) - minX, height = Math.max(...boxes.map((b) => b.y + b.h)) - minY;
  const rgba = new Uint8ClampedArray(width * height * 4);
  const blit = (bitmap: Uint8Array, w: number, h: number, ox: number, oy: number) => {
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const v = bitmap[y * w + x]!, o = ((oy + y) * width + ox + x) * 4;
      if (v) { rgba[o] = rgb[v * 3]!; rgba[o + 1] = rgb[v * 3 + 1]!; rgba[o + 2] = rgb[v * 3 + 2]!; rgba[o + 3] = 255; }
    }
  };
  for (const t of [...tiles].sort((a, b) => a.x + a.y - (b.x + b.y))) {
    const p = at(t), e = t.tile.extra;
    blit(t.tile.bitmap, 60, 30, p.x - minX, p.y - minY);
    if (e) blit(e.bitmap, e.width, e.height, p.x + e.x - t.tile.x - minX, p.y + e.y - t.tile.y - minY);
  }
  // The north cell's top corner is 30 px into its tile.
  return { width, height, rgba, x: minX - 30, y: minY };
}
