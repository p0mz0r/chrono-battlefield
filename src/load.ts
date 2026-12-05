import { BOMB_FOOTPRINT_PX, KIROV_FOOTPRINT_PX, prerenderAircraft, prerenderAnim, prerenderBridgeActor, prerenderMagnetron, prerenderRhinos, prerenderRocket, prerenderShips, prerenderTank, prerenderWake, type RhinoArt } from './assets/rhino.js';
import type { Battlefield } from './battlefield/import.js';
import { buildingImage, type ObjectImage } from './battlefield/objects.js';
import type { ObstacleImage } from './battlefield/obstacles.js';
import { Stock } from './battlefield/stock.js';
import { importBattlefield } from './battlefield/import.js';
import { CHUNK, type Terrain, type TerrainChunk } from './battlefield/terrain.js';
import { cachedImport, importStore } from './install/cache.js';
import { crc32, type MapFile } from './ra2/index.js';
import { loadMap, mountTheater, type ReadFile } from './ra2/mount.js';
import type { ConvertedSprite } from './ra2/render/sprite.js';

type Encoded<T> = Omit<T, 'rgba'> & { image: Blob };
export type Sprite = Pick<ConvertedSprite, 'atlasWidth' | 'atlasHeight' | 'spriteWidth' | 'spriteHeight' | 'frames' | 'origin'> & { image: Blob };

/** A course's import output as cached: every image a lossless WebP, decoded only into GPU textures. */
export interface CourseArt {
  battlefield: Omit<Battlefield, 'terrain' | 'images' | 'obstacleImages'> & {
    terrain: Omit<Terrain, 'chunks'> & { chunks: (Omit<Encoded<TerrainChunk>, 'depth'> & { depth: Blob })[] };
    images: Encoded<ObjectImage>[];
    obstacleImages: Record<string, Encoded<ObstacleImage>[]>;
  };
  /** A Rhino per house colour, indexed by `Racer.colour`, with the colour as 0xRRGGBB. */
  rhinos: (Tank & { rgb: number })[];
  /** Every Rhino's ground shadow, the same in every colour, laid out like its hull. */
  rhinoShadow: Sprite;
  /** A naval course's Allied Destroyer per house colour, in the Rhinos' order: hull only, 32 facings. */
  ships: (Sprite & { rgb: number })[];
  /** Every Destroyer's shadow, laid out like its hull. */
  shipShadow: Sprite;
  /** The ships' wake ripple, `WAKE1` (`prerenderWake`). */
  wake: Sprite;
  /** The Tesla strike's tank, prerendered like the Rhino, and the Magnetron (`tele`), bigger and in Yuri's purple. */
  tesla: Tank;
  magnetron: Tank;
  /** The V3 rocket and the homing missile (Dreadnought missile), 32 facings each. */
  v3: Sprite;
  missile: Sprite;
  /** Stock animations: the Chronosphere warp at the cell left (`ChronoBlast`) and the cell landed on (`ChronoBlastDest`), and a stunned tank's fire. */
  warpOut: Sprite;
  warpIn: Sprite;
  fire: Sprite;
  /** The nuke falling (`nkmsldn`) and its mushroom cloud (`nukeanim`). */
  nuke: Sprite;
  mushroom: Sprite;
  /**
   * The Kirov airship (`zep`) and its bomb (`zbomb`), 32 facings each, the bomb's blast (`explolrg`, from `BlimpHE`), and
   * its splash on water: rulesmd `SplashList[min(Damage / 35, 2)]`, `[CombatDamage] SplashList=H2O_EXP3,H2O_EXP2,H2O_EXP1`
   * and `[BlimpBomb] Damage=250`, so `h2o_exp1`.
   */
  kirov: Sprite;
  bomb: Sprite;
  kirovBlast: Sprite;
  kirovSplash: Sprite;
  /** The Desolator (`deso`), every frame of its SHP, in the theater's unit palette. */
  desolator: Sprite;
  ivan: Sprite & { sequence: import('./ra2/render/sequence.js').SequenceTable };
  engineer: Sprite & { sequence: import('./ra2/render/sequence.js').SequenceTable };
  /** The Soviet war factory (`NAWEAP`) at rest, as the battlefield draws a building, and its terror drone (`dron`), every SHP frame. */
  warFactory: Encoded<ObjectImage>;
  drone: Sprite;
  /**
   * A naval course's: the Soviet naval shipyard (`NAYARD`) at rest, its giant squid (`sqd`: 8 facings × 20 swim frames
   * first) and the squid's grab (`sqdg`, 240 frames), both in the unit palette.
   */
  shipyard: Encoded<ObjectImage>;
  squid: Sprite;
  squidGrab: Sprite;
}

