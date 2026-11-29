# Release notes

`RELEASE-NOTES.md` holds what's new for operators, one `## <version>` section per release, newest first, under `## Unreleased`. The update box in `rhino-race.exe` and the GitHub release page show them (ADR 0010).

- **A PR with a change operators notice** adds or extends a line under `## Unreleased`: what changed for the streamer, in glossary terms, no internals or file names they never see. Group it with an existing line on the same feature rather than adding one per PR.
- **Docs, ADRs, research, tests, refactors and dev tooling** add nothing.
- One line per bullet (`- `), no wrapping. `**bold**`, `` `code` `` and links are stripped for the plain-text update box, so the line must read without them.
- The release step renames `Unreleased` (see `README.md`); the release workflow fails without a section for the tagged version.
