# Naval chaos art in the stock install

What the stock RA2 + YR install holds for the naval course's chaos events: the Giant Squid, the Soviet Naval Shipyard, a land unit sinking, and weapons hitting water. This answers "What naval chaos art does the stock install hold?" (#268), part of the naval game mode map (#225). The Destroyer's own art is in `destroyer-art.md` on branch `research/destroyer-art`.

Everything below was read from the owner's install (`RA2_DIR`) through throwaway probes on our own readers (`MixFile`, `mountTheater`, `IniFile`, `ShpFile`, `convertShpToAtlas`, `Stock`, `buildingImage`), over the temperate theater unless noted. Nothing was copied into the repo. "MIX" names the archive the file sits in; `ra2.mix > conquer.mix` means `conquer.mix` nested in `ra2.mix`. All the files below are mounted by `mountTheater` already.

## Short answer

- **Squid:** all there, as SHP. `sqd.shp` (296 frames: 8 × 20 swim, 8 standing, 8 × 16 punch) and eight `sqdg_<dir>.shp` grab anims (30 frames each: reach, a 10-frame hold loop, let go). There are **no "shake" frames**: the grab anim is only tentacles drawn over the victim, which the `ParasitePlus` warhead (`Rocker=yes`) rocks. The squid itself disappears into the attack (`LimboLaunch=yes`).
- **Grab palette is unresolved.** `sqd.shp` draws cleanly in the unit palette, but the grab tentacles (`AltPalette=yes`) come out yellow in `unittem.pal` and speckled in `anim.pal`, `temperat.pal` and `isotem.pal`. Same open question as the Destroyer's wake. **[I]**
- **Shipyard:** all there, as SHP, 400 × 246 canvas, `Foundation=4x4`. `buildingImage(stock, 'NAYARD')` (the war-factory path) composites it unchanged, crane included. Its water-ripple overlays (`NAYARD_B`/`_C`) come out speckled in the unit palette. **[I]**
- **No door.** The yard has no door or bay anim. It has one dock: `DockingOffset0=384,-128,0`, with `NumberImpassableRows=3` (counted from game west), so one cell row of the 4 × 4 is open water and the dock sits in it. **[I]** for the exact cell.
- **Sinking:** the install has **no drown or sinking anim** for a land vehicle or infantry. Engine sinking (the hull descending with `Wake` playing, `SinkingSound=GenLargeWaterDie`) applies only to `Naval=yes` ships. A Tesla tank or Desolator on water has no stock "sink" visual. The cheap stock stand-in is a water splash (`h2o_exp*`) plus `GenLargeWaterDie`.
- **Water hits:** one set, `[CombatDamage] SplashList=H2O_EXP3,H2O_EXP2,H2O_EXP1` (small, medium, large splash; 16 frames each, `anim.pal`, clean colours). The V3 (`V3WH`), the Dreadnought missile (`DMISLWH`) and the Kirov bomb (`BlimpHE`) are all `Conventional=yes`, so the engine plays a splash for them on water instead of their `AnimList` explosion. The nuke's `NUKE` warhead is **not** `Conventional`, so its `NUKEANIM` mushroom plays on water as on land.

## Giant Squid (`SQD`)

`rulesmd.ini [SQD]` (comment `; Ginormous Squid!  Even scarier!`), the keys that matter:

| Key | Value | Meaning for us |
|---|---|---|
| `Locomotor` | `{2BEA74E1-7CCA-11d3-BE14-00104B62A16C}` (comment `<-Ship`) | the Ship locomotor, as the Destroyer |
| `Naval` / `Underwater` / `SpeedType` / `MovementZone` | `yes` / `yes` / `Float` / `Water` | water-only, drawn submerged |
| `MovementRestrictedTo` | `Water` | |
| `Speed` / `ROT` | `8` / `40` | faster and far nimbler than the Destroyer (6 / 5) |
| `Primary` | `SquidGrab` (comment `HCB + Punch`) | the grab, against ships |
| `Secondary` | `SquidPunch` | the tentacle slap, against anything else |
| `WalkRate` / `IdleRate` | `2` / `4` | sprite frame rates (comment: "unit as sprite is terribly hack") |
| `NoShadow` / `Turret` / `IsTilter` | `yes` / `no` / `no` | |
| `TooBigToFitUnderBridge` | `true` | |
| `Organic` / `Strength` / `Armor` | `yes` / `200` / `light` | |
| `MoveSound` / `DieSound` / `VoiceAttack` | `SquidMove` / `SquidDie` / `SquidAttackCommand` | sounds, if the mode wants them |

