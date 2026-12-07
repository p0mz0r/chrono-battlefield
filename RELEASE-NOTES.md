# Rhino Race release notes

What's new for operators in each release, newest first. A PR with a change operators notice adds a line under
Unreleased, in their words (see `docs/agents/release-notes.md`). The update box in `rhino-race.exe` and the GitHub
release page show these sections.

## Unreleased

## 0.4.1

- **Overview camera:** dragging now scrolls the way Red Alert 2 does: hold a mouse button and move away from where you pressed, and the view runs that way, faster the further you go, and it stops at the map edge as the game does. To drag the map with the cursor as before, tick grab drag under Overview camera in race setup.

## 0.4.0

- **Logo:** first-run setup opens with a branded welcome, and the Windows launcher now carries the Rhino Race icon.

- **Channel-point rewards:** setup's Twitch login step (Streamer.bot step with Streamer.bot) now lists the Magnetron and Tesla strike rewards with their cost, which you change there; Twitch's dashboard can't edit rewards an app made. With Twitch direct you can also create a missing reward or delete one, its waiting redemptions refunded first. **Streamer.bot operators: re-import the Rhino Race settle action** from setup's Streamer.bot step for cost changes to work; the old one ignores them.
- **Tesla strike and Magnetron with Streamer.bot:** the reward is now paused on Twitch during its 30 s global cooldown, as with Twitch direct, instead of refunding redemptions made during it, once you re-import the Rhino Race settle action from setup's Streamer.bot step; with the old one, they are still refunded.

- Shielded tanks now turn dark like RA2's Iron Curtain instead of showing a cyan ring, including while boosted.
- **Boost:** A racer's bare !boost or Twitch extension Boost button now boosts their own tank while it is still racing. Once they finish, Boost picks a random tank again; naming a tank and viewer cooldowns work as before.
- Bridges in play now show their B1, B2 and later command labels beside them, including while destroyed. Bridge commands now send a Crazy Ivan to plant a ticking bomb on a repair hut or an Engineer into a repair hut; tanks caught in the blast return to their entry end.
- **Naval courses:** A course can now be land or naval. A naval course is raced on water only, under high bridges but never across beach, land or an intact low bridge. Race setup tags naval courses "· naval", Random course picks from both kinds, and the Twitch extension says "ship" on a naval course. Ships are Allied Destroyers in the racers' colours, at a reduced scale, leave the game's own foam wake along the path they sail, and use the Destroyer's own voice and gun sounds. Ships keep their whole hull clear of shores and each other, take narrow gaps one at a time, and finish as soon as their bow touches the finish. On open water each ship sails its own line, so the field spreads out and ships pass slower or stopped ones. The editor refuses a naval course whose start cells are too cramped for ten ships or whose route a ship can't turn through. Course makers can lay islands, moored civilian boats (cruise ship, tug, coast guard boat) and, on temperate maps, the USS Arizona wreck on the water of a naval course to shape it; they are saved with the course, stay put all race, and ships sail round them. Chaos events work on naval courses: a Chronosphere swap, knockback or Magnetron pull lands a ship only where its whole hull fits clear of shore and the other ships, and a swap with nowhere to fit is refunded (a cheer tries again). Kirov bombs splash on the water, the Magnetron stands on the nearest land, the Tesla tank sinks after it fires and the Desolator after it leaves its radiation, each leaving foam. On a naval course, !bridge blows a low bridge open as a shortcut channel and an Engineer closes it again, moving any ship on it to nearby water; a repair that would cut a ship off from the finish is refused. The editor suggests the low bridges that shorten the course and refuses high bridges, which ships sail under. In place of war factories, course makers place Soviet naval shipyards on the water of a naval course; they send giant squids that grab a ship in range and hold it still, rocking, for 4 s, which costs it what a terror drone costs a tank. Shields, drone immunity and race setup's "war factories & naval shipyards" switch work on them as on war factories.

- **Naval courses to race:** 5 new naval courses in race setup, each on a different Westwood map, from a short sprint under a high bridge to two laps round islands, a forked run past the USS Arizona wreck, a gauntlet of naval shipyards and moored boats, and a ring with a low bridge chat can blow open. They arrive in your courses folder with the update.

## 0.3.1

- **Courses:** 10 new courses in race setup, from short sprints to courses of several laps, with forks, war factories and bridges to destroy, on Westwood's maps and on five custom maps that come with their courses. They arrive in your courses folder with the update.

## 0.3.0

