# Destroyer art in the stock install

What Allied Destroyer (`DEST`) art the stock RA2 + YR install holds, and whether our Rhino voxel path draws it unchanged. This answers "What Destroyer art does the stock install hold?", part of the naval game mode map.

Everything below was read from the owner's install (`RA2_DIR`) through a throwaway probe built on our own readers (`mountTheater`, `IniFile`, `VxlFile`, `HvaFile`, `prerenderAircraft`, `prerenderAnim`), over the temperate theater. Nothing was copied into the repo.

## Short answer

- The Destroyer is **one voxel with no turret**: `dest.vxl` + `dest.hva`, a single section, with its deck gun modelled into the hull. There is no `desttur`, `destbarl` or `destshadow`.
- A second hull, `destwo.vxl`/`.hva`, is the same ship **without the Osprey on deck**. The engine shows it while the Osprey is out.
- It is house-coloured (`Remapable=yes`), and the red panels remap like the Rhino's.
- Our hull-only path (`prerenderAircraft`, or `renderVoxelToSprites` + `renderVoxelShadowToSprite`) **draws it unchanged**: 32 clean facings plus a ground shadow. `prerenderTank` **throws** on it, because it requires a `<unit>tur` file.
- Size is the one difference to plan for. The footprint knob fits the longest span, so a Destroyer at `RHINO_FOOTPRINT_PX` comes out Rhino-length. At true scale it is about 2.25× a Rhino's length.
- The wake is a shared `[General] Wake=WAKE1` SHP. Its 10 frames load, but no palette we tried gives it clean colours; see "Wake and splash".

## INI entries

`artmd.ini [DEST]` (`art.ini` is identical):

```
Cameo=desticon
Voxel=yes
Remapable=yes
PrimaryFireFLH=280,0,120
```

There is no `Image=` (the art name is the section name, `dest`), no `Turret`, no `TurretOffset`, and no wake or spray key.

The `rulesmd.ini [DEST]` keys that matter for art and movement (`rules.ini` matches, except it lacks `Soylent`):

| Key | Value | Meaning for us |
|---|---|---|
| `Turret` | `no` | no turret voxel, and nothing rotates apart from the hull |
| `Spawns` / `SpawnsNumber` | `ASW` / `1` | carries one Osprey (`artmd [ASW] ; Destroyer Plane`, `Voxel=yes`) |
| `NoSpawnAlt` | `yes` | the file's comment: "alternate voxel for out of spawns: xxxxWO (DESTWO)" |
| `Naval` / `SpeedType` / `MovementZone` | `yes` / `Float` / `Water` | water-only |
| `Locomotor` | `{2BEA74E1-7CCA-11d3-BE14-00104B62A16C}` | Ship locomotor |
| `Speed` / `ROT` | `6` / `5` | for comparison, see `docs/research/ra2-locomotion.md` |
| `TooBigToFitUnderBridge` | `true` | cannot pass under low bridges |
| `MoveSound` / `SinkingSound` | `DestroyerMoveStart` / `GenLargeWaterDie` | sounds, if the mode wants them |

`rulesmd.ini` has a second `NoSpawnAlt=yes` with the comment `(CDESTWO)`, on another unit. That unit was not examined.

## Voxel files

| File | Sections | Section | Bounds min → max (voxel units) | Size (x, y, z) | Voxels | HVA frames |
|---|---|---|---|---|---|---|
| `dest.vxl` / `.hva` | 1 | `DUMMY01` | (-53.1, -22.7, -0.06) → (48.4, 22.7, 42.7) | 102 × 46 × 43 | 14,287 | 1 |
| `destwo.vxl` / `.hva` | 1 | `DUMMY01` | (-53.1, -13.0, -0.06) → (48.4, 13.0, 42.7) | 102 × 26 × 43 | 11,627 | 1 |
| `htnk.vxl` (Rhino hull), for comparison | 1 | | (-18.9, -17.1, 0.2) → (26.1, 16.5, 11.4) | | | |

Both Destroyer hulls use normals mode 4 (RA2), like every other voxel we draw. Only the beam differs between them (46 vs 26 units): the Osprey's rotors stick out to the sides. The hull's lowest point sits at z ≈ 0, so the model's waterline is the ground plane our renderer already uses.