`[SquidGrab]`: `Damage=15`, `Range=1.5`, `Projectile=SQDJUMP` (`Inviso=yes`, `Image=none`), `Warhead=ParasitePlus`, `LimboLaunch=yes ; Limbo shooter at launch (one shot or become the bullet)`, `Report=SquidAttack`, `Anim=SQDG_N,SQDG_NE,SQDG_E,SQDG_SE,SQDG_S,SQDG_SW,SQDG_W,SQDG_NW ; order matches 0=N & CW`. The comment on `ROF` says "Damage frequency handled by special Squid code".

`[ParasitePlus]`: `Parasite=yes`, `Culling=yes`, `Paralyzes=32767` ("Will be reset in code to last as long as Squid grapples"), `Rocker=yes`, `InfDeath=1`. So the victim is paralysed and rocks for as long as the squid holds on. The rocking is engine physics on the victim, not art.

`[SquidPunch]`: `Damage=100`, `Range=1.83`, `Warhead=HE`, `Report=SquidAttackNonShip`.

`artmd.ini [SQD]` (`art.ini` is identical): `Voxel=no`, `Remapable=yes`, `Cameo=SQDICON`, `WalkFrames=20`, `FiringFrames=16`. There is no `Image=`, so the file is `sqd.shp`.

### Files

| File | MIX | Size | Frames | Palette |
|---|---|---|---|---|
| `sqd.shp` | `ra2.mix > conquer.mix` | 198 × 198 | 296 | unit (`unittem.pal` etc.), remap |
| `sqdg_n.shp` … `sqdg_nw.shp` (8 files) | `ra2.mix > conquer.mix` | 198 × 198 | 30 each | `AltPalette=yes`, unresolved, see below |
| `sqdg.shp` | `ra2.mix > conquer.mix` | 196 × 138 | 240 | not referenced by `[SquidGrab]`; an older combined grab sheet **[I]** |
| `sqdp.shp` | `ra2.mix > conquer.mix` | 198 × 198 | 32 | `artmd [SQDP] Rotates=yes`, unused by `SQD` **[I]** |

### `sqd.shp` layout

Read off a contact sheet of all 296 frames in `unittem.pal`:

| Frames | Content |
|---|---|
| 0–159 | swim: 8 facings × `WalkFrames=20`, facing 0 = north, then clockwise. Each facing's run is 9 tentacle-stroke frames and 11 glide frames. |
| 160–167 | standing: 1 frame per facing |
| 168–295 | punch: 8 facings × `FiringFrames=16`, a tentacle whip |

There are no shadow frames, which matches `NoShadow=yes`. The frames draw cleanly (pale body, red remap band, dark tentacles), so `prerenderAnim(vfs, 'sqd', theater)` works as it does for `deso`. The layout was read by eye. The ModEnc pages for `StartWalkFrame`/`StartStandFrame`/`StartFiringFrame` give no defaults, and the `Facings` page is gone (404).

### Grab anim (`SQDG_<dir>`)

`artmd.ini [SQDG]`: `Rate=100`, `Layer=ground`, `AltPalette=yes ; Use the unit palette???`. Each `[SQDG_<dir>]`: `LoopStart=9`, `LoopEnd=19`, `LoopCount=8`, `Rate=600`, `Layer=ground`. So the 30 frames run as:

- 0–8: tentacles rise out of the water and close,
- 9–18: hold, looped 8 times,
- 19–29: the tentacles let go and sink.

Only tentacles are drawn: no squid body and no victim. Drawn over a Destroyer at the victim's cell, this is the grab.

**Palette:** the grab frames use indices 171–181 almost exclusively, and none in the 16–31 remap range. In `unittem.pal` those indices are yellow. In `anim.pal` the result is purple and red speckle, in `temperat.pal` red and green, and in `isotem.pal` drab brown. None of these looks like the dark tentacles of `sqd.shp`. **[I]** The fallback is to draw the frames' alpha in one dark tentacle colour taken from `sqd.shp`.

