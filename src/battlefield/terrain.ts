import { IniFile, TmpFile, type IsoTile, type TmpTile } from '../ra2/index.js';
import { buildTileSlots, clearTileGlobalNum, theaterIniName } from '../ra2/theater.js';
import type { Stock } from './stock.js';

export const CHUNK = 2048;

export interface TerrainChunk {
  /** Top-left of the chunk in battlefield pixels. */
  x: number;
  y: number;
  /** CHUNK×CHUNK RGBA pixels. */
  rgba: Uint8ClampedArray<ArrayBuffer>;
  /** Which cell painted each pixel, for hiding what stands behind it: R + G×256 = x + y, B = level + 1, A = 255; all 0 where unpainted. */
  depth: Uint8ClampedArray<ArrayBuffer>;
}

export interface Terrain {
  width: number;
  height: number;
  chunks: TerrainChunk[];
  /** Battlefield pixel (0, 0) in CNCMaps screen space: a cell's tile sits at ((x-y)*30 - originX, (x+y-z)*15 - originY). */
  originX: number;
  originY: number;
  /** `[Map] LocalSize` in battlefield pixels: the part of the map RA2 lets the view show (the whole terrain without one). */
  local: { x: number; y: number; width: number; height: number };
  /** Cells whose tile art couldn't be found. */
  missing: number;
}

/** Resolves a map cell to the TMP tile that draws it in the theater, or undefined if its art is missing. */
export function tileLookup(stock: Stock): (t: IsoTile) => TmpTile | undefined {
  const theaterIni = IniFile.parse(stock.need(theaterIniName(stock.theater)));
  const slots = buildTileSlots(theaterIni, stock.theater);
  const clearNum = clearTileGlobalNum(theaterIni) ?? 0;
  const tmpCache = new Map<string, TmpFile | null>();
  const tmp = (file: string) => {
    if (!tmpCache.has(file)) {
      const bytes = stock.vfs.openFile(file);
      tmpCache.set(file, bytes ? TmpFile.parse(bytes) : null);
    }
    return tmpCache.get(file)!;
  };
  return (t) => {
    let num = t.tileNum, sub = t.subTile;
    if (num === 0xffff) num = clearNum;
    const slot = slots[num];
    if (!slot) return undefined;
    const file = tmp(slot.file);
    if (!file) return undefined;
    if (num === clearNum) sub = (t.x % file.blocksX) + (t.y % file.blocksY) * file.blocksX;
    return sub < file.tileCount ? file.getTile(sub) : undefined;
  };
}

/**
 * Paints every cell's TMP tile, cliff overhangs (`extra`) included, into CHUNK-sized RGBA buffers.
 * A cell sits at ((x-y)*30, (x+y-z)*15) like CNCMaps draws it; cells are painted back to front.
 */
export function bakeTerrain(stock: Stock): Terrain {
  const rgb = stock.palette('iso');
  const tileAt = tileLookup(stock);
  const tiles = [...stock.map.tiles].sort((a, b) => a.x + a.y - (b.x + b.y) || a.z - b.z);
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const t of tiles) {
    const sx = (t.x - t.y) * 30, sy = (t.x + t.y - t.z) * 15;
    minX = Math.min(minX, sx - 60); minY = Math.min(minY, sy - 120);
    maxX = Math.max(maxX, sx + 120); maxY = Math.max(maxY, sy + 120);
  }
  const width = maxX - minX, height = maxY - minY;
  const cols = Math.ceil(width / CHUNK);
  const buffers: ({ rgba: Uint8ClampedArray<ArrayBuffer>; depth: Uint8ClampedArray<ArrayBuffer> } | undefined)[] = [];
  const put = (x: number, y: number, v: number, t: IsoTile) => {
    if (x < 0 || y < 0 || x >= width || y >= height) return;
    const ci = Math.floor(y / CHUNK) * cols + Math.floor(x / CHUNK);
    const { rgba, depth } = (buffers[ci] ??= { rgba: new Uint8ClampedArray(CHUNK * CHUNK * 4), depth: new Uint8ClampedArray(CHUNK * CHUNK * 4) });
    const o = ((y % CHUNK) * CHUNK + (x % CHUNK)) * 4;
    rgba[o] = rgb[v * 3]!; rgba[o + 1] = rgb[v * 3 + 1]!; rgba[o + 2] = rgb[v * 3 + 2]!; rgba[o + 3] = 255;
    depth[o] = (t.x + t.y) & 255; depth[o + 1] = (t.x + t.y) >> 8; depth[o + 2] = t.z + 1; depth[o + 3] = 255;
  };

  let missing = 0;
  for (const t of tiles) {
    const tile = tileAt(t);
    if (!tile) { missing++; continue; }
    const ox = (t.x - t.y) * 30 - minX, oy = (t.x + t.y - t.z) * 15 - minY;
    for (let y = 0; y < 30; y++) for (let x = 0; x < 60; x++) {
      const v = tile.bitmap[y * 60 + x]!;
      if (v) put(ox + x, oy + y, v, t);
    }
    const e = tile.extra;
    if (e) {
      const ex = ox + e.x - tile.x, ey = oy + e.y - tile.y;
      for (let y = 0; y < e.height; y++) for (let x = 0; x < e.width; x++) {
        const v = e.bitmap[y * e.width + x]!;
        if (v) put(ex + x, ey + y, v, t);
      }
    }
  }

  const chunks: TerrainChunk[] = [];
  buffers.forEach((b, i) => {
    if (b) chunks.push({ x: (i % cols) * CHUNK, y: Math.floor(i / cols) * CHUNK, ...b });
  });
  // A Size W wide puts its left edge at screen x (1 - W) * 30 and its top at (W + 1) * 15; LocalSize counts 60×30 px steps
  // from there (checked against the tiles of Hills and two YR maps).
  const size = stock.map.size, view = stock.map.localSize;
  const local = size && view
    ? { x: (1 - size.width) * 30 + view.x * 60 - minX, y: (size.width + 1) * 15 + view.y * 30 - minY, width: view.width * 60, height: view.height * 30 }
    : { x: 0, y: 0, width, height };
  return { width, height, chunks, originX: minX, originY: minY, local, missing };
}