These files are absent: `desttur`, `destbarl`, `destshadow`, `dest2`.

## Drawing it with our code

- `prerenderTank(vfs, 'temperate', 'dest')` throws `Missing install file: desttur.vxl` (`src/assets/rhino.ts`, `prerenderTanks` always loads `<unit>tur`).
- `prerenderAircraft(vfs, 'temperate', 'dest', px)` gives 32 facings. At 140 px the sprite is 101 × 80. The ship reads cleanly: the bow gun, the mast, the red remap panels, and the Osprey on the aft deck. `destwo` draws the same, without the Osprey.
- `renderVoxelShadowToSprite('destshadow', destVxl, destHva, …)` gives a clean black hull silhouette for all 32 facings. It needs no shadow file, as with the Rhino.
- House colour: the red panels are the palette's remap indices, so `Palette.fromRgb(remapped(...))` (the `prerenderRhinos` path) recolours them as it does a Rhino's.
- Tilts: water is flat, so `tilts: 1` is enough. The Rhino's 9-tilt prerender would be wasted.

### Size

`deriveModelScale` (`src/ra2/render/voxelRender.ts`) fits the **largest XY span** to `footprintPx`. The Rhino's span is about 45 units, the Destroyer's about 101.5, so:

- At `RHINO_FOOTPRINT_PX` (54) the Destroyer comes out **Rhino-length** (a 40 × 32 sprite), not ship-sized.
- At the game's own scale (`GAMEMD_CAMERA`, a fixed px per unit) it is about **2.25× a Rhino's length**.

The mode picks a footprint, as the Magnetron got `MAGNETRON_FOOTPRINT_PX`. Nothing in the drawing code has to change.

## Wake and splash

- `rulesmd.ini [General]`: `Wake=WAKE1 ; wake effect when traveling on/over water`. This is a single global wake, not a Destroyer key.
- `artmd.ini [WAKE1]`: `Flat=yes`, `Layer=ground`, `Translucent=yes`, `Rate=120`, `YSortAdjust=-288`, `DemandLoad=true`, `DetailLevel=2`. `[WAKE2]` is the same with `Theater=yes` and `YSortAdjust=-64`. There is no `WAKE3`.
- `wake1.shp` (62 × 31, 10 frames) and `wake2.shp` (54 × 26, 10 frames) are in the install. Through `prerenderAnim`, frames 0–4 are an expanding elliptical ripple ring, and frames 5–9 come out empty, probably the SHP's shadow half. **[I]**
- Palette is unresolved. Under `anim.pal`, `unittem.pal`, `isotem.pal` and `temperat.pal` the ring shows as speckled reds, greens and browns, never the white foam seen in game. `Translucent=yes` suggests the engine blends it, so the drawn colour may not be the raw palette entry. **[I]** If the mode wants a wake, drawing a white ring with our own `Graphics` is the cheap way. Matching the stock colours needs a look at how the engine draws translucent flat anims.
- No bow-spray anim exists. Water explosions are `[AudioVisual] SplashList=H2O_EXP3,H2O_EXP2,H2O_EXP1`; `h2o_exp1.shp` and `h2o_exp2.shp` are present. They are explosion splashes, not movement spray.

## Sources

- Install files, read through our readers: `rulesmd.ini`, `rules.ini`, `artmd.ini`, `art.ini`, `dest.vxl`/`.hva`, `destwo.vxl`/`.hva`, `htnk.vxl`, `wake1.shp`, `wake2.shp`, `h2o_exp1.shp`, `h2o_exp2.shp`, `unittem.pal`, `anim.pal`, `isotem.pal`, `temperat.pal`.
- Repo code: `src/assets/rhino.ts` (`prerenderTank`, `prerenderAircraft`, `prerenderAnim`), `src/ra2/render/voxelRender.ts` (`deriveModelScale`, `GAMEMD_CAMERA`, `renderVoxelShadowToSprite`), `src/ra2/vxl/vxlFile.ts`, `src/ra2/vxl/hvaFile.ts`.
- Format background: `docs/research/ra2-file-formats.md` (VXL/HVA, PAL remap range).

**[I]** marks an inference that the install alone does not settle.
