import { remapped } from '../battlefield/objects.js';
import { HvaFile, IniFile, Palette, REMAP_INDEX_START, ShpFile, VxlFile, type Vfs } from '../ra2/index.js';
import { deriveModelScale, renderTurretToSprites, renderVoxelShadowToSprite, renderVoxelToSprite, renderVoxelToSprites, TILTS, type TurretRender } from '../ra2/render/voxelRender.js';
import { convertShpToAtlas, type ConvertedSprite } from '../ra2/render/sprite.js';
import { parseSequenceSection, type SequenceTable } from '../ra2/render/sequence.js';
import { theaterArtExt } from '../ra2/theater.js';

/** On-screen Rhino hull width in px: the one size knob (ADR 0002). */
export const RHINO_FOOTPRINT_PX = 54;
/** On-screen V3 rocket / Dreadnought missile length in px (eyeballed). */
export const ROCKET_FOOTPRINT_PX = 30;
/** On-screen Kirov airship and Kirov bomb length in px (eyeballed). */
export const KIROV_FOOTPRINT_PX = 140, BOMB_FOOTPRINT_PX = 16;
/** Leptons per voxel bounds unit: a cell's edge is 256 leptons and 30√2 px, and RA2 draws a voxel unit about a pixel. */
export const LEPTONS_PER_VOXEL = 256 / (30 * Math.SQRT2);
/** On-screen Magnetron hull width in px: bigger than a Rhino, so the big event reads on stream. */
export const MAGNETRON_FOOTPRINT_PX = 80;
/** On-screen Destroyer (`dest`) length in px: reduced scale, 2 Rhinos (the owner's pick from Tsunami renders) where true scale is about 2.25. */
export const SHIP_FOOTPRINT_PX = 2 * RHINO_FOOTPRINT_PX;

export interface RhinoArt {
  /** 32 hull facings, frame i = facing i × 360°/32 clockwise from north (-y); a Rhino's repeat per tilt (`tiltOf`). */
  body: ConvertedSprite;
  /** 32 turret (+ barrel) facings, laid out like the hull's, and the turret pivot in the hull's frame. */
  turret: TurretRender;
  /** The hull's ground shadow, black, laid out like `body`; its `origin` goes on the body's. */
  shadow: ConvertedSprite;
}

type Files = Pick<Vfs, 'openFile'>;

function reader(vfs: Files, theater: string) {
  const open = (name: string) => {
    const bytes = vfs.openFile(name);
    if (!bytes) throw new Error(`Missing install file: ${name}`);
    return bytes;
  };
  return {
    has: (n: string) => !!vfs.openFile(`${n}.vxl`) && !!vfs.openFile(`${n}.hva`),
    vxl: (n: string) => VxlFile.parse(open(`${n}.vxl`)),
    hva: (n: string) => HvaFile.parse(open(`${n}.hva`)),
    pal: () => Palette.parse(open(`unit${theaterArtExt(theater.toLowerCase())}.pal`)),
    open,
  };
}

/** Prerenders `<unit>`, `<unit>tur` and (when present) `<unit>barl` with the theater's unit palette. Pure, no DOM. */
export function prerenderTank(vfs: Files, theater: string, unit: string, footprintPx = RHINO_FOOTPRINT_PX): RhinoArt {
  return prerenderTanks(vfs, theater, unit, footprintPx, [reader(vfs, theater).pal()], 1)[0]!;
}

/** {@link prerenderTank} once per palette, projecting the voxels once, tilted for tilts 0 up to `tilts`. */
function prerenderTanks(vfs: Files, theater: string, unit: string, footprintPx: number, palettes: readonly Palette[], tilts: number): RhinoArt[] {
  const { has, vxl, hva, open } = reader(vfs, theater);
  const hull = vxl(unit), barrel = has(`${unit}barl`);
  // RA2 sets a turret off the hull's middle by artmd `TurretOffset` (the Magnetron's sits at the back).
  const turretOffset = Number(IniFile.parse(open('artmd.ini')).getSection(unit.toUpperCase())?.getString('TurretOffset') || 0) / LEPTONS_PER_VOXEL;
  const bodies = renderVoxelToSprites(unit, hull, hva(unit), palettes, { footprintPx, tilts });
  const { sprites, pivot } = renderTurretToSprites(`${unit}tur`, hull, vxl(`${unit}tur`), hva(`${unit}tur`), palettes,
    barrel ? vxl(`${unit}barl`) : undefined, barrel ? hva(`${unit}barl`) : undefined, { footprintPx, tilts, turretOffset });
  const shadow = renderVoxelShadowToSprite(`${unit}shadow`, hull, hva(unit), { footprintPx, tilts });
  return bodies.map((body, i) => ({ body, turret: { sprite: sprites[i]!, pivot }, shadow }));
}

