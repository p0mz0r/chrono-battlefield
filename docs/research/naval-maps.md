# Which stock maps are naval, and does the support rule import them?

Research for [#256](https://github.com/p0mz0r/chrono-battlefield/issues/256), part of the map in [#225](https://github.com/p0mz0r/chrono-battlefield/issues/225) (Naval game mode: race Allied Destroyers on water maps). Researched 2026-11-30.

Tags: **[Install]** measured on the owner's RA2 + YR install (`RA2_DIR`) by running `importBattlefield` (`src/battlefield/import.ts`) on each map and walking the grid it returns. **[V]** read in the source named next to it. **[Inf]** my inference.

## Answer

1. **Every stock water map imports today.** The support rule accepted all 53 Westwood packages in the install root (`*.mmx`, `*.yro`) and 191 of the 192 Westwood-authored `.map` files in `Maps\Yuri's Revenge` (RA2's `xmp*` maps, the `x*` copies, the CnCNet edits). The one refusal is CnCNet's `DeepFrze.map` copy (`GTGCANA`, a type stock rules don't list), a map with no water anyway; the stock `DeepFrze.yro` passes. Nothing in the rule looks at water. **[Install]**
2. **About 30 stock maps are mostly water and hold it in one connected sea.** The best race candidates: Bay of Pigs, Alaskan Oil Spill, Twin Peaks, Yuri's Plot, Frostbite, Killer Instinct, Breakaway, Tsunami, Isle of War, Depth Charge, Face Down, Meat Grinder, Valley of Gems, Powder Keg, Death Trap, South Pacific, No Rest for the Wicked. Each has 34–64 % of its playable area as open water, 90–100 % of it in one 8-connected body, 150–250 cells across. Table in §1. **[Install]**
3. **Few bridges cross the main sea.** Of the top candidates, only Bay of Pigs (2), Frostbite (4), Meat Grinder (4), Twin Peaks (2), Isle of War (1), No Rest for the Wicked (16) and Streets of Gold (8) have high bridges over their main sea; ships pass under those. Low bridges are road (`Land=Road`, `Float=0%`) and wall a channel off: they split Islands on the Land, Oceanside, Lost Lake, Bering Strait, Arctic Circle, Siberian Wastes and Wild Animal Park into several bodies. Tsunami, Depth Charge, Alaskan Oil Spill, Breakaway, Valley of Gems, Powder Keg and Death Trap have no bridges at all. **[Install] [V]**
4. **What breaks is the grid, not the import.** `buildGrid` fills `speed` from `Track=` only, and rulesmd gives `Water` and `Beach` `Track=0%`, so every water cell is impassable. The editor then refuses any start, waypoint or fork on water ("Start 1 is not drivable."), routing finds no path, and the finish area is empty. A destroyer needs a second speed layer from `Float=` (Water 100 %, Beach and every land type 0 %) with no high-bridge deck. §3. **[V]**
5. **"Naval" in the map list is a CnCNet game-mode tag, not a map property.** The CnCNet client's `INI\MPMaps.ini` tags 8 Westwood maps `Naval War`: Depth Charge, Alaskan Oil Spill, Bering Strait, Hammer and Sickle, Arctic Circle, Siberian Wastes, May Day, Wild Animal Park (plus the custom `6_crushed_ice`). Several of them (Arctic Circle, Wild Animal Park, May Day) split into small bodies and race worse than untagged maps like Tsunami. **[Install]**

## 1. Candidate maps

Measured over the playable area (`[Map] LocalSize`) only. *Water* is cells whose land type is `Water` (the TMP terrain byte 9), not blocked by a tree, rock or building, and not under a low bridge: the cells a `Float` unit can enter. `Beach` (shoreline, byte 10) is left out because `Float=0%` there. *Main body* is the largest 8-connected run of water. *Span* is its longest shortest-path length in 8-way steps (double BFS), a rough upper bound on a lap. *Bridges* counts bridge runs that touch the main body. **[Install]**

| Map | File | Theater | Water | Main body (share of water) | Span | High / low bridges on it | Naval War tag |
|---|---|---|---|---|---|---|---|
| Bay of Pigs (2-6) | `BayOPigs.mmx`, `xbayopigs.map` | Urban | 64 % | 20 814 (100 %) | 254 | 2 / 0 | |
| Alaskan Oil Spill | `xmp21s2.map` | Snow | 64 % | 9 982 (100 %) | 175 | 0 / 0 | yes |
| Twin Peaks | `2peaks.map` | Temperate | 62 % | 8 493 (100 %) | 164 | 2 / 0 | |
| Yuri's Plot (2-3) | `YuriPlot.mmx`, `xyuriplot.map` | Temperate | 60 % | 11 450 (90 %) | 204 | 0 / 0 (6 high, none on the sea) | |
| Frostbite | `frstbite.map` | Snow | 60 % | 9 913 (100 %) | 180 | 4 / 0 | |
| Killer Instinct (2-3) | `Killer.mmx`, `xkiller.map` | Temperate | 59 % | 9 148 (100 %) | 174 | 0 / 3 | |
| Breakaway (2-3) | `Break.mmx`, `xbreak.map` | Snow | 59 % | 8 932 (100 %) | 172 | 0 / 0 | |
| Tsunami (2-4) | `Tsunami.mmx`, `xtsunami.map` | Temperate | 57 % | 8 964 (100 %) | 176 | 0 / 0 | |
| Isle of War | `xmp02t2.map` | Temperate | 56 % | 9 034 (100 %) | 177 | 1 / 0 | |
| Depth Charge | `xmp10s4.map` | Snow | 56 % | 6 325 (100 %) | 148 | 0 / 0 | yes |
| Face Down | `facedown.map` | Snow | 55 % | 7 864 (100 %) | 167 | 0 / 0 | |
| Canyon Fodder | `xmp09t3.map` | Temperate | 54 % | 6 225 (100 %) | 151 | 0 / 0 (6 high, none on the sea) | |
| Meat Grinder (2) | `Grinder.mmx`, `xgrinder.map` | Temperate | 53 % | 8 225 (100 %) | 175 | 4 / 0 | |
| Islands on the Land | `IsleLand.yro` | Temperate | 53 % | 4 868 (70 %), 4 bodies | 246 | 0 / 5 | |
| Official Tournament Map B | `xtn04t2.map` | Temperate | 50 % | 6 388 (99 %) | 152 | 0 / 2 | |
| The Spirit of Mojo One | `MojoSprt.yro` | Snow | 49 % | 5 045 (100 %) | 134 | 0 / 0 | |
| Valley of Gems (2-4) | `Valley.mmx`, `xvalley.map` | Temperate | 47 % | 9 055 (100 %) | 194 | 0 / 0 | |
| South Pacific | `xmp01t4.map` | Temperate | 45 % | 7 194 (99 %) | 178 | 0 / 0 | |
| Oceanside (2-4) | `Oceansid.mmx` | Urban | 45 % | 2 085 (32 %), 6 bodies | 64 | 0 / 2 | |
| Bering Strait | `xmp26s6.map` | Snow | 44 % | 4 517 (50 %), 4 bodies | 125 | 0 / 4 | yes |
| Powder Keg (2-8) | `PowdrKeg.mmx`, `xpowdrkeg.map` | Urban | 44 % | 11 063 (100 %) | 223 | 0 / 0 | |
| Official Tournament Map A | `xtn01t2.map` | Temperate | 43 % | 4 017 (100 %) | 137 | 0 / 0 | |
| Death Trap (2-8) | `Death.mmx`, `xdeath.map` | Temperate | 42 % | 12 089 (100 %) | 238 | 0 / 0 | |
| A Path Beyond II | `xmp27t8.map` | Temperate | 42 % | 10 069 (80 %) | 244 | 0 / 0 | |
| Roundhouse Kick (2-4) | `Round.mmx`, `xround.map` | Snow | 39 % | 3 410 (100 %) | 116 | 0 / 0 | |
| Sea of Isolation (2-4) | `SeaofIso.mmx`, `xseaofiso.map` | Temperate | 38 % | 4 173 (100 %) | 126 | 1 / 0 | |
| Little Piece of Dune | `pcofdune.map` | Desert | 38 % | 2 303 (99 %) | 151 | 0 / 0 | |
| No Rest for the Wicked | `xnorest.map` | Temperate | 34 % | 5 762 (100 %) | 178 | 16 / 0 | |
| Lost Lake (2-4) | `Lostlake.mmx` | Temperate | 34 % | 1 276 (23 %), 5 bodies | 46 | 0 / 2 | |
| Isle of Oades | `isleofoades.map` | Temperate | 33 % | 4 692 (100 %) | 167 | 0 / 0 | |
| Hammer and Sickle | `xmp23t4.map` | Temperate | 32 % | 3 278 (60 %), 2 bodies | 104 | 2 / 1 | yes |
| Lake Blitzen | `xmp12s4.map` | Snow | 32 % | 3 271 (71 %) | 66 | 0 / 1 | |
| Arctic Circle | `xmp22s8.map` | Snow | 30 % | 1 504 (24 %), 7 bodies | 61 | 0 / 4 | yes |
| Invasion Confirmed (2-4) | `invasion.mmx` | Urban | 26 % | 2 791 (100 %) | 65 | 0 / 0 | |
| Streets of Gold (2-6) | `GoldSt.mmx` | Urban | 25 % | 3 605 (100 %) | 101 | 8 / 0 | |
| Siberian Wastes | `xmp30s6.map` | Snow | 24 % | 2 362 (47 %), 5 bodies | 121 | 0 / 1 | yes |
| May Day | `xmp31s2.map` | Snow | 23 % | 1 571 (77 %), 3 bodies | 82 | 0 / 2 | yes |
| Wild Animal Park | `xmp20t6.map` | Temperate | 21 % | 1 741 (24 %), 15 bodies | 88 | 0 / 4 | yes |

Notes:
- Map names come from the `NAME:WEEKnn` labels in each package's `.pkt`, resolved in `ra2md.csf` (`langmd.mix`), and from `Description=` in the CnCNet client's `INI\MPMaps.ini` for the `.map` files. **[Install]**
- The `.mmx`/`.yro` package and its CnCNet `x*.map` copy measure the same (Tsunami 56.6 % both, Bay of Pigs 63.8 % both), so they are the same map. `*mw`/`*du` variants (Megawealth, Land Rush) match their base map and are left out. **[Install]**
- No Lunar map has any water, and the Desert ones barely do, except Little Piece of Dune. **[Install]**
- The two renders checked against the numbers (`XTsunami.png`, `XMP10S4.png`) show what the table says: islands in one open sea, no bridges. **[Install]**
- The grid spans the whole map, not just `LocalSize`: nothing in `src/` reads `localSize` except `mapFile.ts`. Water outside the playable area is in the grid too, so a course could stray off screen there, as on land. **[V]**

## 2. Support rule

`importBattlefield` refuses a map only for an unknown theater, tile art missing in the theater, missing art for an overlay, tree or building, or a type stock rules don't list ([import.ts](../../src/battlefield/import.ts), `reasons`). Water tiles, shore tiles and water-bound buildings are ordinary tiles and objects with art in every theater that has them, so a water map passes like any other. The only warnings the candidates raise are the usual "dropped N units" and ignored rule overrides. **[V] [Install]**

## 3. What breaks for a destroyer race

- **Every water cell is impassable.** `buildGrid` sets `speed[i]` to the cell's land type's `Track=` ([grid.ts](../../src/battlefield/grid.ts), `track()`), and the `CellGrid` in `route.ts` documents `speed` as the ground `Track=` fraction. rulesmd (`expandmd01.mix`) **[V]**:

  | Land type | `Track=` | `Float=` |
  |---|---|---|
  | `[Water]` (L30234) | 0 % | 100 % |
  | `[Beach]` (L30289) | 0 % | 0 % (`FloatBeach=100%`) |
  | `[Road]`, `[Clear]`, `[Rough]`, `[Rock]`, `[Tiberium]`, `[Ice]`, `[Railroad]`, `[Tunnel]`, `[Weeds]`, `[Wall]` | 0–100 % | 0 % |

  `[DEST]` (L7075) is `SpeedType=Float`, `MovementZone=Water`, `Naval=yes`, Ship locomotor `{2BEA74E1-…}`, `Speed=6`, `ROT=5`, the same `Speed`/`ROT` as `[HTNK]` (L7683). So a destroyer moves on `Water` cells only, at full speed, and not on beach. **[V]**
- **Editor and race refuse water.** `drivable()` ([route.ts](../../src/movement/route.ts)) is `speed > 0 && !blocked`. The editor model uses it for starts, waypoints, forks and war-factory doors ([editorModel.ts](../../src/race/editorModel.ts) L30–L106), and the finish area uses it too ([course.ts](../../src/race/course.ts) L170). On a water map every one of those checks fails on the sea. **[V]**
- **The seam is the speed array.** `findRoute`, `stepTo` and `drivable` read a structural `CellGrid` (`speed`, `level`, `ramp`, `blocked`, `deck`, `bridge`). A grid whose `speed` is `Float=` instead of `Track=` and whose `deck` is all -1 would route ships with no change to movement **[Inf]**. Everything else that would change for ships (no Rhino-specific `TOP_SPEED`, no ramps on water) is for the mode's design, not the import.
- **Bridges for ships.** `buildGrid` leaves a high bridge's ground land alone (it only sets `deck`), so the water under a high bridge stays `Water` and a Float grid passes under it. A low bridge's overlay sets `Land=Road` (`[LOBRDG01]` L29342), `Float=0%`, so it blocks ships, as it does in RA2 **[V] [Inf for the game]**. Destroying a low bridge in a naval race would open a channel; that is a design question for the map.
- **Cliff-back Rock applies to water too.** With `CliffBackImpassability=2` (rulesmd L409), `buildGrid` turns `Water` and `Beach` cells to `Rock` behind a cliff 4+ levels high. The water figures above already exclude those cells. **[V]**

## Method and gaps

- A throwaway probe (`src/zz_naval.test.ts`, not committed) ran `importBattlefield` on the 53 root packages and every `.map` that `MPMaps.ini` credits to Westwood (245 maps), then counted water and flood-filled it on the returned `CellGrid`. Playable area: a cell (x, y) is inside `LocalSize` (L, T, W, H) when `dx = x − y + Size.Width − 1` and `dy = x + y − Size.Width − 1` satisfy `2L ≤ dx < 2(L+W)` and `2T ≤ dy < 2(T+H)`; on every map that gives exactly 2·W·H cells. **[Install]**
- Connectivity is 8-way and ignores RA2's corner-cutting rule ([ra2-corner-cutting.md](ra2-corner-cutting.md)) and channel width, so a one-cell gap counts as connected. A narrow strait could still be too tight for ships to pass each other. **[Inf]**
- Bridge counts are 4-connected runs of bridge overlay, as `buildGrid` makes them; "on the main body" means a bridge cell is in or next to it.
- Not checked in the game: that destroyers pass under high bridges and are stopped by low ones.

## Sources

- Install, read through the repo's readers: `rulesmd.ini` (`expandmd01.mix`), `ra2md.csf` (`langmd.mix`), the 53 root `*.mmx`/`*.yro` and their `.pkt`, `Maps\Yuri's Revenge\*.map` and `*.png` renders, the CnCNet client's `INI\MPMaps.ini`.
- Repo: `src/battlefield/import.ts`, `src/battlefield/grid.ts`, `src/movement/route.ts`, `src/race/editorModel.ts`, `src/race/course.ts`, `src/ra2/map/mapFile.ts`; [supported-battlefields.md](supported-battlefields.md) for the support rule.