type Tank = { body: Sprite; turret: Sprite; pivot: readonly [number, number, number] };

async function webp(rgba: Uint8Array | Uint8ClampedArray, width: number, height: number): Promise<Blob> {
  const canvas = new OffscreenCanvas(width, height);
  canvas.getContext('2d')!.putImageData(new ImageData(new Uint8ClampedArray(rgba.buffer as ArrayBuffer, rgba.byteOffset, rgba.byteLength), width, height), 0, 0);
  // Chromium encodes WebP losslessly at quality 1. Pixels are fully opaque or fully clear, so premultiplying loses nothing visible.
  return canvas.convertToBlob({ type: 'image/webp', quality: 1 });
}

/** Awaits every promise of `pending`, keeping its keys. */
async function settled<T extends Record<string, Promise<unknown>>>(pending: T): Promise<{ [K in keyof T]: Awaited<T[K]> }> {
  return Object.fromEntries(await Promise.all(Object.entries(pending).map(async ([key, value]) => [key, await value]))) as { [K in keyof T]: Awaited<T[K]> };
}

const tank = async (t: RhinoArt): Promise<Tank> => ({ ...await settled({ body: sprite(t.body), turret: sprite(t.turret.sprite) }), pivot: t.turret.pivot });

const sprite = async (s: ConvertedSprite): Promise<Sprite> =>
  ({ atlasWidth: s.atlasWidth, atlasHeight: s.atlasHeight, spriteWidth: s.spriteWidth, spriteHeight: s.spriteHeight, frames: s.frames, origin: s.origin, image: await webp(s.colorRgba, s.atlasWidth, s.atlasHeight) });

/**
 * Imports the course's battlefield and prerenders the Rhino, or takes both from the cache when this install
 * and map file were imported before. A miss reads only the MIX entries the import needs; a hit reads none.
 * A change to the prerendered art needs `IMPORT_VERSION` bumped in `src/install/cache.ts`.
 */
