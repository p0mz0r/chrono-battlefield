# Destroyer race on Tsunami (throwaway)

Question: do open-water racing, corners and traffic work with the existing race rules, or must naval courses add more shape?

This is the artifact for [Does a Destroyer race on open water race well?](https://github.com/p0mz0r/chrono-battlefield/issues/262), on the [naval game mode map](https://github.com/p0mz0r/chrono-battlefield/issues/225). The prototype is retained on `prototype/naval-race-water`, never merged. **The human verdict is pending.**

## Run and compare

With `RA2_DIR` pointing at a combined RA2 + Yuri's Revenge install, run `npx vite --host 127.0.0.1 --port 5178 --strictPort` and open <http://127.0.0.1:5178/src/race/naval-prototype.html>.

1. Watch **Open water** with seed 7 at 1×. Switch the ideal line off to judge the hulls; use Whole battlefield to see the course.
2. Select **Forced turns**. Watch the field converge at the waypoint circles and change order through corners.
3. Select **Island channel**. Watch the field file through the islands, including waiting, detours and ghosting if needed.
4. Restart with another seed. Pause to inspect hull overlap. Decide whether existing occupancy rules suffice and whether course makers need additional constraints beyond existing waypoints and terrain.

## What this actually exercises

- The existing [race engine](../../src/race/race.ts), [course tracing](../../src/race/course.ts), and [RA2 cell locomotion](../../src/movement/index.ts); no replacement simulation.
- The stock `Tsunami.mmx` battlefield, imported with the existing [battlefield importer](../../src/battlefield/import.ts).
- A private water-only speed grid: `Water=1`, every other land type closed, low bridges closed, decks disabled. Original blockers remain. Assertions reject overlapping start cells, unreachable starts and a ship occupying non-water or a deck.
- Ten stock `dest.vxl` / `dest.hva` hulls drawn through the existing voxel renderer with stock house-colour palettes, at 122 px (about 2.25 times the Rhino's footprint). No assets are copied out of the install.
- Existing bot handicaps, course progress, waypoint reach, finish area, cell reservations, detours and ghosting. Audience interactions and bot weapons/shields are disabled to isolate racing. A white wake ring is a sketch.
- Three fixed courses, snapped to nearby water cells. Open water is 61 cells; forced turns is 82 cells; island channel is 165 cells. Seeds and restart make comparisons repeatable within this source revision.

## Observations, not a verdict

At seed 7, open water reached results at 25.4 s, with the first ship finishing at 18.2 s. Forced turns reached results at 36.4 s, first ship at 27.5 s. Island channel reached results at 65.0 s, first ship at 55.5 s. None needed ghosting. The existing last-ship rule ends the race once nine ships have finished; the tenth being unfinished in results is expected.

Verification: TypeScript and the focused lint check passed. Headless Chromium ran all three courses to results with no browser errors and no failed water assertions; pause held the simulation frame fixed. Screenshot inspection confirmed stock hulls, house colours, line/waypoint markers and standings. This is one seed, not proof against every traffic jam.

Hull art overlaps visibly in the packed start grid: occupancy remains one cell per ship, despite the larger hull. Whether that is acceptable needs human review. This prototype does not introduce ramming or a larger collision footprint.

## Limits

The Canvas 2D viewer uses the real terrain and object art but has no production depth occlusion, animated water, frame interpolation, sound or chaos effects. It follows the leading unfinished ship or shows the whole battlefield. This is a question about racing rules and course shape, not a production rendering or frame-rate benchmark. Shipyards, bridge commands, course editing and course-file migrations remain outside this prototype.

Sources: [prototype source](../../src/race/naval-prototype.ts), [prototype page](../../src/race/naval-prototype.html), [locomotion decision](../adr/0005-ra2-cell-locomotion.md), and the closed research/decision tickets linked from the map. All measurements above are local observations using the owner's stock install, not claims about the original RA2 engine.