/**
 * The rulesmd `[Colors]` entries tanks race in, one per tank in join order, no two alike (`NeonGreen` is black, 0,0,0).
 * The greys are left out, as they vanish into the hull, and orange, as it reads as the stun tint. Bots fill every race to
 * 8, so the first 8 are in every race. Green comes last as it resembles the boost tint, which covers the whole tank;
 * house colours cover only its panels, while the Iron Curtain shield darkens the whole tank.
 */
export const HOUSE_COLOURS = ['DarkRed', 'DarkBlue', 'Yellow', 'Purple', 'Magenta', 'NeonGreen', 'Red', 'Purple2', 'DarkSky', 'Green'];

/** A Rhino per house colour, tilting on ramps, in `HOUSE_COLOURS` order, each with its colour's brightest shade as 0xRRGGBB for the labels. */
export function prerenderRhinos(vfs: Files, theater: string, footprintPx = RHINO_FOOTPRINT_PX): (RhinoArt & { rgb: number })[] {
  const rgbs = houseRgbs(vfs, theater, HOUSE_COLOURS);
  return prerenderTanks(vfs, theater, 'htnk', footprintPx, rgbs.map((rgb) => Palette.fromRgb(rgb)), TILTS).map((art, i) => ({ ...art, rgb: brightest(rgbs[i]!) }));
}

/** An Allied Destroyer (`dest`, turretless) per house colour, in `HOUSE_COLOURS` order: 32 hull facings and a shadow, flat (ships sail on water). */
export function prerenderShips(vfs: Files, theater: string, footprintPx = SHIP_FOOTPRINT_PX): { bodies: (ConvertedSprite & { rgb: number })[]; shadow: ConvertedSprite } {
  const { vxl, hva } = reader(vfs, theater), hull = vxl('dest'), motion = hva('dest');
  const rgbs = houseRgbs(vfs, theater, HOUSE_COLOURS);
  const shadow = renderVoxelShadowToSprite('destshadow', hull, motion, { footprintPx });
  const bodies = renderVoxelToSprites('dest', hull, motion, rgbs.map((rgb) => Palette.fromRgb(rgb)), { footprintPx }).map((body, i) => ({ ...body, rgb: brightest(rgbs[i]!) }));
  return { bodies, shadow };
}

/**
 * A moored boat (`cruise`, `tug`, `cdest`): 32 facings in the neutral house's grey, at the racing Destroyer's scale so the
 * boats keep their true sizes beside it, and its hull in cells measured from its voxel bounds as `SHIP_HULL` is from `dest`'s.
 */
export function prerenderBoat(vfs: Files, theater: string, unit: string): { sprite: ConvertedSprite; length: number; width: number } {
  const { vxl, hva } = reader(vfs, theater), dest = vxl('dest'), boat = vxl(unit);
  const span = (v: VxlFile, axis: 0 | 1) => Math.max(...v.sections.map((s) => s.maxBounds[axis] - s.minBounds[axis]));
  const cellsPerUnit = SHIP_FOOTPRINT_PX / 60 / span(dest, 0);
  const sprite = renderVoxelToSprite(unit, boat, hva(unit), Palette.fromRgb(houseRgbs(vfs, theater, ['Grey'])[0]!), { modelScale: deriveModelScale(dest.sections, SHIP_FOOTPRINT_PX) });
  return { sprite, length: span(boat, 0) * cellsPerUnit, width: span(boat, 1) * cellsPerUnit };
}

/** A house colour's brightest shade, the ramp's first index, as 0xRRGGBB. */
const brightest = (rgb: Uint8Array) => rgb[REMAP_INDEX_START * 3]! << 16 | rgb[REMAP_INDEX_START * 3 + 1]! << 8 | rgb[REMAP_INDEX_START * 3 + 2]!;

/** The theater's unit palette remapped to each rulesmd `[Colors]` entry named. */
function houseRgbs(vfs: Files, theater: string, names: readonly string[]) {
  const { open, pal } = reader(vfs, theater);
  const colors = IniFile.parse(open('rulesmd.ini')).getSection('Colors'), unitRgb = pal().rgb;
  return names.map((name) => {
    const hsv = colors?.getString(name);
    if (!hsv) throw new Error(`Missing install data: rulesmd.ini [Colors] ${name}`);
    return remapped(unitRgb, hsv.split(',').map(Number));
  });
}