export async function loadCourse(read: ReadFile, mapPath: string): Promise<{ map: MapFile; mapBytes: Uint8Array; art: CourseArt; cached: boolean }> {
  const mapBytes = await read(mapPath);
  // The map file is read once; the import's own reads of it get these bytes.
  const readMapOnce: ReadFile = async (p, ...range) => (p === mapPath && !range.length ? mapBytes : read(p, ...range));
  const map = await loadMap(readMapOnce, mapPath);
  let cached = true;
  // ponytail: an edited map leaves its old entry behind until the install or import version changes.
  const art = await cachedImport<CourseArt>(importStore, read, `${mapPath}#${crc32(mapBytes).toString(16)}`, async () => {
    cached = false;
    const vfs = await mountTheater(read, map.theater);
    const { terrain, images, obstacleImages, ...rest } = await importBattlefield(readMapOnce, mapPath, vfs);
    // The browser encodes WebP off the main thread, so each encode starts at once and runs while the next art prerenders.
    // Terrain chunks (16 MB of pixels each) go three at a time, so only a few chunks' encoder buffers are alive at once.
    let next = 0;
    const chunks: CourseArt['battlefield']['terrain']['chunks'] = [];
    const chunksDone = Promise.all(Array.from({ length: 3 }, async () => {
      while (next < terrain.chunks.length) {
        const at = next++, { rgba, depth, ...c } = terrain.chunks[at]!;
        chunks[at] = { ...c, ...await settled({ image: webp(rgba, CHUNK, CHUNK), depth: webp(depth, CHUNK, CHUNK) }) };
      }
    }));
    const encoded = Promise.all(images.map(async ({ rgba, ...i }) => ({ ...i, image: await webp(rgba, i.width, i.height) })));
    const rhinos = prerenderRhinos(vfs, map.theater);
    // ponytail: every course prerenders the ships, as the cache is keyed by map, not course type; key by type if land imports slow.
    const ships = prerenderShips(vfs, map.theater);
    const art = await settled({
      rhinos: Promise.all(rhinos.map(async (r) => ({ ...await tank(r), rgb: r.rgb }))),
      rhinoShadow: sprite(rhinos[0]!.shadow),
      ships: Promise.all(ships.bodies.map(async (s) => ({ ...await sprite(s), rgb: s.rgb }))),
      shipShadow: sprite(ships.shadow),
      wake: sprite(prerenderWake(vfs)),
      tesla: tank(prerenderTank(vfs, map.theater, 'ttnk')),
      magnetron: tank(prerenderMagnetron(vfs, map.theater)),
      v3: sprite(prerenderRocket(vfs, map.theater, 'v3rocket')),
      missile: sprite(prerenderRocket(vfs, map.theater, 'dmisl')),
      warpOut: sprite(prerenderAnim(vfs, 'chronofd')),
      warpIn: sprite(prerenderAnim(vfs, 'chronotg')),
      fire: sprite(prerenderAnim(vfs, 'fire01')),
      nuke: sprite(prerenderAnim(vfs, 'nkmsldn', map.theater)),
      mushroom: sprite(prerenderAnim(vfs, 'nukeanim')),
      kirov: sprite(prerenderAircraft(vfs, map.theater, 'zep', KIROV_FOOTPRINT_PX)),
      bomb: sprite(prerenderAircraft(vfs, map.theater, 'zbomb', BOMB_FOOTPRINT_PX)),
      kirovBlast: sprite(prerenderAnim(vfs, 'explolrg')),
      kirovSplash: sprite(prerenderAnim(vfs, 'h2o_exp1')),
      desolator: sprite(prerenderAnim(vfs, 'deso', map.theater)),
      ivan: (async () => { const art = prerenderBridgeActor(vfs, map.theater, 'ivan'); return { ...await sprite(art), sequence: art.sequence }; })(),
      engineer: (async () => { const art = prerenderBridgeActor(vfs, map.theater, 'engineer'); return { ...await sprite(art), sequence: art.sequence }; })(),
      warFactory: (async () => { const { rgba, ...image } = buildingImage(new Stock(map, vfs), 'NAWEAP'); return { ...image, image: await webp(rgba, image.width, image.height) }; })(),
      drone: sprite(prerenderAnim(vfs, 'dron', map.theater)),
      shipyard: (async () => { const { rgba, ...image } = buildingImage(new Stock(map, vfs), 'NAYARD'); return { ...image, image: await webp(rgba, image.width, image.height) }; })(),
      squid: sprite(prerenderAnim(vfs, 'sqd', map.theater)),
      squidGrab: sprite(prerenderAnim(vfs, 'sqdg', map.theater)),
      images: encoded,
      obstacleImages: (async () => Object.fromEntries(await Promise.all(Object.entries(obstacleImages).map(async ([kind, facings]) =>
        [kind, await Promise.all(facings.map(async ({ rgba, ...i }) => ({ ...i, image: await webp(rgba, i.width, i.height) })))] as const))))(),
    });
    await chunksDone;
    const { images: objectImages, obstacleImages: encodedObstacles, ...sprites } = art;
    return { battlefield: { ...rest, terrain: { ...terrain, chunks }, images: objectImages, obstacleImages: encodedObstacles }, ...sprites };
  });
  return { map, mapBytes, art, cached };
}
