# The Magnetron's beam in Yuri's Revenge

How YR draws the Magnetron's magnetic beam, so the Magnetron event (#226) can look like it.

## What the install says

From `rulesmd.ini` on the owner's install (read with `IniFile`, never copied):

- `[TELE]` (the Magnetron): `Primary=MagneticBeam`, `ElitePrimary=MagneticBeamE`.
- `[MagneticBeam]`: `Projectile=InvisibleHigh`, `Warhead=LocomotorBeam`, `Report=MagnetronAttack`, `IsMagBeam=yes`. The projectile has `Image=none`, so the beam is no SHP: the engine draws it.
- `[LocomotorBeam]`: `IsLocomotor=yes`, `Locomotor={92612C46-F71F-11d1-AC9F-006008055BB5}`, the Jumpjet locomotor. The caught vehicle is given a jumpjet's locomotor, which is why it rises into the air.
- `[AudioVisual]`: `MagnaBeamColor=255,200,255`, a pale pink.

## How the engine draws it

`IsMagBeam=yes` makes the weapon fire a *wave*, the same engine class as the Sonic wave. A wave doesn't paint a sprite: it re-tints the pixels it covers. Ares documents the defaults it inherited from the game ([Ares: Waves](https://ares-developers.github.io/Ares-docs/new/weapons/waves.html)):

- Each pixel becomes `c + color * x + c * intensity * x`, with `x` from 0 to 1 across the wave.
- Magnetron default: `Wave.Color=0,0,0`, `Wave.Intensity=128,0,1024`, described as "cold blue-ish light". It brightens what is under it, the blue channel far more than red, and leaves green alone.
- Against a vehicle the wave runs from the target back to the firer (`Wave.ReverseAgainstVehicles` defaults to yes when `IsMagBeam=yes`).
- Unpatched YR keeps the wave on its target even once that target moves out of range ([Ares: IsMagBeam Waves and Moving Targets](https://ares-developers.github.io/Ares-docs/bugfixes/type2/waves.html)).

Ares lists `MagnaBeamColor` among the special-weapon colours a weapon can override ([Ares blueprint "reuse 17"](https://blueprints.launchpad.net/ares/+spec/reuse-17)). In footage, the beam is a flat band: pale pink to lavender at the Magnetron, turning blue-violet towards the vehicle it holds. It doesn't arc like a Tesla bolt.

## What the game draws

`magneticBeam` in `src/main.ts` draws a flat band from the Magnetron's turret to the held tank, blended additively so it lights the ground like the wave does. Its colour runs from `MagnaBeamColor` at the Magnetron to blue-violet at the tank, and it is brightest down its middle, with a faint shimmer. It is an approximation: the real wave re-tints each pixel by the formula above, which would need a shader.
