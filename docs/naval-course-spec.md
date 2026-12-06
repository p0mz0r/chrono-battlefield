# Naval course specification

Status: **accepted for implementation planning** ([Does the consolidated naval course spec make the mode ready to build?](https://github.com/p0mz0r/chrono-battlefield/issues/283)). It consolidates the closed decisions of [Naval game mode: race Allied Destroyers on water maps](https://github.com/p0mz0r/chrono-battlefield/issues/225). Each section names its source tickets; the history and reasoning live there. Terms are those of `GLOSSARY.md`.

Each section has **Requirements**, which are binding, and **Left to planning**, which lists implementation choices that are still free, constrained only by the requirements. No navigation algorithm, collision method or exact hull geometry has been chosen.

## 1. Course type and course file

Sources: [Where does the naval mode live, and how does the editor show it?](https://github.com/p0mz0r/chrono-battlefield/issues/259), [Which stock maps are naval, and does the support rule import them?](https://github.com/p0mz0r/chrono-battlefield/issues/256)

Requirements:

- Every course is a **land course** or a **naval course**. The course maker sets it in the editor (`Course: Land / Naval`), and it is saved in the course file. A missing field means land, so existing courses need no migration.
- A race uses one course type. Every tank or ship in it, bots included, drives that course's grid. Races never mix tanks and ships.
- A naval course races **ships** (Allied Destroyers). A rule written for tanks holds for ships unless this spec names an exception.
- Either course type can be laid on any imported battlefield, mixed maps such as Bay of Pigs included. The support rule and battlefield import are unchanged; all stock naval maps already import.
- Race setup: "Random course" draws from land and naval courses alike. The course list tags naval courses `· naval`.
- `!rhino` stays the join command, with no alias. Player-facing messages say "ship" where they would say "tank".
- Course obstacles and naval shipyards are part of the course file (sections 4 and 9).

## 2. Passability (the naval grid)

Sources: [How does RA2 move ships, and how far is that from our Track locomotion?](https://github.com/p0mz0r/chrono-battlefield/issues/257), [Which stock maps are naval, and does the support rule import them?](https://github.com/p0mz0r/chrono-battlefield/issues/256)

Requirements:

- A naval course's grid takes its speeds from the rules' `Float=` column: Water 100 %, while Beach and every land type are 0 %. Ships keep off the shoreline strip.
- High-bridge decks are closed to ships (Road is 0 % Float). The water under a high bridge stays open, so ships pass under.
- A low bridge is a wall across the water while intact. Destroyed, its cells are water.
- Course obstacles add their blocked cells to the grid (section 4).
- Ship movement uses the existing Track locomotion: `Speed=6`, `ROT=5` (the Rhino's figures), turn in place before rolling, RA1 tracks, seeded order and travel-time A\*. Acceleration is skipped, as it is for tanks.

Left to planning: how the Float layer sits beside the Track layer (the research names `findRoute`/`drivable` taking a structural grid as the seam); deck speed taken from the SpeedType's `[Road]` value instead of the hard-coded 1.

## 3. Ship art and effects art

Sources: [What Destroyer art does the stock install hold?](https://github.com/p0mz0r/chrono-battlefield/issues/258), [What naval chaos art does the stock install hold?](https://github.com/p0mz0r/chrono-battlefield/issues/268), [How does the real game draw the squid, wake, sinking and shipyard dock?](https://github.com/p0mz0r/chrono-battlefield/issues/269)

Requirements:

- All art and sound are read from the operator's stock install, as for the Rhino. Nothing is shipped.
- The ship is `dest.vxl`/`.hva`, a single turretless, house-coloured voxel, drawn through the hull-only voxel path (32 facings and a shadow).
- The ship has its own footprint, not the Rhino's, and is drawn at **reduced scale**: bigger than a Rhino but smaller than true scale (about 2.25 times a Rhino's length). The owner gave about 1.5 times as an example.
- The wake is the stock `WAKE1`, as the game draws it ([#298](https://github.com/p0mz0r/chrono-battlefield/issues/298), `docs/research/ship-wake-in-game.md`): a ripple dropped at the stern every 0.75 cells sailed, playing out where it lies, so the trail bends through turns. It is `conquer.mix`'s 15-frame `wake1.shp` (not the temperate theater MIX's) in `anim.pal`, at 75 %. *(The first white ring round the hull read as a selection ring and was removed.)*
- The giant squid uses `sqd.shp` (swim, punch) and the eight `sqdg` grab animations in the unit palette. The held ship rocks in code; there are no stock shake frames.
- The naval shipyard draws as a building (4×4 foundation). A squid appears at foundation offset (4,2), facing +x.
- Water hits replace craters: splash = `SplashList[min(dmg/35, 2)]` (`h2o_exp1`-`3`).
- A land vehicle that lands on water (Tesla tank, Desolator) sinks in place within about 1.5 s, with no drift, tilt or fade, leaving white-blue foam that fades over about 7 s, and plays `GenLargeWaterDie`.

Left to planning: the exact scale factor, tried on Tsunami; the ship's voice and move sounds (default: the Destroyer's own stock sound events, used where the Rhino's are).

## 4. Course obstacles

Sources: [Does a Destroyer race on open water race well?](https://github.com/p0mz0r/chrono-battlefield/issues/262), [Which placed obstacles shape naval courses, and what are their rules?](https://github.com/p0mz0r/chrono-battlefield/issues/281)

Requirements:

- The course maker places **course obstacles** in the editor, and they are saved in the course file. They belong to that course only: the imported battlefield is unchanged, and different courses on one battlefield can lay them out differently.
- Obstacles stay fixed for the whole race. No audience interaction changes them.
- Kinds: a few small island presets assembled from the current theater's shoreline and land tiles, the USS Arizona wreck on temperate battlefields only, and moored civilian boats (the stock Cruise Ship, Tug Boat and Coast Guard Boat in the neutral grey, turned to any of 8 facings) on any battlefield with water. No invented rocks, no ice floes, no dead tanker. *(Boats were added by the owner on [#289](https://github.com/p0mz0r/chrono-battlefield/issues/289): the install has no water rocks.)*
- Blocked cells match the real terrain: land and beach block, water stays open. The Arizona's 3×6 template blocks only its local cells `(0,3)`, `(1,3)` and `(2,3)`. A moored boat blocks the cells under its hull, a capsule measured from its model at the racing Destroyer's scale; it never moves and can't be hit.
- The battlefield's own scenery keeps its own terrain rules. Naval shipyards are hazards, not obstacles.

Left to planning: designing and visually checking the island presets per theater.

## 5. Bridges and the Bridge command

Sources: [How do ships treat bridges and the Bridge command?](https://github.com/p0mz0r/chrono-battlefield/issues/260), [How do ships use multiple lanes to overtake, and what occupancy rules apply?](https://github.com/p0mz0r/chrono-battlefield/issues/282)

Requirements:

- On a naval course, `!bridge B<n>` destroys an intact low bridge, which opens its channel, and repairs a destroyed one, which closes it. The 10 s bridge cooldown and the viewer cooldown are unchanged.
- Every race starts with every bridge intact. The ideal line, course progress and editor validation all use the intact map. A destroyed bridge is a shortcut that chat opens mid-race.
- Destroying a bridge only opens cells, so it is never refused on a naval course.
- Repair is refused with `route to finish lost` if any unfinished ship would lose its route to the finish under full-hull clearance (section 6).
- On repair, **every ship whose hull intersects the bridge strip** is moved to nearby water, at a placement that meets full-hull clearance and keeps its remaining route (section 8). Repair can never strand a ship or force an invalid placement. *(This widens the original rule, which talked of ships on the bridge's cells.)*
- High bridges are never in play on a naval course. The editor refuses them.
- The editor suggests each low bridge whose destruction shortens the ideal line, ordered by where the shortcut joins it. The course maker can still add or reorder bridges by hand. Bridgeless naval maps show no Bridge command.

## 6. Navigation, overtaking and hull clearance

Sources: [Does a Destroyer race on open water race well?](https://github.com/p0mz0r/chrono-battlefield/issues/262), [How do ships use multiple lanes to overtake, and what occupancy rules apply?](https://github.com/p0mz0r/chrono-battlefield/issues/282)

Requirements:

- **Own routes.** Ships choose their own routes through the ordered waypoints. Course makers shape the water with obstacles and waypoints and do not draw lanes. Forks remain available.
- **Spread and overtaking.** On open water ships spread out while keeping reasonably direct routes. They try to pass slower or stopped ships wherever there is room, boosted ships included. They can sail alongside one another and do not settle permanently onto one string.
- **Whole-hull clearance.** In ordinary sailing no hulls overlap visibly. Clearance covers the whole hull against ships, shores, islands, wrecks and all other impassable terrain, **throughout movement and turning**, not only at end positions.
- An aligned ship may use a narrow straight channel. Navigation rejects any bend the ship cannot take without clipping. Diagonal corner cutting never overrides hull clearance.
- Ship clearance comes on top of native terrain footprints, so a gap that a single cell could pass may be too narrow for a ship.
- **Single-ship gaps.** The first ship to reach the gap goes through and the other yields. Simultaneous arrivals are settled by the race's seeded order. A ship already inside keeps its place. Boost gives no right of way, and there is no ramming.
- Waiting, make-way and detouring still apply, subject to hull clearance and these merge rules. One-cell occupancy alone does not meet the requirement.
- **Ghosting.** A ship that has gone 10 s without entering a new cell visibly ghosts through other ships until its whole hull is clear, also past a stunned or squid-held blocker. This is the only exception to ship-on-ship overlap. Ghosting never passes through terrain.
- Non-lethal rule: every ship must always remain able to finish.

Left to planning: hull shape and size in cells, the routing and collision algorithms, and how spread is produced.

## 7. Starts, waypoints, progress and finish

Source: [How do ships use multiple lanes to overtake, and what occupancy rules apply?](https://github.com/p0mz0r/chrono-battlefield/issues/282)

Requirements:

- **Start grid.** All ten start positions must hold a ship clear of terrain and of each other. The editor rejects a cramped naval start grid, so ships never start overlapped or ghosting.
- **Waypoints** stay ordered and keep the 2.25-cell reach radius. Ships may converge near a waypoint, and course makers may use this to gather the field.
- **Course progress** is measured along the shared ideal line, separately from waypoint completion. A longer route earns no progress for distance sailed.
- **Finish.** A ship with every waypoint done finishes as soon as its **bow tip** touches the finish area and leaves the battlefield at once. This replaces centre-entry finishing for ships. The finish area itself is unchanged.

## 8. Chaos events and forced placements

Sources: [Which chaos events and interactions carry over to ships?](https://github.com/p0mz0r/chrono-battlefield/issues/261), [How do ships use multiple lanes to overtake, and what occupancy rules apply?](https://github.com/p0mz0r/chrono-battlefield/issues/282)

Requirements:

- **Forced placements.** Every move and landing (Move, Knockback slide, Pull, Chronosphere swap, shipyard squid release) uses the course's grid. It also requires the **whole hull, at its resulting heading,** to fit clear of terrain and other ships, and it must keep the ship's remaining route. An effect that allows a nearby landing takes the nearest valid placement. With none, the effect's existing refusal or retry rule applies.
- **Chronosphere swap:** both destinations must pass the full-hull placement check. *This supersedes the earlier ruling that the swap needs no guard because both centres are water.*
- **Unchanged rules and numbers:** Boost, Shield, Homing missile, V3 rocket, Nuke, Kirov airship (bombs hit water, ships slide back over water), Knockback, Pull, Chronosphere, and radiation on water. Only the effects art changes (section 3).
- **Tesla strike:** the Tesla tank chronoshifts onto the water beside its target, charges and fires as usual, then sinks instead of shifting out. The reward keeps its name and wording.
- **Desolator:** it drops onto the water, deploys, leaves its radiation and sinks.
- **Magnetron:** it stands on the land cell nearest its usual spot (on the ideal line behind its target). Its beam reaches whatever distance that is. The Pull is unchanged.
- **Naval shipyards and giant squids** replace war factories on naval courses. The course maker places Soviet naval shipyards on the water. Range, spawn interval, drone immunity, shield release and the Chronosphere hand-over follow the terror drone's rules. The squid holds the ship still and shakes it for `latch × (1 − speed)`, which is 4 s at current tuning, so it always costs what a drone costs. The chaos-options war-factory switch covers shipyards too.

## 9. Editor validation

Sources: [Where does the naval mode live, and how does the editor show it?](https://github.com/p0mz0r/chrono-battlefield/issues/259), [How do ships treat bridges and the Bridge command?](https://github.com/p0mz0r/chrono-battlefield/issues/260), [Which chaos events and interactions carry over to ships?](https://github.com/p0mz0r/chrono-battlefield/issues/261), [Which placed obstacles shape naval courses, and what are their rules?](https://github.com/p0mz0r/chrono-battlefield/issues/281), [How do ships use multiple lanes to overtake, and what occupancy rules apply?](https://github.com/p0mz0r/chrono-battlefield/issues/282)

Requirements:

- Switching the course type keeps every placed cell, re-runs the existing checks against the new grid, and lists the cells that no longer fit. Nothing is removed silently.
- On a naval course the editor tints the cells a ship cannot enter, obstacle cells included.
- Obstacles: placed on water only. They may not overlap the start grid, waypoints, finish area, bridges or naval shipyards.
- Naval shipyards: foundation and squid exit are checked against water.
- High bridges cannot be put in play (section 5).
- Incomplete layouts are allowed while editing. **Before export or a trial race**, the course must pass:
  - every start position fits a ship clear (section 7);
  - from every start position, a route through the ordered waypoints to the finish exists on the final obstacle-aware grid, with all bridges intact, under full-hull clearance **including turns**.

## 10. Acceptance conditions for the build

The build is done when all of these hold:

1. An existing land course loads and races unchanged, and its saved file is untouched (no type field is required).
2. A naval course can be made in the editor on Tsunami (bridgeless) and on a map with low bridges, then exported, reloaded and raced with ten ships, bots included.
3. No ship enters land, beach, a high-bridge deck, an intact low bridge or an obstacle's blocked cells. Ships pass under high bridges.
4. In ordinary sailing, hulls never visibly overlap one another or terrain, during turns as well. The only overlap is ghosting after 10 s stuck, and it is visible.
5. On open water, ships visibly spread out and overtake slower or stopped ships. A single-ship gap lets one ship through at a time, in arrival order.
6. A ship finishes when its bow tip touches the finish area. Standings follow ideal-line progress.
7. Every chaos event in section 8 runs on a naval course with the stated behavior. No effect leaves a ship overlapping or unable to finish. The Tesla tank and Desolator sink. The Magnetron stands on land. Squids hold ships for the drone's time cost.
8. `!bridge` opens and closes low-bridge channels. Repair is refused when it would cut a ship's route, and it relocates every ship whose hull intersects the strip.
9. The editor rejects (before export or trial) a cramped start grid, an unreachable or un-negotiable route, misplaced obstacles and shipyards, and high bridges in play.
10. Nothing stock is shipped: all ship, squid, shipyard, splash and island art is read from the install.
