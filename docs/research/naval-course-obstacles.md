# Stock water obstacles for naval courses

Research for [Which placed obstacles shape naval courses, and what are their rules?](https://github.com/p0mz0r/chrono-battlefield/issues/281), 2026-12-03. Planning evidence only; no obstacle implementation or approved asset catalog.

## Findings

The stock install supplies a usable **USS Arizona wreck terrain template** in the temperate theater. Small islands can use the game's shoreline and land tiles, but this investigation found no standalone island terrain-object type. Island presets would be new assemblies of stock tiles; their layouts, seamless edges and footprints still need design and visual proof. Do not equate an assembly proposal with an already supplied stock island asset. [S1–S3]

| Candidate | Primary evidence | Availability and native footprint |
| --- | --- | --- |
| USS Arizona wreck | `temperatmd.ini [TileSet0081]`: `SetName=RA2 uss arizona`, `FileName=ariz`, `TilesInSet=1`; `ariz01.tem` TMP | Temperate. Complete 3×6 template with all 18 subtiles present. Fifteen cells are Water (terrain byte 9); local `(0,3)`, `(1,3)`, `(2,3)` are Clear (byte 13). Only that three-cell row naturally blocks Float movement; the template rectangle is not its blocking footprint. [S1,S2,S4] |
| Small island assembly | `TileSet0012`, `FileName=Shore`, `TilesInSet=42`, plus ordinary land tiles | Shore templates exist in temperate, snow, urban, newurban and desert; lunar declares zero shore/water templates. An island is a composition, not a single object ID or uniform rectangle. Beach and land cells block ships; Water cells remain navigable. A concrete preset must specify its constituent template subtiles and footprint. [S1,S2,S4] |
| Dead oil tanker | Theater INIs `[TileSet0027]`, `SetName=Dead Oil Tanker` | All six declare `FileName=blank`, `TilesInSet=0`: an unused name, not an available stock wreck. [S1] |
| Ice floes `ICE01`–`ICE05` | `rulesmd.ini`: `Name=Ice Floe`, `Immune=yes`, `WaterBound=yes`; `artmd.ini`: `Theater=yes`, foundations respectively `2x2`, `1x2`, `2x1`, `1x1`, `1x1` | All six correctly mounted theaters lack their required `ice01`–`ice05` theater-art files. Defined types are not usable installed art. No blocking-footprint conclusion should be drawn from these unavailable leftovers. [S3] |
| Sand/clear rocks | `rulesmd.ini [SROCK01]`–`[SROCK05]`, `[TROCK01]`–`[TROCK05]`: `Name=Sand Rock` / `Clear Rock`, `Land=Rock`, `IsARock=true` | These are overlays, not evidence of water-native rocks; they do not meet the requested native-water criterion merely because they could be drawn over water. [S3] |

`ariz01.des` also exists in the desert mount, but `desertmd.ini [TileSet0081]` has `TilesInSet=0`; it is not natively registered as a selectable desert template. Snow, urban, newurban and lunar mounts lack the corresponding Arizona file. Do not offer the wreck outside temperate merely because a residual desert file exists. [S1,S2]

Stock `rulesmd.ini` has `Float=100%` on Water and `Float=0%` on both Clear and Beach. This supports preserving the wreck's three blocked cells and deriving an island preset's blocked cells from its actual non-water terrain. Blocking the wreck's whole 3×6 would be a deliberate departure from the native footprint. [S4]

A scan of `WaterBound=yes` rules entries found the three shipyards, Golden Gate bridge sections (`CASANF04`, `CASANF09`–`CASANF14`), and the unavailable ice floes. It did not find a generic shipwreck building or terrain-object type. Shipyards and bridge pieces have separate course meanings, so this does not recommend them as generic obstacles. This is a registry result, not proof no unnamed visual fragment exists anywhere in the archives. [S3]

## Installation map examples

Loose maps in this install use complete Arizona templates: `Maps/Yuri's Revenge/pirate.map` has subtiles 0–17 at north cell `(114,106)`; `2_emerald_island.map` has two templates, one beginning `(79,41)`. These verify real map encoding of the complete template. The provenance of these loose maps was not established: they are install examples, not evidence those maps shipped with Westwood. [S5]

## Fit with the existing importer and editor

- Terrain templates already enter the battlefield through `IsoMapPack`, theater slot resolution and TMP subtiles: [`tileLookup`](../../src/battlefield/terrain.ts), [`buildTileSlots`](../../src/ra2/theater.ts), [`buildGrid`](../../src/battlefield/grid.ts). Arizona is terrain, not a SHP building or `[Terrain]` object. The importer already understands byte 9 as Water and byte 13 as Clear. Course-local stamps do not exist yet. [S6]
- Terrain objects currently block their anchor cell; structures block their art foundation rectangle. These existing rules must not be used to guess an island's or terrain-template wreck's footprint. [`buildGrid`](../../src/battlefield/grid.ts). [S6]
- Factories are saved in the course file; `loadCourse` overlays blocked foundation cells on a copied blocker array, then traces ordered waypoints and forks. This supplies an existing course-local blocker ownership pattern, but does not place terrain art. [`course.ts`](../../src/race/course.ts). [S6]
- Factory validation checks map fit, overlap, clear drivable ground, bridges, flatness, start cells, finish area and a clear east-side door. It does **not** explicitly reserve waypoint cells. [`factoryErrors`](../../src/race/editorModel.ts). [S6]
- `inspectCourse` uses the loader's traced course, then checks each start can reach the first waypoint/finish; that extra start check currently uses the original grid, not the factory-overlaid grid. Any requirement that every start reach the course around placed obstacles needs to use the final course grid. [`inspectCourse`](../../src/race/editorModel.ts). [S6]
- The editor allows invalid drafts and shows errors. Save, Save as, Download course file and Simulate are disabled while errors exist (`editor.ts:170`); the save handler also rechecks inspection (`editor.ts:315`). These gates are reusable behavior. [S6]

## Primary sources and method

- **S1:** Owner's stock `RA2_DIR` install, theater INIs `temperatmd.ini`, `snowmd.ini`, `urbanmd.ini`, `urbannmd.ini`, `desertmd.ini`, `lunarmd.ini`, selected sections listed above. Loaded from the three stock archives using the repo's [`mountTheater`](../../src/ra2/mount.ts), excluding CnCNet rules archives.
- **S2:** Actual installed TMP files `ariz01.tem`, `ariz01.des`, and `shore01`–`shore42` in their theater extensions. Parsed via [`TmpFile`](../../src/ra2/tmp/TmpFile.ts); checked dimensions, present subtiles and terrain bytes. No stock binary was copied into the repo.
- **S3:** Installed `rulesmd.ini` type registries and named sections, `artmd.ini` named sections, plus archive existence checks in each theater mount. Art availability checks used the required theater extension, not a cross-theater fallback.
- **S4:** Installed `rulesmd.ini [Water]`, `[Clear]`, `[Beach]`, key `Float`; terrain-byte mapping cross-checked against the current [`grid.ts`](../../src/battlefield/grid.ts).
- **S5:** Owner's loose map files named above; decoded via [`loadMap`](../../src/ra2/mount.ts) and theater slot resolution.
- **S6:** Repository source at commit `b58662e` (the prototype branch inspected during this research); editor checks are in `src/race/editorModel.ts:10`, `:90`; factory blocked-grid overlay in `src/race/course.ts:118`, `:160`; editor gate in `src/race/editor.ts:170`, `:315`.

Five temporary install probes passed (registry scans, six-theater file checks, TMP parsing, loose-map occurrences and native speed columns); probes were removed afterwards. The research is an archive/data inspection, not a real-game ship collision test or visual approval. No island preset was assembled, no obstacle palette was implemented, and no stock assets were redistributed.