## Soviet Naval Shipyard (`NAYARD`)

`rulesmd.ini [NAYARD]` (name `Soviet Shipyard`): `Naval=yes`, `WaterBound=yes`, `WeaponsFactory=yes`, `Factory=UnitType`, `UnitRepair=yes`, `NumberOfDocks=1`, `NumberImpassableRows=3 ; ... It counts from game west`, `TargetCoordOffset=256,256,0`, `AmbientSound=_Amb_WavesLake`, `Explosion=TWLT070,S_BANG48,S_BRNL58,S_CLSN58,S_TUMU60`. ModEnc (`Naval`): a `Naval=yes` building cannot be placed on non-water tiles.

`artmd.ini [NAYARD]` (`Remapable=yes`, `Normalized=yes`, `Height=10`):

| Key | Value |
|---|---|
| `Foundation` | `4x4` |
| `Buildup` | `NAYARDMK` |
| `IdleAnim` (+`Damaged`) | `NAYARD_A` / `NAYARD_AD`: the crane |
| `ActiveAnimTwo`, `ActiveAnimThree` | `NAYARD_B`, `NAYARD_C`: water ripples round the legs **[I]** |
| `ProductionAnim` | `NAYARD_D`: the crane swinging while building |
| `SpecialAnim`/`Two`/`Three` | `NAYARD_S1..S3`, all `Image=NAYARD_S` |
| `DockingOffset0` | `384,-128,0` |
| `AddOccupy1..6` | `-3,-1` `-3,-2` `-3,-3` `-2,-3` `-4,-2` `-4,-3` |
| `OccupyHeight`, `CanHideThings` | `4`, `True` |
| `DamageFireOffset0..2` | `25,45` `-37,42` `-57,-6` |

### Files

The `NA` prefix takes CNCMaps' NewTheater letter swap: snow has its own files, and every other theater falls back to the generic `NG…` set. `Stock.artFile` resolves this already.

| Art | Snow | Other theaters | Size | Frames |
|---|---|---|---|---|
| base | `nayard.shp` (`ra2.mix > snow.mix`) | `ngyard.shp` (`ra2.mix > generic.mix`) | 400 × 246 | 6: intact, damaged, damaged, then 3 shadows **[I]** |
| buildup | `nayardmk.shp` (`isosnow.mix`) | `ntyardmk` / `nuyardmk` / `nnyardmk` / `ndyardmk` / `nlyardmk` per theater | 400 × 246 | 50 |
| crane `_A` | `nayard_a.shp` | `ngyard_a.shp` | 400 × 246 | 60 = 15 intact + 15 damaged (`NAYARD_AD Start=15`) + 30 shadows |
| `_B`, `_C` | `nayard_b/_c.shp` | `ngyard_b/_c.shp` | 400 × 246 | 60 each |
| production `_D` | `nayard_d.shp` | `ngyard_d.shp` | 400 × 246 | 164 = 41 intact + 41 damaged (`NAYARD_DD Start=41`) + 82 shadows |
| special `_S` | `nayard_s.shp` | `ngyard_s.shp` | 400 × 246 | 72 |

Palette: unit palette with remap (`Remapable=yes`). The base and crane draw cleanly there: red remap panels, brick pylons, a yellow crane with a red hook.

### Drawing it with our code

`buildingImage(new Stock(map, vfs), 'NAYARD')` (`src/battlefield/objects.ts`, the path the war factory uses) gives one 400 × 246 image: the platform on four legs, with the crane over it. It needs no code change. The ripple overlays `_B`/`_C` that it stacks come out as blue-grey speckle round the legs in the unit palette. They are probably meant for another palette or translucent drawing, like the wake. **[I]** Leaving `ActiveAnimTwo`/`Three` out is the cheap fix if they look wrong over our water.

### The "door"

The shipyard has **no door or bay-door anim**: no `[NAYARD]` key names one, unlike a war factory's `ActiveAnim` door. What it has:

