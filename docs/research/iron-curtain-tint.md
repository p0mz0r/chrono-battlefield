# Iron Curtain tank tint

Checked 2026-12-01 for [#278](https://github.com/p0mz0r/chrono-battlefield/issues/278).

The stock Yuri's Revenge 1.001 rules in the local install at
`D:\GAMES\Origin\Command and Conquer Red Alert II\expandmd01.mix > rulesmd.ini`
contain `[AudioVisual] IronCurtainColor=0;4`. The semicolon starts a comment:
the active value is 0. `[ColorAdd]` entry 0 is `None=0,0,0`, exact black
(`#000000`), not dark grey. Read directly with our MIX reader and `readFromDir`.

[ModEnc's IronCurtainColor documentation, revision 29243](https://modenc.renegadeprojects.com/index.php?title=IronCurtainColor&oldid=29243)
identifies this value as an index into `[ColorAdd]`, applying to voxel vehicles.
It is not a house `[Colors]` index or a `unittem.pal` index (that palette's entry
0 is blue). No game assets were copied into the repository.

## In-game check

That `[ColorAdd]` black is not the whole look. A trigger-fired Iron Curtain
(FA2 action 109) on a Rhino, recorded in the local install through the CnCNet
spawner (Ares + Phobos, as the client launches it), shows the tank very dark
but still shaded, with its house-colour panels faintly visible: not a flat
silhouette. Measured on the 1920x1080 capture, the shielded Rhino's 90th and
98th percentile brightness was 55 and 65 against 201 and 253 for a plain Rhino
beside it, about 26%. The race therefore multiplies hull and turret by
`0x404040` (25%), not `0x000000`, which drew a flat black shape. The
side-by-side against the race render matched in brightness and visible shading.

The race applies that multiplicative tint to both hull and turret,
preserving their alpha and removing the cyan shield circle. Precedence is
shield > stun > boost > normal. Boost still affects speed while shielded;
its green tint returns if it outlasts the shield. The same strict
`shieldUntil > race.frame` comparison as the simulation ends the tint at expiry.
Names, shadows, terrain-occlusion silhouettes and other effects keep their
existing behavior.

Validation: a headless Chromium check of the actual race renderer asserted
both sprite tints for normal, shield, shield + boost, shield + stun + boost,
and expiry with stun, boost or neither. Expected values were respectively
`ffffff`, `404040`, `404040`, `404040`, `ff6030`, `60ff60`, `ffffff`.
The check used temporary browser instrumentation, without production hooks.
