# Windows branding verification

Checked 2026-12-04 for [issue #163](https://github.com/p0mz0r/chrono-battlefield/issues/163), following [the launcher/browser instructions](../agents/ra2-install.md).

- The real Edge app window shows the existing favicon in its title bar and Windows taskbar button. No Edge flag change was needed. Old pinned shortcuts and their cached icons were not checked.
- Windows `Icon.ExtractAssociatedIcon` on the built executable returned the original cyan/red Rhino mark. The [release build](../../tools/release.mjs) generates its resource using pinned `github.com/akavel/rsrc@v0.10.2`; the first build downloads this compiler through Go.
- The [setup wizard](../../src/install/setup.ts) opens Welcome for new setups with an available install. Install failures still open Install directly with Next disabled; Back reaches Welcome. Completed setups initially open Install, and explicit reload steps remain honored.

Validation: `npm run build`, `npm run lint`, all seven `src/install/wizard.test.ts` tests, and `go test ./...` in `launcher/` passed. The full race/install suite was not rerun.

The built launcher was checked live with its existing Edge profile and debug port 9333. Window and desktop captures confirmed title-bar and taskbar branding. Welcome was inspected in real Edge and in fresh headless Chromium at 1280x720. Browser assertions checked the loaded image, Next/Back navigation, install-error gating, completed setup and explicit reload navigation. Local evidence is in `.scratch/welcome-720.png`, `edge-welcome.png`, `launcher-icon.png`, `taskbar-strip.png`, `welcome-check.mjs`, and `setup-regression.mjs`; it is not shipped.

The existing profile reported Twitch authentication/reward HTTP errors during startup. No account configuration was changed to address them; fresh test contexts used no chat connection.
