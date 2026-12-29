# Bunny Hood Dash

**Requires game 1.1.1, Longshot 4.2.0+ for all speeds and Launcher 2.0.0+ (2.2.0+ for the catalog).**

Wear the **Bunny Hood** to run and swim faster across Hyrule. Sprint to kick up a trail of dust that fades as you slow down.

In **Mods → Bunny Hood Dash**, adjust **Run**, **Sprint** and **Swim** separately for Child and Adult Link. Each slider goes from **100% to 300%** in 1% steps. The defaults are shown below.

| Link | Default Run | Default Sprint | Default Swim |
| --- | ---: | ---: | ---: |
| Child | 150% | ≈194% | 150% |
| Adult | 125% | ≈162% | 150% |

Link carries momentum into jumps and rolls, including rolls off ledges. The game controls his descent. Keep sprinting through a landing roll to ease back into your sprint. Carrying a throwable object temporarily suspends the boost.

**Swim** affects strokes, dashes, dives and deep ascents while steering. Chained dashes account for speed left over from the first dash. The boost cuts out near the surface and during the kick off the bottom. Normal strokes ease back up to your selected speed.

For each age, **100%** is the normal speed of that movement without the hood. A 100% sprint still leaves dust. The default sprint percentages are rounded for display. If you want sprinting to stay faster than running, keep Sprint at least as high as Run.

![Child Link sprinting past the castle with dust rising from the road](mod/media/dash.jpg)

See the [player guide](mod/README.md) for installation, controls and permissions, or [see the trail at night](mod/media/night.jpg). All six speed settings were checked in game on Longshot nightly 2057 with game version 1.1.1.

Inspired by [Bunny Hood Speed Boost by ZO_Matrix](https://gamebanana.com/mods/737610). This mod uses Longshot’s public script API. Its original code and artwork are licensed under [GPL-3.0-or-later](mod/LICENSE). The screenshots show the game in use. See [artwork notes](artwork/icon-prompt.md) for the icon and gallery.

## Build and test

Use the Longshot executable for your target build, Node.js 22.15 or newer and `tsgo` on PATH. From this folder, run the following in PowerShell.

```powershell
Longshot.exe mod types mod
Longshot.exe mod check mod --types
Longshot.exe mod format mod --check
Longshot.exe mod test mod
node tools/pack.mjs
```

The pack script regenerates all three dust textures from [the generator](tools/dust.mjs) before calling Longshot. It checks the scripts, sprites, listing media, documentation and licence in the package. The default output is the versioned file in `mod/`. You can supply an executable path and output path as the first and second arguments.

The [entry point](mod/src/main.ts) checks the running game for gait, equipment and player actor support. With those features, [Longshot selects the rate for each gait](mod/src/gaits.ts). Otherwise [the fallback](mod/src/motion.ts) uses measured horizontal speed. Both paths check ground contact and the current action before applying a boost or drawing new dust.

The [in-game test](mod/test/track.test.ts) needs the default sliders and a disposable Child Link save with the Bunny Hood and a clear stretch of level ground. Set `HOS_MOD_TESTS_SAVE=bunny-hood-track`, `HOS_INPUT_EXCLUSIVE=1`, `HOS_INPUT_FRAME_CLOCK=1` and `HOS_INPUT_SCRIPT=0:LUP/120000` for the test run. The game reads the host stick when it applies speed rates. The test checks walking, running, sprinting, dust and its fade, then hides and reactivates the hood. Longshot can stop reporting gait when the mod releases its rates, so the test checks actual speed while the hood is hidden.
