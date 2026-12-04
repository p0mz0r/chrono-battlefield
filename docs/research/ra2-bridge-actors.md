# Bridge actors from the install

Verified against the operator's combined RA2/YR install for #266 (2026-12-01), using `Stock`, `mountTheater` and the existing SHP and audio readers.

- `rulesmd.ini [CABHUT] BridgeRepairHut=yes` identifies repair huts. On `Hills.mmx`, the huts nearest the three connected bridge decks pair as (68,74)/(62,64), (100,78)/(73,73), and (110,83)/(106,74). The import test preserves this worked example. Maps without huts stage actors beside the deck.
- `artmd.ini [IVAN] Sequence=IvanSequence` and `[ENGINEER] Sequence=EngineerSequence` select the install's infantry animation runs. Both have `Ready=0,1,1`, `Walk=8,6,6`, and `FireUp=164,6,6`. The renderer reads these rather than baking frame offsets into the view.
- `rulesmd.ini [AudioVisual] BombTickingSound=CrazyIvanBombTick` names the stock ticking event in `sound.ini`. The audio player loops its sample for the three-second fuse.

Sources: the named sections in the player-owned install's INI files and the structure/overlay records in `Hills.mmx`; no install art or sound is copied into the repository. See [issue #266](https://github.com/p0mz0r/chrono-battlefield/issues/266) for timing and movement decisions.
