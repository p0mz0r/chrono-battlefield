import { Application, Container, Graphics, Rectangle, Sprite, Text, Texture, UPDATE_PRIORITY } from 'pixi.js';
import type { CellGrid } from './battlefield/grid.js';
import { openInstall, readInstall } from './install/read.js';
import { bindSetupKey, chatSource, extensionOn, extensionSeen, lendToSetup, offerRewards, setupDone, showChat, showSetup, watchChat, watchGameLink } from './install/setup.js';
import { opensOnExtension } from './install/wizard.js';
import { connectStreamerBot, type ChatSource } from './chat/streamerBot.js';
import { connectTwitch } from './chat/twitch.js';
import { connectGameLink } from './chat/gameLink.js';
import { twitchSession } from './chat/twitchLogin.js';
import { floorLevel, LEPTONS_PER_CELL, spotLevel, STEPS, tankCell, TICK_HZ, type Cell, type Spot } from './movement/index.js';
import { loadCourse as loadCourseArt, type Sprite as CachedSprite } from './load.js';
import { BRIDGE_ACTOR } from './race/bridge.js';
import { sequenceFrame } from './ra2/render/sequence.js';
import { desolatorFrame, SHIP_FOOTPRINT_PX, WAKE_ALPHA } from './assets/rhino.js';
import { loadSounds, SHIP_CUES } from './audio.js';
import { facingAngle, FACING_COUNT, projectModelPoint, rampTilt, tiltOf } from './ra2/render/voxelRender.js';
import { FACTORY_SIZE, loadCourse, SHIPYARD_SIZE, mapHash, type Course, type CourseFile, type CourseObstacle, type LinePoint } from './race/course.js';
import { BIG_EVENTS, chat, SQUID_HOLD, commandList, createRace, DESOLATOR, droneSpot, KIROV, kirovDrops, kirovImpacts, latestEvent, MAGNETRON, NUKE_FALL, playingEvent, secondsLeft, SINK, standings, tickRace, ticksDue, TRIAL_SPEED, type Race, type Racer, type Turn } from './race/race.js';
import { clampFrame, directorShot, placeShot, scrollStep, type Shot } from './race/camera.js';
import { bridgeLabels, dropRipple, mountStreamView, readable, thrownAt, WAKE_FRAME, type CameraMode, type Ripple } from './race/view.js';
import { mountOperator, readChoices } from './race/operator.js';
import { importedCourses, importFolder, offeredCourses } from './race/courseFile.js';
import { depthTexture, silhouette, type DepthChunks } from './silhouette.js';

// The race page: a bundled course over its battlefield, the race as the stream sees it (camera modes in race/camera.ts,
// overlay in race/view.ts; the dev panel's button switches Overview / Director).
// `?course=<file name without .json>`, `?seed=N` (race seed), `?zoom=N` (fixed zoom, following the leading tank), `?cell=x,y` (centre
// there). Dev only: `?grid=1` or `G` (passability, ideal line, waypoints), `?fast=N` runs N× game speed, and the
// test-chat panel's URL shortcuts (race/devPanel.ts).
const splash = document.getElementById('splash')!, splashLine = splash.querySelector('p')!;
/** The splash's progress line; an error stays on the splash, in red. */
const progress = (text: string, error = false) => { splashLine.textContent = text; splashLine.classList.toggle('error', error); };
const hud = document.getElementById('hud')!;
const params = new URLSearchParams(location.search);
const cellParam = (name: string): Cell | undefined => {
  const [x, y] = (params.get(name) ?? '').split(',').map(Number);
  return Number.isInteger(x) && Number.isInteger(y) ? { x: x!, y: y! } : undefined;
};

/** Courses bundled at build from `courses/*.json`. */
const COURSES = import.meta.glob<CourseFile>('../courses/*.json', { eager: true, import: 'default' });
// Dev: Vite's server answers *.map as a source map (application/json), so an eager import broke the whole page; dev fetches /courses/maps instead.
// Lazy, so a map Vite cannot import only matters if it is the one requested.
const COURSE_MAPS = import.meta.glob<string>('../courses/maps/*', { query: '?url', import: 'default' });

/** World scale under which tank labels are number chips rather than names (Overview ≈ 0.7, Director ≥ 1.8). */
const CHIPS_BELOW = 1.2;
/** Seconds a knockback's throw is drawn over, however far it goes. */
const KNOCK_THROW = 0.5;
/** Px a Magnetron's beam lifts its target off the ground, reached within this many seconds of its turn. */
const LIFT = { px: 42, rise: 0.8 };

/** A cached WebP decoded straight into a texture; its pixels never sit in a JS buffer. */
const blobTexture = async (image: Blob) => Texture.from(await createImageBitmap(image));

async function frameTextures(s: CachedSprite): Promise<Texture[]> {
  const { source } = await blobTexture(s.image);
  return s.frames.map((f) => new Texture({ source, frame: new Rectangle(f.x, f.y, f.w, f.h) }));
}

/** An SHP animation's frames, each in its place on the full SHP canvas (anchor 0.5 = the SHP's centre). */
async function animTextures(s: CachedSprite): Promise<Texture[]> {
  const { source } = await blobTexture(s.image);
  const orig = new Rectangle(0, 0, s.spriteWidth, s.spriteHeight);
  return s.frames.map((f) => new Texture({ source, frame: new Rectangle(f.x, f.y, f.w, f.h), orig, trim: new Rectangle(f.offsetX, f.offsetY, f.w, f.h) }));
}

/** Stock animations play at 15 frames a second. */
const ANIM_FPS = 15;
/** The wake ripple at the ships' scale: 2 Rhinos long where the Destroyer is about 2.25 at true scale. */
const WAKE_SCALE = 2 / 2.25;
/**
 * The frame of a giant squid's grab (`sqdg.shp`) `held` s into its hold, over a ship on prerender frame `f`: 10 frames
 * a direction (clockwise from screen up) of tentacles rising (0-79), holding on a loop (80-159) and letting go (160-239).
 */
// ponytail: that layout is read off the frames, not from any INI; check `sqdg.shp` again if a grab looks wrong on stream.
const squidGrabFrame = (f: number, held: number) => {
  const dir = (Math.round(f / 4) + 7) % 8, step = Math.floor(held * ANIM_FPS), left = Math.floor((SQUID_HOLD - held) * ANIM_FPS);
  return left < 10 ? 160 + dir * 10 + Math.min(9, 9 - left) : step < 10 ? dir * 10 + step : 80 + dir * 10 + step % 10;
};

/** Passability as movement sees it: red impassable or blocked, yellow slow, blue ramp, cyan high-bridge deck. */
function passability(grid: Course['grid'], originX: number, originY: number): Graphics {
  const g = new Graphics();
  const diamond = (x: number, y: number, level: number) => {
    const sx = (x - y) * 30 - originX, sy = (x + y - level) * 15 - originY;
    return [sx + 30, sy, sx + 60, sy + 15, sx + 30, sy + 30, sx, sy + 15];
  };
  for (let i = 0; i < grid.width * grid.height; i++) {
    const x = i % grid.width, y = (i - x) / grid.width;
    const speed = grid.blocked[i] ? 0 : grid.speed[i]!;
    const color = speed === 0 ? 0xff2020 : speed < 1 ? 0xffd000 : grid.ramp[i] ? 0x3070ff : undefined;
    if (color !== undefined) g.poly(diamond(x, y, grid.level[i]!)).fill({ color, alpha: 0.4 });
    if (grid.deck[i]! >= 0) g.poly(diamond(x, y, grid.deck[i]!)).fill({ color: 0x00e0ff, alpha: 0.5 });
  }
  return g;
}

/** Phase, countdown, standings and results as plain text. */
function hudText(race: Race): string {
  const left = secondsLeft(race), name = race.course.file.name;
  const rows = (race.phase === 'results' ? race.results : standings(race)).map((s, i) => {
    const state = s.finishTime !== undefined ? `${s.finishTime.toFixed(1)} s` : race.phase === 'results' ? 'DNF' : `${Math.floor(s.progress * 100)}%`;
    return `${String(i + 1).padStart(2)}. ${s.name.padEnd(16)}${s.bot ? ' bot' : '    '}  ${state}`;
  }).join('\n');
  let heading: string;
  switch (race.phase) {
    case 'idle': heading = `${name}\nNo race.`; break;
    case 'join': heading = `${name}: join window ${left} s`; break;
    case 'countdown': heading = `${name}\n${left}`; break;
    case 'racing': heading = `${name}${race.timer > 0 ? `: finish timer ${left} s` : ''}`; break;
    case 'results': heading = `${name}: results`; break;
    case 'cancelled': heading = `${name}: Race cancelled`; break;
  }
  const commands = commandList(race);
  return `${heading}\n${rows}${commands.length ? `\n\n${commands.join('  ')}` : ''}${race.phase === 'racing' && race.feed.length ? `\n\n${race.feed.join('\n')}` : ''}`;
}

