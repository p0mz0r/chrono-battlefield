// Throwaway for the naval wayfinder map: reuse the race engine, never shipped.
import { importBattlefield } from '../battlefield/import.js';
import { CHUNK } from '../battlefield/terrain.js';
import { remapped } from '../battlefield/objects.js';
import { readInstall } from '../install/read.js';
import { loadMap, mountTheater } from '../ra2/mount.js';
import { HvaFile, IniFile, Palette, VxlFile } from '../ra2/index.js';
import { renderVoxelToSprites } from '../ra2/render/voxelRender.js';
import { theaterArtExt } from '../ra2/theater.js';
import { HOUSE_COLOURS } from '../assets/rhino.js';
import { findRoute, TICK_HZ } from '../movement/index.js';
import { loadCourse, mapHash, type CourseFile } from './course.js';
import { createRace, simulateRace, standings, tickRace, ticksDue } from './race.js';

const canvas = document.querySelector('canvas')!, ctx = canvas.getContext('2d')!;
const status = document.querySelector<HTMLParagraphElement>('#status')!;
const select = document.querySelector<HTMLSelectElement>('#course')!;
const seed = document.querySelector<HTMLInputElement>('#seed')!;
const speed = document.querySelector<HTMLSelectElement>('#speed')!;
const overview = document.querySelector<HTMLInputElement>('#overview')!;
const showLine = document.querySelector<HTMLInputElement>('#line')!;
const restart = document.querySelector<HTMLButtonElement>('#restart')!;
const pause = document.querySelector<HTMLButtonElement>('#pause')!;
const state = document.querySelector<HTMLElement>('#state')!;
type XY = [number, number];

function pixels(rgba: Uint8Array | Uint8ClampedArray, width: number, height: number) {
  const image = new OffscreenCanvas(width, height);
  image.getContext('2d')!.putImageData(new ImageData(new Uint8ClampedArray(rgba), width, height), 0, 0);
  return image;
}

