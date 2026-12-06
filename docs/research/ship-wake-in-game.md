# How does the game draw a ship's wake?

For [#298](https://github.com/p0mz0r/chrono-battlefield/issues/298). The owner asked for the wake the game draws rather than our own.

## Answer

- The game drops a `WAKE1` anim (`rulesmd.ini [General] Wake=WAKE1`) at the stern about every **0.75 cells** sailed (31.6 px of screen along a straight leg, 8 game frames at the Destroyer's `Speed=6`). Each one stays where it was dropped and plays out, so the trail follows the path the ship sailed.
- It plays **all 15 frames** of `wake1.shp`, a speckled ripple growing from 18 × 10 to 44 × 25 px, at **7.5 game frames a frame** (`artmd.ini [WAKE1] Rate=120`, 900 / Rate), so about 3.75 s at 30 frames a second. On a straight leg, each ripple behind the stern is about one frame further on than the one before.
- It is drawn in **`anim.pal` at 75 %** over the water (`Translucent=yes`).
- **The file is the one in `ra2.mix > conquer.mix`**, not the 10-frame `wake1.shp` (a 43 × 21 to 62 × 31 px ring, indices 166–176 and 239) in `ra2.mix > tem.mix`. Our mounts let theater MIXes win, so a plain lookup finds the theater copy. That copy explains why no palette fitted in [What Destroyer art does the stock install hold?](https://github.com/p0mz0r/chrono-battlefield/issues/258) and [How does the real game draw the squid, wake, sinking and shipyard dock?](https://github.com/p0mz0r/chrono-battlefield/issues/269). `WAKE1` isn't `Theater=yes`, which fits the game reading the common copy. **[I]**

![The wake in game, 1:1, the ship off the right edge](img/ship-wake-in-game.png)

![Ours, at zoom 2](img/ship-wake-ours.jpg)

## Method

The same launch line as `tools/corner-cut-test/corner_cut_test.py` (`run()`): the stock YR install through the CnCNet spawner with Syringe + Ares + Phobos, windowed 1920 × 1080, `GameSpeed=4`. The map was a throwaway 50 × 50 temperate one (land for x + y < 72, water tile 322 beyond). One player Destroyer team sailed a straight leg along the screen. The desktop was recorded lossless (ffmpeg `gdigrab`, FFV1, 30 fps).

- **Which file and frame.** One frame (51 s) minus an empty-water frame (30 s) gave the foam pixels. Each frame of both copies was slid over them as a mask. Normalised overlap: up to **0.996–1.0** for the `conquer.mix` copy, at most **0.47** for the `tem.mix` copy. Nine ripples behind the stern matched frames 4, 5, 6, 8, 9, 10, 11, 12 and 13 at 0.89–1.0, 31.6 px apart.
- **Palette.** Over the best-matched ripple, the mean RGB error of palette colour blended over the empty-water pixel was `anim.pal` **5.6** at 75 % (23.8 opaque, 35.0 at 50 %). `unittem.pal`, `isotem.pal` and `temperat.pal` came out at 45–74 at any blend.
- **Distance or time.** At one speed a drop every 0.75 cells and a drop every 8 frames look the same. The capture doesn't settle which it is. **[I]**

## Sources

- Install files, read through our readers (`mountTheater`, `Vfs`, `ShpFile`): `wake1.shp` in `ra2.mix > conquer.mix` and in `ra2.mix > tem.mix`, `anim.pal`, `unittem.pal`, `isotem.pal`, `temperat.pal`. `rulesmd.ini [General] Wake=WAKE1` and `artmd.ini [WAKE1]` as quoted in `docs/research/destroyer-art.md` on `research/destroyer-art`, and `[DEST] Speed=6` from the same note.
- The in-game capture above (this session). The earlier capture `docs/research/img/naval-wake-turn.jpg` on `research/naval-effects-in-game` shows the same trail bending through a turn.

**[I]** marks an inference that the capture alone does not settle.