- **Courses with updates:** new courses in a release now arrive in your courses folder with the update, without downloading the zip again. When a release changes a course you already have, race setup lists it and asks: ticked ones replace your file, which is kept beside it as a .bak file.
- **Tesla strike and Magnetron:** each now has a 30 s cooldown shared by the whole chat, started by a redemption or the Twitch extension's button alike. A redemption during it is refunded, and the extension's button shows the seconds left; with Twitch direct the reward is greyed out on Twitch until it ends. The extension's Tesla and Magnetron buttons no longer put the viewer on cooldown for their other interactions.
- **Tesla strike:** now a channel-point reward instead of the free `!tesla` command, which chat can no longer type. A redemption strikes a random tank still racing, and is refunded if the strike can't go off. Between races the game asks its price (250 offered): Twitch direct creates it at that price, with Streamer.bot you make it by hand. It shows as `Channel points: Tesla` on the command list and under Channel points on the command board, and the Tesla switch in race setup turns it on or off. The Twitch extension's Tesla button still works.
- **!missile and !v3:** the rocket now shows when the camera is zoomed out to the whole course, instead of shrinking to a few pixels.
- **!missile:** the missile now comes from behind its target along the track and stuns every tank in its way, on the way to its target and as it flies on past it; a shield spares only its own tank.
- **Terror drones:** a drone crossing a high bridge now drives over the deck instead of being drawn on the ground below it, and one passing under a bridge is hidden by the deck.
- **Trial race speed:** during a trial race, the comma and full stop keys slow it down or speed it up between 100% and 300%; the volume indicator shows the speed. The race comes out the same at any speed, and a live race always runs at 100%.

## 0.2.1

- **Logo:** the game starts on a splash with the Rhino Race logo and a progress line, which fades into the battlefield once it is drawn; startup errors show on it too. On stream, the logo sits at the top centre (a big-event banner takes its place while it plays), and its icon leads the standings, big-event banners and results.

## 0.2.0

- **Updates:** `rhino-race.exe` offers a newer release as it starts, says what's new in it, and updates itself with your setup kept. Coming from 0.1.0, download this release by hand once.
- **Enter** during the join window starts the race now.
- **Magnetron:** a new big event for channel points: a Yuri Magnetron lifts a random tank from the front half of the race and pulls it about 5 cells back through the air. Once the chat source is connected, between races, the game asks its price: Twitch direct creates it at that price, with Streamer.bot you make it by hand. It shows on the command board and command list, and race setup switches it on or off; it is on for existing setups too.
- **War factories:** a course can now have Soviet war factories standing beside the track. While a tank is in range, each sends out a terror drone every 5 s that chases a tank, latches on and slows it to a fifth of its speed for 5 s; a shield shakes it off, and a tank has 30 s of drone immunity after. Race setup switches war factories on or off; they are on for existing setups too.
- **Twitch direct:** the game's channel-point rewards show only while a race runs, so viewers never redeem one that would be refunded.
- The interaction feed no longer covers the standings on a small output.

## 0.1.0

- **The game:** `rhino-race.exe` runs the race in its own window for OBS to capture. It reads the art, maps and sounds from your RA2 + Yuri's Revenge install; no EA file ships with it.
- **Setup:** a first-run guide through the install, chat, OBS, courses, race setup, keys and a trial race. F2 opens it again between races. Setup shows the version.
- **Courses:** the courses in the `courses` folder are imported on every start, and a course file can be imported in setup.
- **The race:** viewers join with `!rhino` in the join window, and bots fill the empty places. Each tank has its own house colour, a shadow, and a silhouette behind higher ground. Tanks tilt and climb smoothly on ramps and cross high bridges.
- **Audience interactions:** boost, shield, homing missile, V3 rocket, Tesla strike and destroying a bridge, with knockback and a viewer cooldown. Race setup switches each one on or off.
- **Big events:** fill the hype meter to arm the nuke, with EVA announcements from your install. Cheers set off the Desolator (10 Bits), the Kirov airship (20) and the Chronosphere (50). An event banner, a target ring and the event queue show them, and Director holds on them.
- **On stream:** standings, an interaction feed naming who did what, the latest chat lines, the command list with cheer prices, and the command board in the join window, grouped by who can use each command.
- **Keys:** C switches the camera between Overview (drag to pan, wheel to zoom) and Director, where 1–9 and 0 cut to a place. − and + step the game volume, shown on a volume indicator.
- **Chat:** Twitch direct, or Streamer.bot with its settle action and import string. One shared Twitch login, with Log out of Twitch.
- **Twitch extension** (not live on Twitch yet): a setup step to switch it on, with the overlay slot check.
- Each race's seed goes to a log in `%LOCALAPPDATA%\Rhino Race`, for bug reports.
