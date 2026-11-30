# How RA2 / Yuri's Revenge moves ships, and how far that is from our Track locomotion

Research for "How does RA2 move ships, and how far is that from our Track locomotion?" (#257), part of the map "Naval game mode: race Allied Destroyers on water maps" (#225). It covers the Destroyer's locomotor, `SpeedType` and `MovementZone`, speed, turning, acceleration, bridges, and what of our Track cell locomotion ([ADR 0005](../adr/0005-ra2-cell-locomotion.md), `src/movement/`, [ra2-locomotion.md](ra2-locomotion.md)) a Destroyer race reuses.

## Short answer

The Destroyer uses YR's **Ship** locomotor, a separate class that is laid out field for field like the **Drive** locomotor the Rhino uses: the same track number and index, short-track flag, rotating flag and speed accumulator. It follows the same cell path from the same route search. What keeps a ship on water is data, not the locomotor: `SpeedType=Float`, whose column in rulesmd is 100% on `[Water]` and 0% on every other land type, `[Beach]` included. The Destroyer's `Speed=6` and `ROT=5` are the Rhino's exact figures. So **our Track locomotion carries over almost whole**. What is new is narrow: a `Float=` speed column in the grid instead of `Track=`, the bridge deck closed to ships, low bridges as barriers that open when destroyed, and the Rhino constants turned into per-unit figures.

## Confidence tags

The same tags as [ra2-locomotion.md](ra2-locomotion.md):

- **[YR]**: read from Yuri's Revenge itself: the install's `rulesmd.ini`, or reverse-engineered YR headers and hooks (YRpp, Phobos).
- **[TS]**: the Tiberian Sun engine, from the OpenTS manual; assumed to carry over to YR.
- **[RE]**: a third-party reverse-engineering write-up of YR 1.001 `gamemd.exe` (`omarelarab/ra2-engine`, see Sources). Useful, but not owned by a modding project, and its addresses differ from YRpp's, so it is corroboration only.
- **[Inf]**: my inference.

ModEnc returned HTTP 403 to automated fetches in earlier research ([ra2-locomotion.md](ra2-locomotion.md)), so it is not cited. The Ares docs have no page on ship movement (searched `Ares-Developers/Ares-docs` for `bridge`, `Float`, `Naval`; the hits are about weapons, veterancy and cameos).

## Sources

| Short name | What | Where |
|---|---|---|
| rulesmd | YR 1.001 `rulesmd.ini` as the game loads it from `expandmd01.mix` | read from the local install (`RA2_DIR`) with `mountTheater` + `Vfs.openFile` in a throwaway probe (see `docs/agents/ra2-install.md`); line numbers refer to that file |
| artmd | YR `artmd.ini`, same route | as above |
| Phobos | YR engine extension: docs and hooks | https://github.com/Phobos-developers/Phobos at `5961d24`: `docs/Miscellanous.md` (locomotor CLSID table), `docs/Fixed-or-Improved-Logics.md`, `src/Misc/Hooks.BugFixes.cpp`, `src/Ext/Unit/Hooks.Crushing.cpp`, `src/Ext/Techno/Hooks.Misc.cpp` |
| YRpp | reverse-engineered YR headers | https://github.com/Phobos-developers/YRpp at `29d74e9`: `LocomotionClass.h` |
| YRpp (Phobos-Minimal) | a YRpp fork that includes the Ship and Drive locomotor headers (upstream YRpp has neither) | https://github.com/Otamaa/Phobos-Minimal at `0d08d3f`: `YRpp/Locomotor/ShipLocomotionClass.h`, `YRpp/Locomotor/DriveLocomotionClass.h` |
| OpenTS | TS reverse-engineering manual | https://github.com/OpenTS-Developers/OpenTS at `cfa7f5b`: `manual/content/keys/{accelerates,accelerationfactor,deaccelerationfactor,slowdowndistance,toobigtofitunderbridge}.md` |
| RE naval | third-party RE notes on YR naval movement | https://github.com/omarelarab/ra2-engine at `9b0645b`: `docs/re/naval.md` |
| Repo | our model | [ADR 0005](../adr/0005-ra2-cell-locomotion.md), [ra2-locomotion.md](ra2-locomotion.md), `src/movement/index.ts`, `src/movement/route.ts`, `src/battlefield/grid.ts`, `src/race/bridge.ts` |

---

## 1. The ship locomotor

- **The Destroyer's locomotor is Ship.** **[YR]** rulesmd `[DEST]` (line 7075) sets `Locomotor={2BEA74E1-7CCA-11d3-BE14-00104B62A16C}`. Phobos `docs/Miscellanous.md` names that CLSID `Ship`, beside Drive `{4A582741-…}`, Hover `{4A582742-…}` and the rest. YRpp `LocomotionClass.h` lists `Ship` among the game's own CLSIDs (`0x7E9AB0`).
- **Every surface and submarine ship in YR uses it.** **[YR]** rulesmd: `DEST`, `AEGIS`, `CARRIER`, `DRED`, `HYD`, `SUB`, `BSUB`, `DLPH` and `SQD` all have the Ship CLSID, `SpeedType=Float` and `MovementZone=Water`. The hovercraft (`LCRF`, `SAPC`, `YHVR`) are different: Hover locomotor, `SpeedType=Hover`, `MovementZone=Amphibious`.
- **Ship is its own class, shaped exactly like Drive.** **[YR]** Phobos-Minimal's `ShipLocomotionClass.h` and `DriveLocomotionClass.h` declare the same fields in the same order, both 0x70 bytes: `CurrentRamp`, `PreviousRamp`, `SlopeTimer`, `Destination`, `HeadToCoord`, `SpeedAccum`, a throttle (`movementspeed_50`), `TrackNumber`, `TrackIndex`, `IsOnShortTrack`, `IsTurretLockedDown`, `IsRotating`, `IsDriving`, `IsRocking`, `IsLocked`, `Piggybackee`. Ship has its own vtable (`0x7F2E58`) and constructor (`0x69EC50`).
- **Its per-frame code mirrors Drive's.** **[YR]** Phobos hooks the same crush logic at matching points in both: `ShipLocomotionClass_WhileMoving_CrushSlowdown` (`0x6A0813`), `…_CrushTilt` (`0x6A108D`), and one hook for both `WhileMoving` crush slowdowns (`0x6A0809` Ship, `0x4B1146` Drive) (`src/Ext/Unit/Hooks.Crushing.cpp`). Phobos's "Drive/Jumpjet/Ship/Teleport locomotor did not power on when it is un-piggybacked" fix also groups them (`Fixed-or-Improved-Logics.md`).
- **The ship follows the shared ground route search, cell to cell.** **[RE]** RE naval §1: the Ship `Process` steps toward the next path cell through `MapClass::CellAt` and has no free-flight steering. The route itself comes from the `FootClass` route search that ground units use. The locomotor only special-cases water to spawn a wake.
- **Wake.** **[YR]** The ship spawns `[General] Wake=WAKE1` ("wake effect when traveling on/over water", rulesmd line 525). Phobos hooks it at `ShipLocomotionClass_Process_MakesWake` (`0x69FE4A`, `src/Ext/Techno/Hooks.Misc.cpp`). This is drawing only.

## 2. Where a ship may go: SpeedType Float and MovementZone Water

**The `Float=` column, rulesmd lines 30191–30330** **[YR]**:

| LandType | Float | FloatBeach | Track (Rhino), for comparison |
|---|---|---|---|
| Water | **100%** | 100% | 0% |
| Beach | **0%** | 100% | 0% |
| Clear, Road, Rough, Railroad, Tunnel | 0% | 0% | 100% |
| Ice | 0% | 0% | 80% |
| Tiberium, Weeds | 0% | 0% | 70% |
| Rock, Wall | 0% | 0% | 0% |

- **A Destroyer floats on `[Water]` only, at one speed.** **[YR]** `[DEST] SpeedType=Float` (line 7115). Every land type but Water is 0%.
- **`[Beach]` is closed to the Destroyer.** **[YR]** `[Beach] Float=0%` (line 30289). Only `SpeedType=FloatBeach` enters it, and no stock ship uses that SpeedType. [ra2-locomotion.md](ra2-locomotion.md) §3 reads Beach as "shoreline water, passable only to ships (`FloatBeach=100%`)". That holds for FloatBeach, not for the Float ships YR ships with. The TMP terrain byte 10 that our grid maps to Beach is the water side of shore tiles, so **a Destroyer keeps off the shoreline strip**. Narrow channels are narrower than they look. **[Inf]** from the table plus `TERRAIN_BYTE` in `src/battlefield/grid.ts`.
- **Passability is a 0 test; the percentage is speed.** **[RE]** RE naval §2: the cell gate blocks when `Ground[LandType][SpeedType] == 0.0`. **[TS]** the same rule as for Track ([ra2-locomotion.md](ra2-locomotion.md) §3). For a Float ship every open cell is 100%, so travel time is plain distance.
- **The land type comes from the same per-sub-tile terrain byte.** **[RE]** RE naval's correction note: the game maps the TMP byte through the table `{0,8,8,8,8,10,9,3,3,2,6,1,1,0,7,3}` (byte 9 → Water, byte 10 → Beach), then applies `CliffBackImpassability`. That is the `TERRAIN_BYTE` table our grid already uses, entry for entry. `CliffBackImpassability=2` turns Water at a cliff foot into Rock, so cliff-backed water is closed to ships as well.
- **`MovementZone=Water` is reachability only.** **[YR]** `[DEST] MovementZone=Water` (line 7116). **[TS]** a MovementZone partitions the map into connected zones so an order to another zone is refused before a search ([ra2-locomotion.md](ra2-locomotion.md) §3). Our A\* returns no route in that case, which has the same effect.
- **Occupancy is the ground rule: one ship per cell.** **[RE]** RE naval §3 finds no naval-specific occupancy; ships are `UnitClass`/`FootClass` and use the vehicle cell flag. `Size=30` is transport and threat weight, not a footprint. `[DEST] Crusher=no` (line 7103), and ships are not crushable, so ships queue and detour round each other as tanks do.

## 3. Speed, turning, acceleration

`[DEST]` in rulesmd **[YR]** (lines 7075–7129), beside the Rhino:

| | `[DEST]` | `[HTNK]` Rhino |
|---|---|---|
| `Speed` | 6 | 6 |
| `ROT` | 5 | 5 |
| `Accelerates` | not set | `false` |
| `Turret` | `no` | `yes` |
| `SpeedType` | `Float` | not set (Track) |
| `MovementZone` | `Water` | `Destroyer` |
| `TooBigToFitUnderBridge` | `true` | `true` |
| `VeteranAbilities` | includes `FASTER` | includes `FASTER` |

- **Top speed is the Rhino's.** **[YR]** The `Speed` conversion is the same for every unit (Phobos: ×256/100, truncated, ≤ 255, leptons per frame), so `Speed=6` gives 15 leptons/frame, times `GameSpeedBias=1.6` (line 60). Our model gets 24 leptons/frame for the Destroyer, exactly `TOP_SPEED` in `src/movement/index.ts`. **[RE]** RE naval §5 says ships use the same conversions as ground vehicles.
- **Turn rate is the Rhino's.** **[YR]** `ROT=5` → 1280/65536 of a turn per frame, so 90° takes 13 frames (16384 / 1280, rounded up), the same as the Rhino.
- **Turn in place, then drive tracks.** **[RE]** RE naval §1: the Ship `Process` "gates on rotation state exactly like Drive (turn the hull toward the track heading before rolling)". **[YR]** The Ship locomotor keeps `TrackNumber`, `TrackIndex`, `IsOnShortTrack` and `IsRotating` (§1). **[Inf]** A Destroyer turns in place before its first step and drives the same curved tracks as a Rhino. It does not need way on to turn. No source found decodes the Ship track tables themselves.
- **A ship without a turret.** **[TS]** A Drive vehicle without a turret stops until a turn finishes; one with a turret keeps moving (ra2-locomotion.md §7). The Destroyer has `Turret=no`. Our model already finishes every turn before it starts a track, so this changes nothing for us.
- **Acceleration.** **[YR]** `[DEST]` does not set `Accelerates`. The Dolphin, Typhoon sub and Boomer set `Accelerates=true` (lines 7170 and the `SUB`/`BSUB` sections). **[TS]** OpenTS: `Accelerates` defaults to `yes`. In TS only the Drive locomotor reads it, ramping a throttle by `AccelerationFactor` (default `.03`, 34 steps from a stop to full speed) and braking within `SlowdownDistance` (500 leptons) by `DeaccelerationFactor` (`.002` × top speed). **[Inf]** The Ship locomotor carries the same throttle field (§1), so a vanilla Destroyer probably eases up to speed and brakes before its destination. ADR 0005 dropped acceleration for tanks. The same choice suits a race of ships, and it keeps a ship's lap time comparable with a tank's.
- **Rocking and tilt are drawing.** **[YR]** Ship has `IsRocking` like Drive. **[RE]** RE naval §1: the Ship `Draw_Matrix` applies the facing plus a ramp and tilt matrix. Water is flat, so only rocking (from firing or crushing, Phobos `CrushTilt`) would show.
- **No randomness in ship movement.** **[RE]** RE naval §6: no random-number call in the Ship `Process` or its move helpers. A seeded race replays, as with tanks.

## 4. Bridges

- **High bridges: ships pass under, never over.** **[YR]** `[BRIDGE1]`/`[BRIDGEB1]` set `NoUseTileLandType=false` (lines 29869, 29885), so the cell under the deck keeps its tile's land type, Water. **[TS]** Under a high bridge the cell is tested as ordinary ground (ra2-locomotion.md §5). The deck is a separate occupancy layer (`AltObject`), so a ship under the deck and a unit on it don't block each other.
- **Vanilla had a bug that let ships onto the deck; Phobos closed it.** **[YR]** Phobos: "Fixed the bug that ships can travel on elevated bridges" (`Fixed-or-Improved-Logics.md`). The fix, `UnitClass_UpdatePosition_Bridge` (`0x73AE70`, `src/Misc/Hooks.BugFixes.cpp`), refuses a unit on a bridge whose SpeedType has a 0 cost on `[Road]`. `[Road] Float=0%` (line 30223), so a ship can't move on a deck. The intended rule is that a deck is Road, and Road is closed to Float.
- **`TooBigToFitUnderBridge=true` doesn't stop a Destroyer passing under.** **[TS]** OpenTS `toobigtofitunderbridge`: the flag only splits the image for depth sorting, and only on a vehicle with a turret, so it does nothing on the turretless Destroyer.
- **Units can't stop under a high bridge.** **[YR]** Phobos: "Technos are still not allowed to stop moving under the elevated bridge". ADR 0005 already drops this rule for tanks.
- **Low bridges block ships.** **[YR]** `[LOBRDG01]` and its siblings set `Land=Road` with `NoUseTileLandType=true` (line 29342). The cell reads as Road, and `[Road] Float=0%`, so **a low bridge is a wall across the water**. **[Inf]** When a low bridge is destroyed its overlay goes and the cell falls back to its tile's land type, which is Water, so the channel opens to ships. That is the reverse of a tank, which loses the crossing. Not checked in game.
- Who decides what the Bridge command does to ships is the separate ticket "How do ships treat bridges and the Bridge command?".

---

## 5. What reuses as-is, and what is new

Checked against `origin/main` at `a992e33`.

### Reuses as-is

- **The whole tick loop in `src/movement/index.ts`.** Turn in place at `ROT` (`startTrack`), RA1 tracks and track jumping (`followTrack`, `tracks.ts`), the head-to and midpoint reservation, `makeWay`, the occupancy pricing with `BlockagePathDelay`/`PathDelay`, ghosting after 10 s, stun, `moveTank`, the seeded tick order. The Ship locomotor has the same machinery (§1, §3).
- **The Rhino's numbers.** `Speed=6`, `ROT=5` match `RHINO` and `TOP_SPEED` exactly (§3), so a Destroyer race needs no new figures to start with.
- **The route search in `src/movement/route.ts`.** Travel-time A\*, the 8 steps, corner-cutting, the level rule (water is flat, and every Water cell in one body shares a level), the spot layers. It reads only `speed`, `level`, `ramp`, `blocked` and `deck`, so a grid with Float speeds drives ships with no change.
- **The grid import in `src/battlefield/grid.ts`.** The terrain byte → land type table, cliff-back Rock, overlay `Land=` overrides, the high-bridge deck layer and the bridge runs are all what a ship needs (§2, §4). Low bridges come through as `Land=Road`, which is 0% Float: a barrier with no extra code.
- **`findLanding`** already lands on the ground layer away from bridges, which for ships means open water.

### New

1. **A Float speed column.** `buildGrid` fills `speed` from `[Land] Track=` only (`track()` in `grid.ts`). A ship needs `Float=` instead. The smallest step is to read the column by SpeedType (`Float` for ships), producing a second `speed` array or a second grid. `editor.ts` and `main.ts` read `grid.speed` for "can a racer stand here", so they need the right array too. A change here needs `IMPORT_VERSION` bumped.
2. **The deck closed to ships.** `route.ts` hardcodes `DECK_SPEED = 1` (`[Road] Track=100%`). For Float it is `[Road] Float=0%`. Today a ship at water level never reaches a deck, because the deck sits 4 levels up and `climbable` refuses that. That keeps ships off by accident rather than by rule. Deriving the deck speed from the SpeedType's `[Road]` value makes it the rule Phobos enforces (§4).
3. **A destroyed low bridge opens water.** `destroyBridge` in `src/race/bridge.ts` sets a low bridge's cells to speed 0, which is right for tanks only. For ships it should restore the tile's own land type (Water, 100%), and repair should close it again. The route check that refuses a destroy which strands a racer also needs flipping: for ships it is the repair that can cut a route. This belongs to "How do ships treat bridges and the Bridge command?".
4. **Per-unit speed and turn figures.** `RHINO`, `TOP_SPEED` and `ROT_PER_TICK` are module constants, and `editorModel.ts` repeats the Rhino speed for its lap estimate. The Destroyer has the same numbers, so nothing changes yet. Other ships differ (`AEGIS` `Speed=4 ROT=1`, `HYD` `Speed=8 ROT=6`), so these become per-unit figures if a second ship type ever races. YAGNI until then.
5. **Shoreline strip.** No code. Courses and the editor have to expect that a Destroyer can't use shore sub-cells (Beach, §2), so waypoints and start grids go in open water.

### Deliberately not carried over

- **Acceleration and braking** (§3): skipped, as for tanks in ADR 0005.
- **"Can't stop under a bridge"**: skipped, as for tanks.
- **Wake and rocking**: drawing, for whichever ticket covers ship art and effects.

## Open questions

- **Track tables for Ship.** No source decodes Ship's own track tables. Driving a Destroyer in game and comparing its turns with a Rhino's would settle whether they match RA1's tables. "Does a Destroyer race on open water race well?" can check this by eye.
- **Does Ship read `Accelerates`?** OpenTS covers TS's Drive only. A vanilla Destroyer leaving a standstill in game would show it. This matters only if we ever want vanilla acceleration.
- **Destroyed low bridge.** Does the cell return to Water in game (§4)? This is worth an in-game check before the Bridge command relies on it.