- **one dock**, `DockingOffset0=384,-128,0`. ModEnc (`DockingOffset`): that is leptons from the building's centre, 256 to a cell. From the centre of the 4 × 4 that is +1.5 cells in x and −0.5 in y, i.e. the cell at foundation offset (3, 1).
- **`NumberImpassableRows=3`**, counted from game west, so 3 of the 4 cell rows are solid and the fourth (x = 3) is open water. The rules comment calls this the repair-depot fix ("Repair depots are flat and RadioContact/Enter means I can drive on you").

So a ship enters and leaves the yard through its x = 3 row, where it docks. **[I]** That is the reading of the two keys together. Where the engine places a newly built ship was not checked in game. `TargetCoordOffset=256,256,0` moves the aim point one cell in from the centre, not the exit.

## Sinking: a Tesla tank and a Desolator on water

- `rulesmd [General] ShipSinkingWeight=3.0 ; Surface ships of this or greater weight will sink, not explode, when destroyed.`
- ModEnc (`ShipSinkingWeight`): sinking happens only for `Naval=yes`, `Underwater=no`, `Organic=no`, a Drive or Ship locomotor, destroyed on a water cell, and over the weight. A sinking unit "fixedly move[s] at a speed of 5 leptons per frame until they reach a downward height of 400 leptons, then are removed", with `[General] Wake` playing throughout. `SinkingSound` replaces `DieSound`.
- `[TTNK]` has `Weight=3.5` but no `Naval=yes`, and uses the Drive locomotor `{4A582741-…}`, so it does not take the ship-sinking path. Its death is its `Explosion=TWLT070,S_BANG48,S_BRNL58,S_CLSN58,S_TUMU60`. `[DESO]` is infantry (Walk locomotor `{4A582744-…}`) and dies by `InfDeath`.
- `[AudioVisual]` has `SinkingSound=GenLargeWaterDie` and `ImpactWaterSound=ExplosionWaterLarge`, but no splash or drown **anim** key. Probing for `splash.shp` and `h2o_exp4.shp` found nothing. `artmd.ini` has no section with "sink", "drown" or "bubble" in its name. ModEnc's `Conventional` page notes that debris "is forced to create a splash upon hitting water", the only stock "thing lands in water" visual.

So the stock game has no art for a tank or soldier sinking. What it has for the effect:

- the **splash** set (`h2o_exp1..3`) and `GenLargeWaterDie` / `ExplosionWater*` sounds,
- the **sinking motion** itself, which is code: drop the sprite 400 leptons at 5 leptons a frame (80 frames) and clip it at the waterline. We can apply that to the Tesla tank voxel and to a `deso.shp` frame as easily as to a ship, with `WAKE1` if its palette gets solved (see `destroyer-art.md`).

How RA2 itself treats a land unit chronoshifted onto water, or under a destroyed bridge, was not checked in game. **[I]**

## Water hits

`rulesmd [CombatDamage] SplashList=H2O_EXP3,H2O_EXP2,H2O_EXP1 ; water explosion set for conventional explosives`. The rules comment on `Conventional`: "Is explosive warhead big enough to cause a splash when it hits water [nukes are too big for this]". ModEnc (`Conventional`): a `Conventional=yes` warhead that hits water "sinks and causes a water splash anim instead of detonating". A hit on a surfaced ship counts as a land hit and does not splash.

| Event | Damage | Warhead | `Conventional` | On water |
|---|---|---|---|---|
| V3 rocket | `[General] V3RocketDamage=200` | `V3WH` (`AnimList=XGRYSML1…TWLT070`) | yes | splash |
| Homing missile (Dreadnought) | `DMislDamage=300` | `DMISLWH` | yes | splash |
| Kirov bomb | `[BlimpBomb] Damage=250` | `BlimpHE` | yes | splash |
| Nuke | `[NukePayload] Damage=600` | `NUKE` (`AnimList=NUKEANIM`) | no | `NUKEANIM` as on land **[I]** |

Which splash plays: ModEnc (`SplashList`) gives the index as the weapon's damage ÷ 35, rounded down, zero-based. For 200–300 damage that is 5–8, past the list's three entries. The engine presumably clamps it to the last entry, `H2O_EXP1`, the large splash. **[I]** The sounds agree that the list runs small to large: `H2O_EXP3 Report=ExplosionWaterSmall`, `H2O_EXP2 …Med`, `H2O_EXP1 …Large`. `IsMeteor` belongs to meteor anims and voxel anims (`[METEOR01]`, `[METLARGE]`…), not to any of these four.

