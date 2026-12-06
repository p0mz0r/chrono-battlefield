# Ships keep capsule hulls clear, routing over cells and headings

Ships on a naval course ([#287](https://github.com/p0mz0r/chrono-battlefield/issues/287), [spec §6, §7 and §9](../naval-course-spec.md)) keep ADR 0005's cell locomotion, with the same tracks, turns in place and seeded order, but their hulls must stay clear of land and of each other the whole time, turns included. A ship's hull is a **capsule** sized from the drawn Destroyer: 1.8 cells long (`SHIP_FOOTPRINT_PX` at 60 px a cell along the hull) and 0.8 wide (`dest.vxl`'s bounds are 0.45 as wide as long). It is checked as circles sampled down the keel against land cell squares and against the other capsules.

- **Routing** searches cells × 8 headings. Each step turns in place first, priced at its frames, and counts only if every turn sample (1/32 turn apart) and the hull at the start, middle and end of the step clear land. A tight bend has no such step, so the ship can't take it, and a narrow straight channel is fine. The heuristic is a tank's exact travel time to the goal (a backward Dijkstra, cached per grid and goal until passability changes), weighted 1.5, so routes are at most that much longer than optimal. A cell with water two cells every way round skips the hull checks.
- **On the move**, a curved track is taken only if the hull clears land all along it. Otherwise the ship steps straight and turns in place, which routing has already checked. Track jumping is off for ships.
- **Claims:** a ship claims its hull where it stands and along the rest of its track, plus the turn it is waiting to make. A ship may not start a track or turn into another ship's claim, and is never stopped mid-track by a ship that set off after it. The first ship into a gap holds it, and ties go by the seeded tick order. A ship that is waiting on its own turn isn't asked to make way; only an idle or jammed one is.
- **Ghosting** and the bow-tip finish work on the hull: a ghost is cleared once its hull overlaps no other ship, and a ship finishes when its bow tip's cell is in the finish area.
- **The editor**, on a naval course, checks every start's hull at its start facing and runs the hull route from each start through the waypoints, forks and finish, with every bridge intact.

## Considered Options

- **Cell occupancy with a bigger footprint (2×2 or 3×1 cells)**: reuses the reservation code, but a footprint can't turn, and diagonal hulls don't fit a cell block. The spec says one-cell occupancy doesn't meet the requirement.
- **Rectangle (OBB) hulls**: a truer bow, but an exact rectangle-against-squares test and a swept test for turns cost more code. A capsule's rounded ends err a little wide.
- **Turn feasibility only at the end of each step (cell-only A\*)**: cheaper, but it misses or invents routes that depend on the heading a ship arrives with, and editor validation must be exact enough to protect the non-lethal floor.
- **Continuous steering (no cells)**: most ship-like, but it would replace ADR 0005's locomotion, which the spec keeps for ships.