async function main() {
  const path = 'Tsunami.mmx', bytes = await readInstall(path), map = await loadMap(readInstall, path);
  const vfs = await mountTheater(readInstall, map.theater);
  status.textContent = 'Drawing Tsunami and stock Destroyers…';
  const battlefield = await importBattlefield(readInstall, path, vfs), grid = battlefield.grid;
  // Only this prototype's grid changes; no install/cache/course format changes.
  grid.speed = grid.land.map((land, i) => land === 'Water' && !(grid.bridge[i]! >= 0 && grid.bridges[grid.bridge[i]!]!.kind === 'low') ? 1 : 0);
  grid.deck.fill(-1);
  const water = grid.speed.map((s, i) => s && !grid.blocked[i] ? i : -1).filter((i) => i >= 0);
  const near = ([x, y]: XY): XY => {
    const i = water.reduce((best, i) => Math.hypot(i % grid.width - x, Math.floor(i / grid.width) - y) < Math.hypot(best % grid.width - x, Math.floor(best / grid.width) - y) ? i : best);
    return [i % grid.width, Math.floor(i / grid.width)];
  };
  const need = (name: string) => { const data = vfs.openFile(name); if (!data) throw new Error(`Missing install file: ${name}`); return data; };
  const unitPalette = Palette.parse(need(`unit${theaterArtExt(map.theater.toLowerCase())}.pal`));
  const colours = IniFile.parse(need('rulesmd.ini')).getSection('Colors')!;
  const palettes = HOUSE_COLOURS.map((name) => Palette.fromRgb(remapped(unitPalette.rgb, colours.getString(name)!.split(',').map(Number))));
  const ships = renderVoxelToSprites('dest', VxlFile.parse(need('dest.vxl')), HvaFile.parse(need('dest.hva')), palettes, { footprintPx: 122, tilts: 1 });
  const atlases = ships.map((s) => pixels(s.colorRgba, s.atlasWidth, s.atlasHeight));
  const rgbs = palettes.map((p) => `rgb(${p.rgb[48]},${p.rgb[49]},${p.rgb[50]})`);
  const terrain = battlefield.terrain;
  const chunks = terrain.chunks.map((c) => ({ ...c, image: pixels(c.rgba, CHUNK, CHUNK) }));
  const images = battlefield.images.map((i) => pixels(i.rgba, i.width, i.height));
  const project = (x: number, y: number, z = 0) => ({ x: (x - y) * 30 + 30 - terrain.originX, y: (x + y - z) * 15 - terrain.originY });
  const startGrid: XY[] = Array.from({ length: 10 }, (_, i) => near([92 + i % 5, 12 + Math.floor(i / 5)]));
  if (new Set(startGrid.map(String)).size !== 10) throw new Error('Prototype start cells overlap');
  const presets: Record<string, XY[]> = {
    open: [[136, 52]],
    turns: [[104, 24], [120, 36], [136, 48], [144, 68]],
    channel: [[124, 64], [96, 88], [96, 112], [72, 136]],
  };
  let race: ReturnType<typeof createRace>;
  let acc = 0, held = false, ghosts = new Set<number>();
  function reset() {
    const points = presets[select.value]!.map(near), finish = points.pop()!;
    const file: CourseFile = { name: select.selectedOptions[0]!.text, map: path, mapHash: mapHash(bytes), source: 'install', author: 'Westwood', link: '', startGrid, waypoints: points, finish, laps: [], bridges: [] };
    const course = loadCourse(file, bytes, grid);
    for (const [x, y] of startGrid) if (!findRoute(grid, { x, y, deck: false }, course.waypoints[0] ?? course.finish)) throw new Error('Unreachable prototype start');
    race = createRace(course, Number(seed.value) >>> 0);
    simulateRace(race, course, 10);
    race.enabled.clear(); race.chaos.clear();
    acc = 0; held = false; ghosts = new Set(); pause.textContent = 'Pause';
    status.textContent = `${file.name} · ${Math.round(course.length)} cells · seed ${race.seed} · current tank occupancy rules`;
  }
  reset(); restart.disabled = pause.disabled = false;
  restart.onclick = reset; select.onchange = reset;
  pause.onclick = () => { held = !held; pause.textContent = held ? 'Resume' : 'Pause'; };
  let previous = performance.now();
  function draw(now: number) {
    const elapsed = Math.min((now - previous) / 1000, 0.25); previous = now;
    if (!held) {
      let ticks: number; [ticks, acc] = ticksDue(acc, elapsed, Number(speed.value));
      for (let i = 0; i < ticks; i++) {
        tickRace(race);
        for (const t of race.field.tanks) {
          if (t.ghost) ghosts.add(t.id);
          if (grid.land[t.cell.y * grid.width + t.cell.x] !== 'Water' || t.cell.deck) throw new Error('Ship left the water');
        }
      }
    }
    canvas.width = canvas.clientWidth; canvas.height = canvas.clientHeight;
    const rows = standings(race), lead = rows.find((r) => r.finishTime === undefined);
    const tank = race.racers.find((r) => r.name === lead?.name)?.tank;
    const centre = tank ? project(tank.x / 256, tank.y / 256) : project(92.5, 12.5);
    const scale = overview.checked ? Math.min(canvas.width / terrain.width, canvas.height / terrain.height) : 1.35;
    ctx.save(); ctx.translate(canvas.width / 2, canvas.height / 2);
    ctx.scale(scale, scale); ctx.translate(-(overview.checked ? terrain.width / 2 : centre.x), -(overview.checked ? terrain.height / 2 : centre.y));
    ctx.imageSmoothingEnabled = false;
    for (const c of chunks) ctx.drawImage(c.image, c.x, c.y);
    for (const o of battlefield.objects) ctx.drawImage(images[o.image]!, o.x, o.y);
    if (showLine.checked) {
      ctx.beginPath(); ctx.strokeStyle = '#fff8'; ctx.lineWidth = 2 / scale;
      race.course.line.forEach((p, i) => { const q = project(p.x, p.y); if (i) ctx.lineTo(q.x, q.y); else ctx.moveTo(q.x, q.y); }); ctx.stroke();
      [...race.course.waypoints, race.course.finish].forEach((p, i) => {
        const q = project(p.x + 0.5, p.y + 0.5); ctx.strokeStyle = '#ffdb69'; ctx.beginPath(); ctx.ellipse(q.x, q.y, 67.5, 33.75, 0, 0, Math.PI * 2); ctx.stroke();
        ctx.fillStyle = '#fff'; ctx.font = '18px system-ui'; ctx.fillText(i === race.course.waypoints.length ? 'FINISH' : `W${i + 1}`, q.x, q.y - 35);
      });
    }
    for (const r of [...race.racers].sort((a, b) => ((a.tank?.x ?? 0) + (a.tank?.y ?? 0)) - ((b.tank?.x ?? 0) + (b.tank?.y ?? 0)))) {
      const t = r.tank; if (!t) continue;
      const q = project(t.x / 256, t.y / 256), art = ships[r.colour]!, f = art.frames[(Math.round(t.facing / 2048) + 8) % 32]!;
      ctx.globalAlpha = t.ghost ? 0.45 : 1;
      ctx.strokeStyle = '#fff7'; ctx.lineWidth = 1; ctx.beginPath(); ctx.ellipse(q.x, q.y, 26 + race.frame % 20 / 4, 12, 0, 0, Math.PI * 2); ctx.stroke();
      ctx.drawImage(atlases[r.colour]!, f.x, f.y, f.w, f.h, q.x - art.origin![0] + f.offsetX, q.y - art.origin![1] + f.offsetY, f.w, f.h);
      ctx.font = 'bold 16px system-ui'; ctx.lineWidth = 3; ctx.strokeStyle = '#fff'; ctx.strokeText(r.name, q.x - 20, q.y - 48);
      ctx.fillStyle = rgbs[r.colour]!; ctx.fillText(r.name, q.x - 20, q.y - 48); ctx.globalAlpha = 1;
    }
    ctx.restore();
    state.textContent = `${race.phase.toUpperCase()}${held ? ' · PAUSED' : ''}\n${(race.frame / TICK_HZ).toFixed(1)} s since GO\n${race.field.tanks.filter((t) => t.blockedSince >= 0).length} waiting / blocked\n${ghosts.size} ships have ghosted\n\n${rows.map((r, i) => `${i + 1}. ${r.name} · ${r.finishTime === undefined ? `${Math.floor(r.progress * 100)}%` : `${r.finishTime.toFixed(1)} s`}`).join('\n')}`;
    document.body.dataset.ready = '1';
    document.body.dataset.prototype = JSON.stringify({ phase: race.phase, frame: race.frame, finished: race.results.length, ghosts: ghosts.size, course: select.value });
    requestAnimationFrame(draw);
  }
  requestAnimationFrame(draw);
}
void main().catch((error: unknown) => { status.textContent = String(error); console.error(error); });