async function main() {
  if (import.meta.env.DEV) {
    const next = sessionStorage.getItem('courseEditorNext');
    if (next) { sessionStorage.removeItem('courseEditorNext'); location.href = next; return; }
  }
  // Held open while the page runs: the launcher quits once no page has held it for 30 s (ADR 0009).
  if (!import.meta.env.DEV) new EventSource('/__alive');
  let live: Race | undefined; // setup stays off stream while a race runs
  bindSetupKey(() => !live || ['idle', 'results', 'cancelled'].includes(live.phase));
  progress('Reading the install…');
  const problems = await openInstall();
  if (problems.length) {
    progress('RA2 + YR install not found', true);
    showSetup(problems);
    return;
  }
  progress('Loading courses…');
  const savedCourse = readChoices().course;
  const courseName = params.get('course') ?? (savedCourse && savedCourse !== 'random' ? savedCourse : undefined), edit = import.meta.env.DEV && params.get('edit') === '1';
  // Bundled courses, then those the operator imported (race setup > Import courses), by id.
  const imported = edit ? [] : await importedCourses().catch(() => []);
  // The launcher serves the course files beside the exe (courses\, the release's own included); new ones join `imported`.
  const launcherFiles = (path: string) => edit || import.meta.env.DEV ? {} : fetch(path).then((res) => res.json() as Promise<Record<string, string>>).catch(() => ({}));
  const report = await importFolder(await launcherFiles('/__courses'), imported, (path) => readInstall(path));
  // Release courses that differ from the operator's file in courses\: race setup asks which to replace (#270).
  const offered = offeredCourses(await launcherFiles('/__courses/offered'));
  const courses: Record<string, CourseFile> = { ...COURSES, ...Object.fromEntries(imported.map((entry) => [entry.id, entry.course])) };
  const find = (name?: string) => Object.entries(courses).find(([path]) => !name || path === name || path.endsWith(`/${name}.json`))?.[1];
  // A remembered choice may since have been removed (an imported course): then the first course.
  let file = find(courseName) ?? (params.has('course') ? undefined : find());
  if (!file && !edit) throw new Error(`No course ${courseName}`);
  const mapPath = edit && params.get('map') || file!.map;
  const source = edit && params.get('map') ? (params.get('source') === 'shipped' ? 'shipped' : 'install') : file!.source;
  const embedded = imported.find((entry) => entry.course === file)?.map;
  const url = source !== 'shipped' || embedded ? undefined : import.meta.env.DEV ? `/courses/maps/${encodeURIComponent(mapPath)}` : await COURSE_MAPS[`../courses/maps/${mapPath}`]?.();
  if (source === 'shipped' && !url && !embedded) throw new Error(`Missing shipped map ${mapPath}`);
  const read = source === 'shipped' ? async (path: string, offset?: number, length?: number) => {
    if (path !== mapPath) return readInstall(path, offset, length);
    const response = embedded ? undefined : await fetch(url!);
    if (response && !response.ok) throw new Error(`Missing shipped map ${mapPath}`);
    const bytes = embedded ?? new Uint8Array(await response!.arrayBuffer());
    return offset === undefined ? bytes : bytes.subarray(offset, offset + length!);
  } : readInstall;
  progress('Loading the battlefield…');
  const started = performance.now();
  const { map, mapBytes, art: { battlefield, rhinos, rhinoShadow, ships, shipShadow, wake, tesla, magnetron, v3, missile, warpOut, warpIn, fire, nuke, mushroom, kirov, bomb, kirovBlast, kirovSplash, desolator, ivan, engineer, warFactory, drone, shipyard, squid, squidGrab }, cached } = await loadCourseArt(read, mapPath);
  if (edit && params.get('map')) {
    const first = battlefield.grid.speed.findIndex((speed, i) => speed > 0 && !battlefield.grid.blocked[i] && battlefield.grid.deck[i]! < 0);
    if (first < 0) throw new Error('Map has no drivable ground cells');
    const p: [number, number] = [first % battlefield.grid.width, Math.floor(first / battlefield.grid.width)];
    file = { name: mapPath.replace(/\.[^.]+$/, ''), map: mapPath, mapHash: mapHash(mapBytes), source,
      author: source === 'install' ? 'Westwood Studios' : '', link: '', startGrid: Array.from({ length: 10 }, () => [...p] as [number, number]), waypoints: [], laps: [], finish: [...p], bridges: [] };
  }
  const course = loadCourse(file!, mapBytes, battlefield.grid);
  const { terrain, images, objects, grid } = battlefield;
  const level = (x: number, y: number) => grid.level[y * grid.width + x] ?? 0;
  /** A tank's drawn height: its bridge deck, or the ground under its exact position (#149). */
  const tankLevel = (x: number, y: number, on: Spot) => on.deck ? spotLevel(grid, on) : floorLevel(grid, x, y);
  /** A tank's drawn lean: the ramp of the cell its centre is in, as RA2's Drive locomotor does (#150); a deck is flat. */
  const tankTilt = (x: number, y: number, on: Spot) => on.deck ? 0 : tiltOf(grid.ramp[Math.floor(y) * grid.width + Math.floor(x)] ?? 0);
  const race = createRace(course, Number(params.get('seed') ?? Date.now() % 1e9));
  live = race;
  const sounds = await loadSounds(read);

  const { originX: minX, originY: minY } = terrain;
  /** Battlefield px of a point in cell units (cell centre = x + 0.5). */
  const toScreen = (fx: number, fy: number, z: number) => ({ x: (fx - fy) * 30 + 30 - minX, y: (fx + fy - z) * 15 - minY });
  const diamond = (x: number, y: number) => {
    const p = toScreen(x, y, level(x, y));
    return [p.x, p.y, p.x + 30, p.y + 15, p.x, p.y + 30, p.x - 30, p.y + 15];
  };

  const app = new Application();
  await app.init({ resizeTo: window, background: '#000' });
  document.body.prepend(app.canvas);
  const world = new Container();
  app.stage.addChild(world);
  const depth: DepthChunks = new Map();
  // Decoded side by side (the browser decodes off the main thread), added in order.
  const decoded = await Promise.all(terrain.chunks.map((chunk) => Promise.all([blobTexture(chunk.image), createImageBitmap(chunk.depth, { premultiplyAlpha: 'none', colorSpaceConversion: 'none' })])));
  terrain.chunks.forEach((chunk, i) => {
    const sprite = new Sprite(decoded[i]![0]);
    sprite.position.set(chunk.x, chunk.y);
    world.addChild(sprite);
    depth.set(`${chunk.x},${chunk.y}`, depthTexture(decoded[i]![1]));
  });
  // Course obstacles are terrain laid on the water: over the battlefield's tiles, under everything else; the editor redraws them.
  // ponytail: not depth-sorted, so a ship sailing just north of a moored boat draws over its superstructure; sort boats among the
  // ships if that shows on stream (hull clearance keeps them apart, so only the overlap of art is wrong).
  const obstacleTex = Object.fromEntries(await Promise.all(Object.entries(battlefield.obstacleImages).map(async ([kind, facings]) =>
    [kind, await Promise.all(facings.map((img) => blobTexture(img.image)))] as const)));
  const obstacleLayer = new Container();
  world.addChild(obstacleLayer);
  let shownObstacles = '';
  const drawObstacles = (obstacles: CourseObstacle[]) => {
    const key = JSON.stringify(obstacles);
    if (key === shownObstacles) return;
    shownObstacles = key;
    for (const old of obstacleLayer.removeChildren()) old.destroy();
    for (const { kind, at: [x, y], facing = 0 } of obstacles) {
      const img = battlefield.obstacleImages[kind]?.[facing], tex = obstacleTex[kind]?.[facing];
      if (!img || !tex || x >= grid.width || y >= grid.height) continue; // the editor lists it as invalid
      const p = toScreen(x, y, level(x, y)), sprite = new Sprite(tex);
      sprite.position.set(p.x + img.x, p.y + img.y);
      obstacleLayer.addChild(sprite);
    }
  };
  drawObstacles(course.file.obstacles ?? []);
  // The finish area, chequered.
  const finish = new Graphics({ label: 'finish-area' }); // the editor redraws it as the finish moves
  for (const i of course.finishArea) {
    const x = i % grid.width, y = (i - x) / grid.width;
    finish.poly(diamond(x, y)).fill({ color: (x + y) % 2 ? 0xffffff : 0x111111, alpha: 0.6 });
  }
  world.addChild(finish);
  const textures = await Promise.all(images.map((img) => blobTexture(img.image)));
  const things = new Container({ sortableChildren: true });
  const bridgeSprites = new Map<number, Sprite[]>();
  for (const obj of objects) {
    const sprite = new Sprite(textures[obj.image]);
    sprite.position.set(obj.x, obj.y);
    sprite.zIndex = obj.z;
    things.addChild(sprite);
    const bridge = obj.kind === 'overlay' ? grid.bridge[obj.cellY * grid.width + obj.cellX] ?? -1 : -1;
    if (bridge >= 0) {
      if (!bridgeSprites.has(bridge)) bridgeSprites.set(bridge, []);
      bridgeSprites.get(bridge)!.push(sprite);
    }
  }
  // The target ring sits on the ground, under the tanks.
  const targetRing = new Graphics();
  // Tank shadows lie on the ground under everything standing on it, outside each tank's silhouette filter.
  // ponytail: a covered tank's shadow still draws over the ground covering it, and a deck tank's under the bridge; give
  // shadows the silhouette's depth test, and a deck layer, if either shows on stream.
  const shadows = new Container();
  // Ships' wakes lie on the water under their shadows and hulls: the stock WAKE1 ripples, one sprite each.
  const wakes = new Container();
  world.addChild(wakes, shadows, targetRing, things);
  const bridgeEffects = bridgeLabels(course.file.bridges, battlefield, toScreen).map(({ id, text, x, y }) => {
    const bridge = grid.bridges[id]!;
    const flash = new Graphics();
    for (const i of bridge.cells) {
      const cx = i % grid.width, cy = (i - cx) / grid.width;
      const z = bridge.kind === 'high' ? grid.level[i]! + 4 : grid.level[i]!;
      const p = toScreen(cx, cy, z);
      flash.poly([p.x, p.y, p.x + 30, p.y + 15, p.x, p.y + 30, p.x - 30, p.y + 15]).fill(0xffffff);
    }
    flash.visible = false;
    world.addChild(flash);
    const label = new Text({ text, style: { fill: 0xff9a2e, fontSize: 20, fontWeight: '800', fontFamily: 'Segoe UI, sans-serif', stroke: { color: 0x080b10, width: 5 } } });
    label.anchor.set(0, 0.5);
    world.addChild(label);
    return { id, flash, label, x, y, destroyed: !!bridge.destroyed, changedAt: -Infinity };
  });
  // Interaction art over the battlefield: rockets, Tesla tanks, their effects.
  // ponytail: drawn above every object, not depth-sorted; #45 does proper sorting.
  // The Magnetron's beam lights the ground it crosses, so it adds onto what is under it.
  const missiles = new Graphics(), fx = new Container(), beams = new Graphics({ blendMode: 'add' });
  world.addChild(missiles, fx, beams);
  const [v3Tex, missileTex, teslaBody, teslaTurret, magnetronBody, magnetronTurret] = await Promise.all([frameTextures(v3), frameTextures(missile), frameTextures(tesla.body), frameTextures(tesla.turret), frameTextures(magnetron.body), frameTextures(magnetron.turret)]);
  const [warpOutTex, warpInTex, fireTex, nukeTex, mushroomTex] = await Promise.all([animTextures(warpOut), animTextures(warpIn), animTextures(fire), animTextures(nuke), animTextures(mushroom)]);
  const [kirovTex, bombTex, kirovBlastTex, kirovSplashTex, desolatorTex, droneTex, factoryTex] = await Promise.all([frameTextures(kirov), frameTextures(bomb), animTextures(kirovBlast), animTextures(kirovSplash), animTextures(desolator), animTextures(drone), blobTexture(warFactory.image)]);
  const wakeTex = await animTextures(wake);
  const [squidTex, squidGrabTex, shipyardTex] = await Promise.all([animTextures(squid), animTextures(squidGrab), blobTexture(shipyard.image)]);
  // War factories (naval shipyards on a naval course) stand among the battlefield's buildings, drawn and sorted as
  // `placeObjects` places a building; the editor shows its draft's while the course maker moves them.
  let editorFactories: { cells: Cell[]; naval: boolean } | undefined, shownFactories = '', factorySprites: Sprite[] = [];
  const drawFactories = (cells: Cell[], naval: boolean) => {
    if (JSON.stringify([cells, naval]) === shownFactories) return;
    shownFactories = JSON.stringify([cells, naval]);
    for (const old of factorySprites) old.destroy();
    const [image, tex, size] = naval ? [shipyard, shipyardTex, SHIPYARD_SIZE] : [warFactory, factoryTex, FACTORY_SIZE];
    factorySprites = cells.map(({ x, y }) => {
      const sprite = new Sprite(tex), p = toScreen(x, y, level(x, y));
      sprite.position.set(p.x - Math.floor(image.width / 2), p.y - Math.floor(image.height / 2));
      sprite.zIndex = (x + y + size[0] + size[1]) * 15;
      return things.addChild(sprite);
    });
  };
  /** The Kirov's heading frame, towards its target until that is under it, so it doesn't spin there. */
  let kirovFrame = 0;
  const KIROV_UP = 110;
  /** Screen point on the ground under a point in cells. */
  const ground = (x: number, y: number) => toScreen(x, y, level(Math.min(Math.max(Math.floor(x), 0), grid.width - 1), Math.min(Math.max(Math.floor(y), 0), grid.height - 1)));
  // The nuke's white flash covers the whole screen, over the battlefield and under the overlay.
  const nukeFlash = new Graphics().rect(0, 0, 1, 1).fill(0xffffff);
  app.stage.addChild(nukeFlash);
  /** Where the last nuke landed: its mushroom cloud stays there as the tank drives on. */
  let blast: { turn: Turn; x: number; y: number } | undefined;
  /** Prerender frame for a heading in cells (see the Rhino's `+ 8` below). */
  const frameOf = (dx: number, dy: number) => (Math.round((Math.atan2(dx, -dy) / (2 * Math.PI)) * 32) + 40) % 32;
  let fxUsed = 0;
  const droneSprites: Sprite[] = [];
  const bridgeActors: Sprite[] = [];
  const [ivanTex, engineerTex] = await Promise.all([animTextures(ivan), animTextures(engineer)]);
  const put = (tex: Texture, x: number, y: number) => {
    const sprite = (fx.children[fxUsed++] as Sprite | undefined) ?? fx.addChild(new Sprite());
    sprite.anchor.set(0.5);
    Object.assign(sprite, { texture: tex, visible: true, alpha: 1, tint: 0xffffff });
    sprite.position.set(x, y);
    sprite.scale.set(1);
    return sprite;
  };
  /** A Tesla tank or Desolator going down in place: `parts` (as `put` draws them) lowered `down` (0-1) of their height, cut off at the waterline under their lowest pixel. */
  // ponytail: a new cropped texture per part a frame, for the 1.5 s it sinks; pool them if sinking units get common.
  const sinking = (parts: { tex: Texture; x: number; y: number }[], down: number) => {
    const boxes = parts.map(({ tex, y }) => {
      const trim = tex.trim ?? new Rectangle(0, 0, tex.frame.width, tex.frame.height), top = y - tex.orig.height / 2 + trim.y;
      return { trim, top, bottom: top + trim.height };
    });
    const water = Math.max(...boxes.map((b) => b.bottom)), drop = down * (water - Math.min(...boxes.map((b) => b.top)));
    parts.forEach(({ tex, x, y }, i) => {
      const { trim, top } = boxes[i]!, h = Math.min(trim.height, Math.floor(water - top - drop));
      if (h > 0) put(new Texture({ source: tex.source, frame: new Rectangle(tex.frame.x, tex.frame.y, tex.frame.width, h), orig: tex.orig, trim: new Rectangle(trim.x, trim.y, trim.width, h) }), x, y + drop);
    });
  };
  /** Tesla strikes that went off (for the discharge). */
  const zaps: { x: number; y: number; at: number }[] = [];
  let charging = new Set<Race['teslas'][number]>();
  /**
   * The Magnetron's beam from its emitter to the tank it holds, as YR draws it (docs/research/magnetron-beam.md): a flat
   * band of light, MagnaBeamColor's pale pink at the Magnetron cooling to blue-violet at the tank, brightest down its middle.
   */
  const magneticBeam = (x0: number, y0: number, x1: number, y1: number, now: number, alpha: number) => {
    const SEGMENTS = 16, pink = [255, 200, 255], blue = [70, 50, 255];
    for (let i = 0; i < SEGMENTS; i++) {
      const s = i / SEGMENTS, t = (i + 1) / SEGMENTS, mix = (s + t) / 2;
      const color = pink.reduce((c, v, k) => c << 8 | Math.round(v + (blue[k]! - v) * mix), 0);
      // A faint shimmer running from the tank to the Magnetron.
      const shimmer = 0.85 + 0.15 * Math.sin(now * 0.5 + mix * 12);
      const from = { x: x0 + (x1 - x0) * s, y: y0 + (y1 - y0) * s }, to = { x: x0 + (x1 - x0) * t, y: y0 + (y1 - y0) * t };
      for (const [width, strength] of [[12, 0.16], [7, 0.22], [3, 0.3]] as const) {
        beams.moveTo(from.x, from.y).lineTo(to.x, to.y).stroke({ color, width, alpha: alpha * strength * shimmer, cap: 'round' });
      }
    }
  };
  const ring = (x: number, y: number, z: number, cells: number) => {
    const p = toScreen(x, y, z);
    return missiles.ellipse(p.x, p.y, cells * 30 * Math.SQRT2, cells * 15 * Math.SQRT2);
  };
  const arcs = (x: number, y: number, reach: number, n: number, color: number) => {
    for (let i = 0; i < n; i++) {
      let a = Math.random() * 2 * Math.PI, px = x, py = y;
      missiles.moveTo(px, py);
      for (let k = 0; k < 4; k++) {
        a += (Math.random() - 0.5) * 1.2;
        px += Math.cos(a) * reach / 4; py += Math.sin(a) * reach / 8;
        missiles.lineTo(px, py);
      }
    }
    missiles.stroke({ color, width: 2, alpha: 0.9 });
  };
  if (import.meta.env.DEV) { // the stream never shows the course line or waypoints
    const overlay = passability(course.grid, terrain.originX, terrain.originY); // war factories show as blocked
    const linePoint = (p: LinePoint) => toScreen(p.x, p.y, spotLevel(grid, { x: Math.floor(p.x), y: Math.floor(p.y), deck: p.deck }));
    course.line.forEach((p, i) => (i ? overlay.lineTo(linePoint(p).x, linePoint(p).y) : overlay.moveTo(linePoint(p).x, linePoint(p).y)));
    overlay.stroke({ color: 0xffffff, width: 2, alpha: 0.7 });
    for (const fork of course.forks.values()) {
      fork.line.forEach((p, i) => (i ? overlay.lineTo(linePoint(p).x, linePoint(p).y) : overlay.moveTo(linePoint(p).x, linePoint(p).y)));
      overlay.stroke({ color: 0x9de675, width: 2, alpha: 0.8 });
    }
    for (const [x, y] of course.file.waypoints) overlay.poly(diamond(x, y)).fill({ color: 0xff00ff, alpha: 0.7 });
    overlay.visible = params.get('grid') === '1';
    world.addChild(overlay);
    addEventListener('keydown', (e) => {
      if ((e.key === 'g' || e.key === 'G') && !(e.target as HTMLElement).closest('input, select, textarea')) overlay.visible = !overlay.visible;
    });
  }

  // The Rhinos: one view per racer once its tank is on the start grid, labelled with its name.
  // One Rhino per house colour; a racer drives the one its join order gave it.
  const rhinoTex = await Promise.all(rhinos.map(async (t) => ({ body: await frameTextures(t.body), turret: await frameTextures(t.turret) })));
  // On a naval course each racer sails an Allied Destroyer instead: hull only, flat on the water. The editor's
  // trial race can switch course type, so each frame picks the look of the race's course.
  const shipTex = await Promise.all(ships.map((s) => frameTextures(s)));
  // The shadow's origin goes on the hull's, which is about the hull frame's centre.
  const look = async (hull: CachedSprite, shadow: CachedSprite, body: (r: Racer) => Texture[]) => ({ body, shadowTex: await frameTextures(shadow),
    shadowAnchor: [shadow.origin![0] / shadow.spriteWidth, shadow.origin![1] / shadow.spriteHeight] as const,
    shadowAt: { x: hull.origin![0] - hull.spriteWidth / 2, y: hull.origin![1] - hull.spriteHeight / 2 } });
  const looks = { land: await look(rhinos[0]!.body, rhinoShadow, (r) => rhinoTex[r.colour]!.body), naval: await look(ships[0]!, shipShadow, (r) => shipTex[r.colour]!) };
  let naval = false, { body: hullTex, shadowTex, shadowAnchor, shadowAt } = looks.land;
  const colourOf = (r: Racer) => rhinos[r.colour]!.rgb;
  // Labels sit on their own layer over everything, at a constant screen size: number chips zoomed out, names zoomed in.
  const tags = new Container();
  world.addChild(tags);
  const views = new Map<Racer, { view: Container; shadow: Sprite; body: Sprite; turret: Sprite; fire: Sprite; grab: Sprite; effects: Graphics; tag: Container; chip: Graphics; label: Text; hide: ReturnType<typeof silhouette>; prev: { x: number; y: number }; wake: Ripple[]; shown: { x: number; y: number } | undefined; throw: { of: Racer['knock']; path: { x: number; y: number }[] } | undefined }>();
  const viewOf = (r: Racer) => {
    let v = views.get(r);
    if (!v) {
      const body = new Sprite(rhinoTex[0]!.body[0]), turret = new Sprite(rhinoTex[0]!.turret[0]);
      body.anchor.set(0.5);
      turret.anchor.set(0.5);
      const shadow = new Sprite();
      shadows.addChild(shadow);
      const label = new Text({ text: r.name, style: { fill: readable(colourOf(r)), fontSize: 20, fontWeight: '700', fontFamily: 'Segoe UI, sans-serif', stroke: { color: 0x000000, width: 4 } } });
      label.anchor.set(0.5, 1);
      const chip = new Graphics().circle(0, -16, 16).fill(colourOf(r)).stroke({ color: 0xffffff, width: 2 });
      const tag = new Container();
      tag.addChild(chip, label);
      tags.addChild(tag);
      const view = new Container();
      const effects = new Graphics(), fire = new Sprite(fireTex[0]), grab = new Sprite();
      fire.anchor.set(0.5);
      grab.anchor.set(0.5);
      view.addChild(effects, body, turret, fire, grab);
      things.addChild(view);
      views.set(r, (v = { view, shadow, body, turret, fire, grab, effects, tag, chip, label, hide: silhouette(view, depth, readable(colourOf(r))), prev: { x: r.tank!.x, y: r.tank!.y }, wake: [], shown: undefined, throw: undefined }));
    }
    return v;
  };

  const focus = cellParam('cell');
  const zoom = Number(params.get('zoom')) || (focus ? 1 : 0);
  let cameraMode: CameraMode = 'overview';
  const colours = rhinos.map((t) => t.rgb);
  const drawOverlay = edit ? undefined : mountStreamView(colours, showChat(), extensionOn());
  let chatLink: ChatSource | undefined, gameLink: ReturnType<typeof connectGameLink> | undefined;
  if (edit) world.scale.set(Math.min(app.screen.width / terrain.width, app.screen.height / terrain.height));
  const bounds = [...course.line, ...[...course.forks.values()].flatMap((fork) => fork.line)]
    .map((point) => toScreen(point.x, point.y, level(Math.floor(point.x), Math.floor(point.y))));
  const minCourseX = Math.min(...bounds.map((p) => p.x)), maxCourseX = Math.max(...bounds.map((p) => p.x));
  const minCourseY = Math.min(...bounds.map((p) => p.y)), maxCourseY = Math.max(...bounds.map((p) => p.y));
  const overviewScale = () => Math.min((app.screen.width - 440) / (maxCourseX - minCourseX + 320), (app.screen.height - 160) / (maxCourseY - minCourseY + 320));
  let shot: Shot | undefined;
  /** Overview's frame once the operator pans or zooms it; `C` or a new join window drops it back to the whole course. */
  let manualFrame: { scale: number; x: number; y: number } | undefined;
  let lastPhase = race.phase;
  /** The editor's own frame while Director holds the camera in its trial race (#244); put back when Director lets go. */
  let editorFrame: { scale: number; x: number; y: number } | undefined;
  const leaveDirector = () => {
    if (!editorFrame) return;
    world.scale.set(editorFrame.scale); world.position.set(editorFrame.x, editorFrame.y);
    editorFrame = shot = undefined; cameraMode = 'overview';
  };

  // Fixed-step simulation, drawn interpolated. A trial race runs at the operator's speed; dev's `?fast` speeds a live one.
  const fast = import.meta.env.DEV ? Number(params.get('fast')) || 1 : 1;
  let acc = 0, trialSpeed = TRIAL_SPEED.min;
  /** Steps the trial race speed within 100–300%; returns it. */
  const speed = (step: number) => (trialSpeed = Math.min(TRIAL_SPEED.max, Math.max(TRIAL_SPEED.min, trialSpeed + step)));
  app.ticker.add((t) => {
    const [ticks, rest] = ticksDue(acc, t.deltaMS / 1000, race.trial ? trialSpeed : fast);
    acc = rest;
    for (let n = 0; n < ticks; n++) {
      for (const [r, v] of views) v.prev = { x: r.tank!.x, y: r.tank!.y };
      tickRace(race);
      if (race.course.file.type === 'naval') for (const [r, { prev, wake }] of views) {
        const t = r.tank!;
        dropRipple(wake, { x: prev.x / LEPTONS_PER_CELL, y: prev.y / LEPTONS_PER_CELL }, { x: t.x / LEPTONS_PER_CELL, y: t.y / LEPTONS_PER_CELL, facing: t.facing }, race.frame);
      }
    }
    naval = race.course.file.type === 'naval';
    ({ body: hullTex, shadowTex, shadowAnchor, shadowAt } = naval ? looks.naval : looks.land);
    for (const cue of race.sounds.splice(0)) sounds.play(naval ? SHIP_CUES[cue] ?? cue : cue);
    for (const [r, v] of views) if (!race.racers.includes(r)) { // a new race
      v.view.destroy({ children: true });
      v.tag.destroy({ children: true });
      v.shadow.destroy();
      views.delete(r);
    }
    if (race.phase === 'join' && lastPhase !== 'join') manualFrame = undefined;
    lastPhase = race.phase;
    if (!['countdown', 'racing'].includes(race.phase)) leaveDirector(); // the trial race is over
    if (!edit || editorFrame) { // the camera (the editor's only in Director), before anything is placed: labels counter-scale against it
    shot = cameraMode === 'director' && race.phase === 'racing' ? directorShot(race, shot) : undefined;
    const scale = zoom || (cameraMode === 'director' && race.phase === 'racing' ? Math.max(1.8, overviewScale() * 2.5) : overviewScale());
    // `?zoom` without `?cell` follows the leading unfinished tank.
    const followed = shot?.racer.tank ?? (zoom ? race.racers.find((r) => r.name === standings(race).find((s) => s.finishTime === undefined)?.name)?.tank : undefined);
    const target = focus ? toScreen(focus.x, focus.y, level(focus.x, focus.y)) : followed ? toScreen(followed.x / LEPTONS_PER_CELL, followed.y / LEPTONS_PER_CELL, tankLevel(followed.x / LEPTONS_PER_CELL, followed.y / LEPTONS_PER_CELL, followed.cell)) : { x: (minCourseX + maxCourseX) / 2, y: (minCourseY + maxCourseY) / 2 };
    world.scale.set(scale);
    world.position.set((app.screen.width + (cameraMode === 'overview' ? 360 : 0)) / 2 - target.x * scale, app.screen.height / 2 - target.y * scale);
    if (manualFrame && cameraMode === 'overview') {
      Object.assign(manualFrame, clampFrame(manualFrame, terrain.local, app.screen)); // written back, so scrolling back from the edge starts at once
      world.scale.set(manualFrame.scale); world.position.set(manualFrame.x, manualFrame.y);
    }
    }
    const a = Math.min(acc * TICK_HZ, 1);
    // A nuke's impact: a white flash and ~0.5 s of screen shake while the race runs on.
    const sinceNuke = race.landed?.event === 'nuke' ? (race.frame + a - race.landed.lands!) / TICK_HZ : Infinity;
    nukeFlash.visible = sinceNuke < 0.4;
    nukeFlash.alpha = 0.9 * (1 - sinceNuke / 0.4);
    nukeFlash.scale.set(app.screen.width, app.screen.height);
    if (sinceNuke < 0.5) world.position.set(world.position.x + (Math.random() - 0.5) * 24 * (1 - sinceNuke / 0.5), world.position.y + (Math.random() - 0.5) * 24 * (1 - sinceNuke / 0.5));
    const ordered = standings(race), now = race.frame + a, playing = playingEvent(race);
    // Each ripple of a wake plays WAKE1's frames where it was dropped.
    let wakesUsed = 0;
    for (const { wake } of views.values()) for (const { x, y, at } of wake) {
      const tex = wakeTex[Math.floor((now - at) / WAKE_FRAME)];
      if (!tex) continue;
      const sprite = (wakes.children[wakesUsed++] as Sprite | undefined) ?? wakes.addChild(Object.assign(new Sprite(), { anchor: 0.5, scale: WAKE_SCALE, alpha: WAKE_ALPHA }));
      const p = ground(x, y);
      Object.assign(sprite, { texture: tex, visible: true }).position.set(p.x, p.y);
    }
    for (let i = wakesUsed; i < wakes.children.length; i++) wakes.children[i]!.visible = false;
    // The Magnetron playing or last landed: the frame its turn came, and the frame it let go (Infinity while it holds).
    const magnetronTurn = latestEvent(race)?.event === 'magnetron' ? latestEvent(race) : undefined;
    const beamOn = magnetronTurn && magnetronTurn.lands! - BIG_EVENTS.magnetron.buildUp * TICK_HZ, letGo = !magnetronTurn ? undefined : magnetronTurn === playing ? Infinity : magnetronTurn.lands;
    for (const r of race.racers) {
      const tank = r.tank;
      if (!tank) continue;
      const v = viewOf(r), { view, shadow, body, turret, fire, grab, effects, tag, chip, label, prev } = v;
      view.visible = tag.visible = shadow.visible = r.finishedAt === undefined; // finished tanks leave the battlefield
      let fx = (prev.x + (tank.x - prev.x) * a) / LEPTONS_PER_CELL, fy = (prev.y + (tank.y - prev.y) * a) / LEPTONS_PER_CELL, on: Spot = tank.cell;
      // A knockback is drawn as a throw from where the tank is drawn, along its path, on to where it is now (an immune tank drives on).
      const thrown = r.knock ? (race.frame + a - r.knock.at) / (KNOCK_THROW * TICK_HZ) : 1;
      if (r.knock && v.throw?.of !== r.knock) v.throw = { of: r.knock, path: [v.shown ?? { x: fx, y: fy }, ...r.knock.path.map((c) => ({ x: c.x + 0.5, y: c.y + 0.5 }))] };
      const hop = thrown < 1 ? 12 * Math.sin(Math.PI * thrown) : 0, path = thrown < 1 ? [...v.throw!.path, { x: tank.x / LEPTONS_PER_CELL, y: tank.y / LEPTONS_PER_CELL }] : [];
      if (thrown < 1) {
        ({ x: fx, y: fy } = thrownAt(path, thrown));
        on = r.knock!.path.reduce((b, c) => Math.hypot(c.x + 0.5 - fx, c.y + 0.5 - fy) < Math.hypot(b.x + 0.5 - fx, b.y + 0.5 - fy) ? c : b);
      }
      // A Magnetron's beam lifts its target where it stands through the build-up; let go, it flies back to where it landed (or drove on to since).
      const beamed = letGo === Infinity && magnetronTurn!.picks[0] === r ? Math.min(1, (now - beamOn!) / (LIFT.rise * TICK_HZ)) : 0;
      const flown = r.pull ? (now - r.pull.at) / (MAGNETRON.flight * TICK_HZ) : 1;
      if (flown < 1) {
        const { from } = r.pull!, eased = 1 - (1 - flown) ** 2;
        fx = from.x + (tank.x / LEPTONS_PER_CELL - from.x) * eased; fy = from.y + (tank.y / LEPTONS_PER_CELL - from.y) * eased;
        on = flown < 0.5 ? { x: Math.floor(from.x), y: Math.floor(from.y), deck: from.deck } : tank.cell;
      }
      const up = hop + (flown < 1 ? LIFT.px * (1 - flown) + 18 * Math.sin(Math.PI * flown) : LIFT.px * beamed);
      v.shown = { x: fx, y: fy };
      // The prerender's frame 0 looks along -x (screen up-left); movement facing 0 is -y (up-right).
      const f = (Math.round(tank.facing / 2048) + 8) % 32;
      // ponytail: snaps to the new tilt; RA2 blends over 3 frames, cross-fade two sprites if the snap shows on stream.
      const tilt = naval ? 0 : tankTilt(fx, fy, on), frame = tilt * FACING_COUNT + f;
      body.texture = hullTex(r)[frame]!;
      turret.visible = !naval;
      if (!naval) turret.texture = rhinoTex[r.colour]!.turret[frame]!;
      shadow.texture = shadowTex[frame]!;
      shadow.anchor.set(...shadowAnchor);
      const stunned = r.stunUntil > race.frame, shielded = r.shieldUntil > race.frame, boosted = r.boostUntil > race.frame;
      body.tint = turret.tint = shielded ? 0x404040 : stunned ? 0xff6030 : boosted ? 0x60ff60 : 0xffffff;
      fire.visible = stunned; // burning until the stun ends
      if (stunned) fire.texture = fireTex[Math.floor((race.frame + a) * ANIM_FPS / TICK_HZ) % fireTex.length]!;
      effects.clear();
      if (r.immunityUntil > race.frame && !stunned) effects.circle(0, -5, 25).stroke({ color: 0xffc030, width: 1, alpha: 0.8 });
      if (r.protectedUntil > race.frame) effects.circle(0, -5, 28).stroke({ color: 0xff55ff, width: 1, alpha: 0.7 });
      const lvl = tankLevel(fx, fy, on), p = toScreen(fx, fy, lvl);
      // Dust kicked up where the throw has been, under the hull, settling as it slows.
      for (let k = 2; thrown < 1 && k <= 5; k++) {
        const back = thrownAt(path, thrown - k * 0.05), q = toScreen(back.x, back.y, lvl);
        effects.circle(q.x - p.x, q.y - p.y + hop, 3 + 2 * k).fill({ color: 0xb0a080, alpha: 0.4 * (1 - thrown) * (1 - k / 6) });
      }
      const ang = facingAngle(f), [px, py, pz] = rhinos[0]!.pivot;
      const tp = projectModelPoint(...rampTilt(tilt, px * Math.cos(ang) - py * Math.sin(ang), px * Math.sin(ang) + py * Math.cos(ang), pz));
      turret.position.set(tp.sx, tp.sy);
      // A terror drone inside rattles its tank, as a droned vehicle shakes in RA2. A giant squid's grab rocks its ship
      // instead, about 6 px across and 4 px up and down every 2.5 s, its tentacles drawn over the hull
      // (docs/research/naval-effects-in-game.md on research/naval-effects-in-game).
      const droned = r.dronedUntil > race.frame, rattle = droned && !naval ? 1.5 : 0, held = (race.frame + a - (r.dronedUntil - SQUID_HOLD * TICK_HZ)) / TICK_HZ;
      const rock = droned && naval ? Math.sin(2 * Math.PI * held / 2.5) : 0;
      grab.visible = droned && naval;
      if (grab.visible) grab.texture = squidGrabTex[squidGrabFrame(f, held)]!;
      view.position.set(p.x + 3 * rock + (Math.random() - 0.5) * 2 * rattle, p.y - up + 2 * rock + (Math.random() - 0.5) * 2 * rattle);
      shadow.position.set(p.x + shadowAt.x, p.y + shadowAt.y); // stays on the ground under a thrown tank
      view.zIndex = (fx + fy + 1) * 15 + (on.deck ? 60 : 0);
      v.hide({ x: world.position.x, y: world.position.y, scale: world.scale.x }, p.x, p.y - up, on, lvl);
      view.alpha = tank.ghost ? 0.5 : 1;
      shadow.alpha = view.alpha / 2;
      chip.visible = world.scale.x < CHIPS_BELOW;
      const text = chip.visible ? String(ordered.findIndex((s) => s.name === r.name) + 1) : r.name;
      if (label.text !== text) label.text = text;
      label.style.fontSize = chip.visible ? 18 : 20;
      label.style.fill = chip.visible ? 0xffffff : readable(colourOf(r)); // the number on its colour's chip, the name in its colour
      label.y = chip.visible ? -4 : 0;
      tag.position.set(p.x, p.y - up - 22);
      tag.scale.set(1 / world.scale.x);
    }
    for (const effect of bridgeEffects) {
      effect.label.visible = !edit;
      effect.label.scale.set(1 / world.scale.x);
      effect.label.position.set(effect.x + 16 / world.scale.x, effect.y);
      const destroyed = !!grid.bridges[effect.id]!.destroyed;
      if (destroyed !== effect.destroyed) {
        effect.destroyed = destroyed;
        effect.changedAt = race.frame;
        effect.flash.tint = destroyed ? 0xff8c32 : 0x50e8ff;
        for (const sprite of bridgeSprites.get(effect.id) ?? []) sprite.visible = !destroyed;
      }
      const age = race.frame - effect.changedAt;
      effect.flash.visible = age >= 0 && age < TICK_HZ;
      if (effect.flash.visible) effect.flash.alpha = 0.7 * (1 - age / TICK_HZ);
    }
    targetRing.clear();
    // Radiation glows green on the ground, brightest at its centre, spreading out from its Desolator over its first
    // second and fading out over its last 2 s.
    const radiation = race.radiation.map((patch) => ({ ...patch, spread: Math.min(1, (now - patch.from) / TICK_HZ), left: Math.min(1, (patch.until - now) / (2 * TICK_HZ)) }));
    for (const { x, y, spread, left } of radiation) {
      const p = ground(x, y), r = DESOLATOR.radius * Math.max(spread, 0.1);
      for (let k = 5; k > 0; k--) targetRing.ellipse(p.x, p.y, r * k / 5 * 30 * Math.SQRT2, r * k / 5 * 15 * Math.SQRT2).fill({ color: 0x7cff3a, alpha: 0.12 * Math.min(spread * 2, left) });
    }
    // A pulsing red ring under a big event's target through its build-up; Chronosphere joins its two tanks by a line; the Kirov's rings the blast on its spot, the Desolator's the radiation on its cell.
    const spot = playing?.ship ?? playing?.patch;
    if (spot) {
      const pulse = 0.5 + 0.5 * Math.sin((race.frame + a) * 3 * Math.PI / TICK_HZ), p = ground(spot.x, spot.y), cells = playing!.ship ? KIROV.blast : DESOLATOR.radius;
      targetRing.ellipse(p.x, p.y, cells * 30 * Math.SQRT2 + 6 * pulse, cells * 15 * Math.SQRT2 + 3 * pulse).stroke({ color: 0xff2020, width: 4, alpha: 0.5 + 0.5 * pulse });
    } else if (playing) {
      const pulse = 0.5 + 0.5 * Math.sin((race.frame + a) * 3 * Math.PI / TICK_HZ);
      // On the ground under each tank, under one the Magnetron lifts too.
      const spots = playing.picks.map((r) => ({ x: viewOf(r).shadow.x - shadowAt.x, y: viewOf(r).shadow.y - shadowAt.y }));
      if (spots.length === 2) targetRing.moveTo(spots[0]!.x, spots[0]!.y).lineTo(spots[1]!.x, spots[1]!.y).stroke({ color: 0xff3030, width: 3, alpha: 0.35 + 0.3 * pulse });
      for (const { x, y } of spots) targetRing.ellipse(x, y, 32 + 6 * pulse, 16 + 3 * pulse).stroke({ color: 0xff2020, width: 4, alpha: 0.5 + 0.5 * pulse });
    }
    missiles.clear();
    beams.clear();
    fxUsed = 0;
    // Rockets are a few pixels at true size once the camera zooms out, so they keep their full-zoom size on screen.
    const rocketScale = Math.max(1, 1 / world.scale.x);
    // A missile skims in at V3 height, through its target and on until it is gone.
    for (const m of race.missiles) {
      const x = m.x + m.dx * a, y = m.y + m.dy * a;
      const lx = Math.min(Math.max(Math.floor(x), 0), grid.width - 1), ly = Math.min(Math.max(Math.floor(y), 0), grid.height - 1);
      const p = toScreen(x, y, level(lx, ly));
      put(missileTex[frameOf(m.dx, m.dy)]!, p.x, p.y - 12).scale.set(rocketScale);
    }
    // The nuke falls on its target under the siren, then its mushroom cloud rises where it landed.
    if (playing?.event === 'nuke') {
      const fall = 1 - (playing.lands! - race.frame - a) / (NUKE_FALL * TICK_HZ), p = viewOf(playing.picks[0]!).view.position;
      if (fall >= 0) put(nukeTex[0]!, p.x, p.y - 300 * (1 - fall));
    }
    if (!race.landed) blast = undefined;
    if (race.landed?.event === 'nuke' && blast?.turn !== race.landed) {
      const { x, y } = viewOf(race.landed.picks[0]!).view.position;
      blast = { turn: race.landed, x, y };
    }
    const cloud = blast ? Math.floor((race.frame + a - blast.turn.lands!) * ANIM_FPS / TICK_HZ) : Infinity;
    if (cloud < mushroomTex.length) put(mushroomTex[cloud]!, blast!.x, blast!.y);
    // The Kirov hovers high over its spot, shadow below; each bomb falls onto the spot and bursts there; after its last it fades off up.
    const kirovTurn = latestEvent(race)?.event === 'kirov' ? latestEvent(race) : undefined;
    if (kirovTurn) {
      const { x, y } = kirovTurn.ship!, p = ground(x, y), tank = kirovTurn.picks[0]?.tank;
      if (kirovTurn === playing && tank && Math.hypot(tank.x / LEPTONS_PER_CELL - x, tank.y / LEPTONS_PER_CELL - y) > 1) kirovFrame = frameOf(tank.x / LEPTONS_PER_CELL - x, tank.y / LEPTONS_PER_CELL - y);
      const impacts = kirovImpacts(kirovTurn);
      kirovDrops(kirovTurn).forEach((drop, i) => {
        const falling = (now - drop) / (impacts[i]! - drop), shown = Math.floor((now - impacts[i]!) * ANIM_FPS / TICK_HZ);
        if (falling >= 0 && falling < 1) put(bombTex[kirovFrame]!, p.x, p.y - KIROV_UP * (1 - falling));
        const burst = naval ? kirovSplashTex : kirovBlastTex; // a bomb on the water splashes
        if (shown >= 0 && shown < burst.length) put(burst[shown]!, p.x, p.y);
      });
      const gone = kirovTurn === playing ? 0 : (now - kirovTurn.lands!) / (1.5 * TICK_HZ);
      if (gone < 1) {
        missiles.ellipse(p.x, p.y, 44, 22).fill({ color: 0x000000, alpha: 0.3 * (1 - gone) });
        put(kirovTex[kirovFrame]!, p.x, p.y - KIROV_UP - 60 * gone).alpha = 1 - gone;
      }
    }
    // The Desolator appears on its patch as its voice plays, facing the leading tank, deploys as the build-up ends,
    // then erupts there while its radiation lasts, fading out with it.
    // On the water it stands only until it sinks.
    const desolators = radiation.filter(({ x, y }) => !naval || race.sinks.some((s) => s.kind === 'desolator' && s.x === x && s.y === y && now < s.at)).map(({ x, y, from, left }) => ({ x, y, lands: from, alpha: left, facing: 0 }));
    const tank = playing?.picks[0]?.tank;
    if (playing?.event === 'desolator' && playing.patch && tank) {
      const called = playing.lands! - BIG_EVENTS.desolator.buildUp * TICK_HZ, p = ground(playing.patch.x, playing.patch.y), t = ground(tank.x / LEPTONS_PER_CELL, tank.y / LEPTONS_PER_CELL);
      // deso.shp's facings run anticlockwise on screen from straight up.
      const facing = (8 - Math.round(Math.atan2(t.x - p.x, p.y - t.y) / (Math.PI / 4)) % 8) % 8;
      desolators.push({ ...playing.patch, lands: playing.lands!, alpha: Math.min(1, (now - called) / (0.3 * TICK_HZ)), facing });
    }
    for (const d of desolators) {
      const p = ground(d.x, d.y);
      missiles.ellipse(p.x, p.y, 10, 5).fill({ color: 0x000000, alpha: 0.3 * d.alpha });
      put(desolatorTex[desolatorFrame((now - d.lands) / TICK_HZ, d.facing)]!, p.x, p.y).alpha = d.alpha;
    }
    race.bridgeActions.forEach((action, i) => {
      const age = Math.max(0, (now - action.at) / TICK_HZ), progress = action.repair ? Math.min(1, age / BRIDGE_ACTOR.repair) : 0;
      const x = action.spawn.x + (action.target.x - action.spawn.x) * progress + 0.5;
      const y = action.spawn.y + (action.target.y - action.spawn.y) * progress + 0.5;
      const startLevel = level(Math.floor(action.spawn.x), Math.floor(action.spawn.y));
      const endLevel = grid.level[action.target.y * grid.width + action.target.x]! + (action.target.deck ? 4 : 0);
      const p = toScreen(x, y, startLevel + (endLevel - startLevel) * progress);
      const from = ground(action.spawn.x, action.spawn.y), to = ground(action.target.x, action.target.y);
      const facing = (8 - Math.round(Math.atan2(to.x - from.x, from.y - to.y) / (Math.PI / 4)) % 8) % 8;
      const art = action.repair ? engineer : ivan, textures = action.repair ? engineerTex : ivanTex;
      const walking = action.repair, planting = !walking && age < BRIDGE_ACTOR.plant;
      const state = art.sequence.states[walking ? 'walk' : planting ? 'fireup' : 'ready']!;
      const step = walking ? Math.floor(age * ANIM_FPS) : planting ? Math.floor(age * state.count / BRIDGE_ACTOR.plant) : 0;
      const actor = bridgeActors[i] ??= things.addChild(Object.assign(new Sprite(), { anchor: 0.5 }));
      actor.texture = textures[sequenceFrame(state, facing, step)]!;
      actor.position.set(p.x, p.y);
      actor.visible = true;
      actor.zIndex = (x + y) * 15 + (action.target.deck ? 60 * progress : 0);
    });
    for (let i = race.bridgeActions.length; i < bridgeActors.length; i++) bridgeActors[i]!.visible = false;
    drawFactories(editorFactories?.cells ?? race.course.factories, editorFactories?.naval ?? naval);
    // Terror drones scuttle to their tanks, walking their SHP's 6 frames a facing; `dron.shp`'s facings run anticlockwise on screen from straight up.
    // Giant squids swim, 20 frames a facing, `sqd.shp`'s running clockwise from straight up.
    // They sort among the bridges as tanks do, so one on a deck draws on it and one on the road below draws under it (#250).
    race.drones.forEach((d, i) => {
      const { x: sx, y: sy } = STEPS[d.facing]!, clockwise = (Math.round(Math.atan2(sx - sy, -(sx + sy) / 2) / (Math.PI / 4)) + 8) % 8;
      const on = droneSpot(d), p = toScreen(d.x, d.y, tankLevel(d.x, d.y, on)), step = Math.floor(now * ANIM_FPS / TICK_HZ);
      const sprite = droneSprites[i] ??= things.addChild(Object.assign(new Sprite(), { anchor: 0.5 }));
      const texture = naval ? squidTex[clockwise * 20 + step % 20]! : droneTex[(8 - clockwise) % 8 * 6 + step % 6]!;
      Object.assign(sprite, { texture, visible: true, zIndex: (d.x + d.y + 1) * 15 + (on.deck ? 60 : 0) });
      sprite.position.set(p.x, p.y);
    });
    for (let i = race.drones.length; i < droneSprites.length; i++) droneSprites[i]!.visible = false;
    // The Magnetron rolls in behind its target as its turn comes and beams it up; it holds the beam while the tank flies back, then fades out.
    if (magnetronTurn?.stand) {
      const flight = MAGNETRON.flight * TICK_HZ;
      const alpha = Math.min(1, (now - beamOn!) / (0.3 * TICK_HZ), 1 - (now - letGo! - flight) / (1.5 * TICK_HZ));
      const target = magnetronTurn.picks[0], held = target && views.get(target)?.view.position;
      if (alpha > 0) {
        const { x, y } = magnetronTurn.stand, p = ground(x, y), t = target?.tank;
        const f = t ? frameOf(t.x / LEPTONS_PER_CELL - x, t.y / LEPTONS_PER_CELL - y) : 0;
        missiles.ellipse(p.x, p.y + 4, 26, 13).fill({ color: 0x000000, alpha: 0.3 * alpha });
        put(magnetronBody[f]!, p.x, p.y).alpha = alpha;
        const ang = facingAngle(f), [px, py, pz] = magnetron.pivot;
        const tp = projectModelPoint(px * Math.cos(ang) - py * Math.sin(ang), px * Math.sin(ang) + py * Math.cos(ang), pz);
        put(magnetronTurret[f]!, p.x + tp.sx, p.y + tp.sy).alpha = alpha;
        if (held && now < letGo! + flight) magneticBeam(p.x + tp.sx, p.y + tp.sy - 10, held.x, held.y - 10, now, alpha);
      }
    }
    const V3_STEP = 12 / (1.5 * TICK_HZ);
    for (const r of race.v3s) {
      const x = r.x + r.dx * V3_STEP * a, y = r.y + r.dy * V3_STEP * a;
      const lx = Math.min(Math.max(Math.floor(x), 0), grid.width - 1), ly = Math.min(Math.max(Math.floor(y), 0), grid.height - 1);
      const p = toScreen(x, y, level(lx, ly));
      put(v3Tex[frameOf(r.dx, r.dy)]!, p.x, p.y - 12).scale.set(rocketScale);
    }
    // A Chronosphere warps each tank out of the cell the tank left and in at the cell it landed on.
    for (const r of race.racers) {
      if (!r.warp) continue;
      const shown = Math.floor((race.frame + a - r.warp.at) * ANIM_FPS / TICK_HZ);
      for (const [cell, tex] of [[r.warp.from, warpOutTex], [r.warp.to, warpInTex]] as const) {
        if (shown >= tex.length) continue;
        const p = toScreen(cell.x + 0.5, cell.y + 0.5, level(cell.x, cell.y));
        const sprite = put(tex[shown]!, p.x, p.y);
        sprite.alpha = 0.75; // translucent in RA2's art.ini
        sprite.scale.set(0.5); // drawn for the superweapon's 3×3 cells; one tank gets half
      }
    }
    for (const strike of charging) if (!race.teslas.includes(strike)) zaps.push({ x: strike.x, y: strike.y, at: race.frame });
    charging = new Set(race.teslas);
    /** The Tesla tank beside a target at (x, y) cells: its body and turret as `put` draws them, its emitter and its level. */
    const teslaParts = (x: number, y: number) => {
      const z = level(Math.floor(x), Math.floor(y)), p = toScreen(x, y, z);
      // Beside the target: it takes no cell, so it is drawn half a cell off.
      const sx = p.x - 22, sy = p.y + 6, ang = facingAngle(8), [px, py, pz] = tesla.pivot;
      const tp = projectModelPoint(px * Math.cos(ang) - py * Math.sin(ang), px * Math.sin(ang) + py * Math.cos(ang), pz);
      return { parts: [{ tex: teslaBody[8]!, x: sx, y: sy }, { tex: teslaTurret[8]!, x: sx + tp.sx, y: sy + tp.sy }], emitter: { x: sx + tp.sx, y: sy + tp.sy - 8, z } };
    };
    const teslaAt = (x: number, y: number, alpha: number, tint: number) => {
      const { parts, emitter } = teslaParts(x, y);
      for (const part of parts) Object.assign(put(part.tex, part.x, part.y), { alpha, tint });
      return emitter;
    };
    for (const strike of race.teslas) {
      // Beside its target, where the target is drawn (thrown by a knockback, too).
      const shown = strike.target.finishedAt === undefined ? views.get(strike.target)?.shown : undefined;
      const { x, y } = shown ?? strike;
      const left = (strike.arrives - race.frame - a) / (2 * TICK_HZ), charge = 1 - left;
      const shiftIn = Math.min(charge / 0.15, 1);
      const pulse = 0.5 + 0.5 * Math.sin(race.frame * 1.3);
      const top = teslaAt(x, y, shiftIn, shiftIn < 1 ? 0x80c0ff : 0xffffff);
      if (shiftIn < 1) ring(x, y, top.z, 1 - shiftIn).fill({ color: 0x80c0ff, alpha: 0.6 * (1 - shiftIn) });
      ring(x, y, top.z, 3).stroke({ color: 0x60b0ff, width: 1 + 2 * charge, alpha: 0.25 + 0.5 * charge * pulse });
      arcs(top.x, top.y, 10 + 40 * charge, 1 + Math.floor(charge * 4), 0xc8e8ff);
    }
    for (let i = zaps.length - 1; i >= 0; i--) {
      const zap = zaps[i]!, age = (race.frame + a - zap.at) / (SINK.tesla * TICK_HZ); // its discharge, which a sinking one goes down after
      if (age >= 1) { zaps.splice(i, 1); continue; }
      const top = teslaAt(zap.x, zap.y, naval ? 1 : 1 - age, naval ? 0xffffff : 0x80c0ff); // on the water it stays to sink, not shift out
      ring(zap.x, zap.y, top.z, 3).fill({ color: 0x9fd8ff, alpha: 0.45 * (1 - age) }).stroke({ color: 0xffffff, width: 3, alpha: 1 - age });
      arcs(top.x, top.y, 3 * 30 * Math.SQRT2, 8, 0xffffff);
    }
    // A Tesla tank or Desolator on the water goes down in place, leaving foam that fades out.
    for (const s of race.sinks) {
      const down = (now - s.at) / (SINK.takes * TICK_HZ), foam = (now - s.at) / (SINK.foam * TICK_HZ);
      if (down < 0) continue;
      const parts = s.kind === 'tesla' ? teslaParts(s.x, s.y).parts : [{ tex: desolatorTex[desolatorFrame(SINK.desolator, 0)]!, ...ground(s.x, s.y) }];
      missiles.ellipse(parts[0]!.x, parts[0]!.y + 4, 22 + 10 * foam, 11 + 5 * foam).fill({ color: 0xdcf2ff, alpha: 0.6 * (1 - foam) });
      if (down < 1) sinking(parts, down);
    }
    for (let i = fxUsed; i < fx.children.length; i++) fx.children[i]!.visible = false;
    drawOverlay?.(race, shot, chatLink?.online() === false, gameLink?.offline());
    hud.textContent = hudText(race);
    // For headless checks.
    Object.assign(document.body.dataset, {
      phase: race.phase, frame: String(race.frame),
      effects: `v3:${race.v3s.length} tesla:${race.teslas.length} zap:${zaps.length} sprites:${fxUsed}`,
      tanks: race.racers.filter((r) => r.tank && r.finishedAt === undefined).map((r) => {
        const c = tankCell(r.tank!);
        const t = r.tank!, tilt = tankTilt(t.x / LEPTONS_PER_CELL, t.y / LEPTONS_PER_CELL, c);
        return `${r.name}@${c.x},${c.y}${c.deck ? 'd' : ''}${t.ghost ? 'g' : ''}:wp${r.next}:t${tilt}:f${Math.round(t.facing / 2048) % 32}`;
      }).join(' '),
    });
  });

  const loadMs = Math.round(performance.now() - started);
  document.body.dataset.load = `${loadMs},${cached ? 'cached' : 'imported'}`;
  if (edit) (await import('./race/editor.js')).mountEditor(app, world, grid, mapBytes, file!, toScreen, params.has('map') ? '' : Object.entries(COURSES).find(([, c]) => c === file)![0].replace(/^.*\/|\.json$/g, ''), race, (cells, naval) => { editorFactories = { cells, naval }; }, drawObstacles, sounds, speed, {
    key: (key) => {
      if (key === 'camera' && editorFrame) return leaveDirector();
      if (!editorFrame) { editorFrame = { scale: world.scale.x, x: world.position.x, y: world.position.y }; cameraMode = 'director'; }
      if (key !== 'camera' && race.phase === 'racing') shot = placeShot(race, key) ?? shot;
    },
    on: () => !!editorFrame,
  });
  else {
    let drag: { x: number; y: number; press: { x: number; y: number }; grab: boolean } | undefined;
    lendToSetup(mountOperator(race, courses, imported, report, Object.entries(courses).find(([, candidate]) => candidate === file)?.[0] ?? '', (mode) => { cameraMode = mode; manualFrame = undefined; drag = undefined; }, sounds,
      (place) => { if (cameraMode === 'director' && race.phase === 'racing') shot = placeShot(race, place) ?? shot; }, speed, offered));
    // Overview's manual frame: drag scrolls the RA2 way (or grabs the map, set in race setup, #309), the wheel zooms toward the cursor.
    const manual = () => (manualFrame ??= { scale: world.scale.x, x: world.position.x, y: world.position.y });
    app.canvas.addEventListener('pointerdown', (e) => {
      if (cameraMode === 'overview') drag = { x: e.clientX, y: e.clientY, press: { x: e.clientX, y: e.clientY }, grab: readChoices().drag === 'grab' };
    });
    app.canvas.addEventListener('contextmenu', (e) => e.preventDefault()); // right-drag, as in RA2
    // A lost release (alt-tab with the button held) must not leave the view scrolling on its own.
    for (const type of ['pointerup', 'pointercancel', 'blur']) addEventListener(type, () => { drag = undefined; });
    addEventListener('pointermove', (e) => {
      if (drag && !e.buttons) drag = undefined;
      if (!drag || cameraMode !== 'overview') return;
      if (drag.grab) { const f = manual(); f.x += e.clientX - drag.x; f.y += e.clientY - drag.y; }
      drag.x = e.clientX; drag.y = e.clientY;
    });
    app.ticker.add(() => {
      if (!drag || drag.grab || cameraMode !== 'overview') return;
      const step = scrollStep(drag.press, drag, app.ticker.deltaMS / 1000);
      if (!step.x && !step.y) return; // a click alone keeps the automatic framing
      const f = manual(); f.x += step.x; f.y += step.y;
    });
    app.canvas.addEventListener('wheel', (e) => {
      if (cameraMode !== 'overview') return;
      e.preventDefault();
      const f = manual(), k = Math.min(Math.max(f.scale * Math.exp(-e.deltaY / 500), overviewScale() / 2), 4) / f.scale;
      f.x = e.clientX - (e.clientX - f.x) * k; f.y = e.clientY - (e.clientY - f.y) * k; f.scale *= k;
    }, { passive: false });
    if (chatSource() === 'streamerbot') chatLink = connectStreamerBot(race);
    // One session for both: Twitch spends each refresh token once.
    const account = chatSource() === 'twitch' || extensionOn() ? twitchSession() : undefined;
    if (chatSource() === 'twitch') chatLink = connectTwitch(race, { account });
    if (extensionOn() && account) {
      gameLink = connectGameLink(race, colours, account);
      watchGameLink(gameLink.status);
    }
    if (chatLink) {
      watchChat(chatLink);
      offerRewards(chatLink, () => ['idle', 'results', 'cancelled'].includes(race.phase));
    }
    if (import.meta.env.DEV) (await import('./race/devPanel.js')).mountDevPanel(race, params, !chatLink);
    if (!setupDone()) showSetup();
    else if (opensOnExtension({ source: chatSource(), setupDone: true, extensionSeen: extensionSeen() })) showSetup([], 'extension');
  }
  // Fades once the battlefield's first frame is drawn (UTILITY runs after the render, at LOW).
  app.ticker.addOnce(() => {
    splash.classList.add('gone');
    splash.addEventListener('transitionend', () => splash.remove(), { once: true });
  }, undefined, UPDATE_PRIORITY.UTILITY);
  document.body.dataset.ready = String(terrain.missing === 0);
}

main().catch((err: unknown) => {
  progress(String(err), true);
  document.body.dataset.ready = 'error';
  if (/^Missing install file/.test(String((err as Error)?.message))) showSetup([(err as Error).message]);
});