On land, the game draws `explolrg` for the Kirov bomb and `nukeanim` for the nuke (`src/load.ts`). The V3 and the missile have no explosion sprite there, only a sound.

### Splash files

| File | MIX | Size | Frames | `artmd.ini` |
|---|---|---|---|---|
| `h2o_exp1.shp` | `ra2.mix > conquer.mix` | 112 × 150 | 16 | `Normalized=yes`, `Layer=ground`, `Translucency=25`, `Report=ExplosionWaterLarge`, `YDrawOffset=-18` |
| `h2o_exp2.shp` | `ra2.mix > conquer.mix` | 112 × 150 | 16 | same, `ExplosionWaterMed`, `YDrawOffset=-10` |
| `h2o_exp3.shp` | `ra2.mix > conquer.mix` | 112 × 150 | 16 | same, `ExplosionWaterSmall`, `YDrawOffset=-8` |
| `nukeanim.shp` | `ra2.mix > conquer.mix` | 310 × 370 | 39 | already drawn |

`prerenderAnim(vfs, 'h2o_exp1')` (`anim.pal`) gives **clean colours**: a white-blue column of water that rises and spreads over frames 0–9 with a ripple ring at its foot, then falls back over 10–15. It has no shadow half. `Translucency=25` means the engine draws it at 25 % translucency, i.e. 75 % opaque, which a sprite `alpha` of 0.75 matches. **[I]**

## Sources

- Install files, read through our readers: `rulesmd.ini` (`expandmd01.mix`), `artmd.ini` (`ra2md.mix > localmd.mix`), `art.ini`/`rules.ini` (`ra2.mix > local.mix`), `sqd.shp`, `sqdg*.shp`, `sqdp.shp`, `ngyard*.shp`, `nayard*.shp`, `n?yardmk.shp`, `h2o_exp1..3.shp`, `nukeanim.shp`, `unittem.pal`, `anim.pal`, `temperat.pal`, `isotem.pal`. Sections: `[SQD]`, `[SquidGrab]`, `[SquidPunch]`, `[ParasitePlus]`, `[SQDJUMP]`, `[SQDG]`, `[SQDG_*]`, `[NAYARD]`, `[NAYARD_*]`, `[General]`, `[AudioVisual]`, `[CombatDamage]`, `[V3WH]`, `[DMISLWH]`, `[BlimpHE]`, `[BlimpBomb]`, `[NUKE]`, `[NukePayload]`, `[TTNK]`, `[DESO]`, `[H2O_EXP1..3]`.
- ModEnc: [SplashList](https://modenc.renegadeprojects.com/SplashList), [Conventional](https://modenc.renegadeprojects.com/Conventional), [ShipSinkingWeight](https://modenc.renegadeprojects.com/ShipSinkingWeight), [SinkingSound](https://modenc.renegadeprojects.com/SinkingSound), [Wake](https://modenc.renegadeprojects.com/Wake), [Foundation](https://modenc.renegadeprojects.com/Foundation), [NumberImpassableRows](https://modenc.renegadeprojects.com/NumberImpassableRows), [DockingOffset](https://modenc.renegadeprojects.com/DockingOffset), [Naval](https://modenc.renegadeprojects.com/Naval), [WalkFrames](https://modenc.renegadeprojects.com/WalkFrames), [FiringFrames](https://modenc.renegadeprojects.com/FiringFrames), [StartWalkFrame](https://modenc.renegadeprojects.com/StartWalkFrame), [IsMeteor](https://modenc.renegadeprojects.com/IsMeteor).
- Repo code: `src/assets/rhino.ts` (`prerenderAnim`), `src/battlefield/objects.ts` (`buildingImage`, `BUILDING_PARTS`), `src/battlefield/stock.ts` (`artFile` letter swap), `src/load.ts` (what the land events draw), `src/ra2/mount.ts`.

**[I]** marks an inference that the install alone does not settle.
