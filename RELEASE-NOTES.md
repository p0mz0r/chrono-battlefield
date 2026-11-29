# Rhino Race release notes

What's new for operators in each release, newest first. A PR with a change operators notice adds a line under
Unreleased, in their words (see `docs/agents/release-notes.md`). The update box in `rhino-race.exe` and the GitHub
release page show these sections.

## Unreleased

## 0.2.0

- **Updates:** `rhino-race.exe` offers a newer release as it starts, says what's new in it, and updates itself with your setup kept. Coming from 0.1.0, download this release by hand once.
- **Enter** during the join window starts the race now.
- **Magnetron:** a new big event for channel points: a Yuri Magnetron lifts a random tank from the front half of the race and pulls it about 5 cells back through the air. Once the chat source is connected, between races, the game asks its price: Twitch direct creates it at that price, with Streamer.bot you make it by hand. It shows on the command board and command list, and race setup switches it on or off; it is on for existing setups too. In the Twitch extension it is a free button.
- **War factories:** a course can now have Soviet war factories standing beside the track. While a tank is in range, each sends out a terror drone every 5 s that chases a tank, latches on and slows it to a fifth of its speed for 5 s; a shield shakes it off, and a tank has 30 s of drone immunity after. Race setup switches war factories on or off; they are on for existing setups too.
- **Twitch direct:** the game's channel-point rewards show only while a race runs, so viewers never redeem one that would be refunded.
- The interaction feed no longer covers the standings on a small output.
- **Twitch extension** (not live on Twitch yet): the overlay rail shows the race and lets viewers join, use their interactions and set off big events with Bits, with a cooldown ring; on phones the Twitch app shows it as a stacked view. Setup shows the game link's state, and an EXTENSION OFFLINE tag shows on stream while the link is down.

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