/** The Magnetron (`tele`) in Yuri's purple (rulesmd `[Colors] Purple`), bigger than a Rhino. */
export function prerenderMagnetron(vfs: Files, theater: string): RhinoArt {
  return prerenderTanks(vfs, theater, 'tele', MAGNETRON_FOOTPRINT_PX, [Palette.fromRgb(houseRgbs(vfs, theater, ['Purple'])[0]!)], 1)[0]!;
}

/** 32 facings of the V3 rocket (`v3rocket`) or the Dreadnought missile (`dmisl`); each falls back to the other when missing. */
export function prerenderRocket(vfs: Files, theater: string, prefer: 'v3rocket' | 'dmisl', footprintPx = ROCKET_FOOTPRINT_PX): ConvertedSprite {
  const { has } = reader(vfs, theater);
  const other = prefer === 'dmisl' ? 'v3rocket' : 'dmisl';
  return prerenderAircraft(vfs, theater, has(prefer) || !has(other) ? prefer : other, footprintPx);
}

/** 32 facings of a voxel with no turret, such as the Kirov airship (`zep`) or its bomb (`zbomb`). */
export function prerenderAircraft(vfs: Files, theater: string, name: string, footprintPx: number): ConvertedSprite {
  const { vxl, hva, pal } = reader(vfs, theater);
  return renderVoxelToSprite(name, vxl(name), hva(name), pal(), { footprintPx });
}

/** `deso.shp` frames (start, count, frames between facings) from artmd.ini `[DesoSequence]`: only Ready turns. */
export const DESO_SEQUENCE = { Ready: [0, 1, 1], Deploy: [299, 15, 0], DeployedFire: [292, 7, 0] } as const;

/**
 * The Desolator's `deso.shp` frame `sinceLand` s from its radiation landing: standing at infantry `facing` (0–7),
 * deploying over the last second before, then erupting on a loop at 15 frames a second.
 */
export function desolatorFrame(sinceLand: number, facing: number): number {
  const { Ready, Deploy, DeployedFire } = DESO_SEQUENCE, frame = Math.floor(sinceLand * 15);
  if (frame < -Deploy[1]) return Ready[0] + facing;
  if (frame < 0) return Deploy[0] + Deploy[1] + frame;
  return DeployedFire[0] + frame % DeployedFire[1];
}

/**
 * A stock SHP animation (e.g. `chronofd`, `fire01`) in the theater-independent `anim.pal`; with `theater`, an SHP
 * projectile (e.g. `nkmsldn`) in that theater's unit palette.
 */
export function prerenderAnim(vfs: Files, name: string, theater?: string): ConvertedSprite {
  const { open, pal } = reader(vfs, theater ?? '');
  return convertShpToAtlas(name, ShpFile.parse(open(`${name}.shp`)), theater ? pal() : Palette.parse(open('anim.pal')));
}

/** `WAKE1` is `Translucent=yes`: drawn at 75 %, as the game blends it (docs/research/ship-wake-in-game.md). */
export const WAKE_ALPHA = 0.75;

/**
 * The ships' wake, `rulesmd [General] Wake=WAKE1`: `wake1.shp`'s 15-frame ripple, 18×10 growing to 44×25 px, in `anim.pal`.
 * The temperate theater MIX has its own `wake1.shp` (a 43×21 px ring) that shadows it in our mounts, but `WAKE1` isn't
 * `Theater=yes` and the game draws the common one in `ra2.mix > conquer.mix`, the lowest-precedence copy.
 */
export function prerenderWake(vfs: Files & Pick<Vfs, 'openFiles'>): ConvertedSprite {
  const [common] = vfs.openFiles('wake1.shp');
  if (!common) throw new Error('Missing install file: wake1.shp');
  return convertShpToAtlas('wake1', ShpFile.parse(common), Palette.parse(reader(vfs, '').open('anim.pal')));
}

/** Infantry art and animation runs are read from the same install. */
export function prerenderBridgeActor(vfs: Files, theater: string, name: 'ivan' | 'engineer'): ConvertedSprite & { sequence: SequenceTable } {
  const { open } = reader(vfs, theater);
  const art = IniFile.parse(open('artmd.ini'));
  const sequence = parseSequenceSection(art, art.getSection(name)?.getString('Sequence') ?? '');
  if (!sequence?.states.ready || !sequence.states.walk || !sequence.states.fireup) throw new Error(`Missing infantry sequence: ${name}`);
  return { ...prerenderAnim(vfs, name, theater), sequence };
}
