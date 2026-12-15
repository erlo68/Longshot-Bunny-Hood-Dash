# Bunny Hood Dash

Wear the Bunny Hood to run faster across Hyrule. Sprint to leave a trail of dust that fades behind you. Child and Adult Link both reach **6.75 units/s** on a full run and **10.30 units/s** on a ground sprint.

![Child Link sprinting past the castle with dust rising from the road](mod/media/dash.jpg)

See the [player guide](mod/README.md) for installation, controls and permissions, or [see the trail at night](mod/media/night.jpg). Tested on Longshot nightly 1542 with game version 1.1.1.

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

Longshot’s standalone builder does not report the actor and speed hooks that the game detects at launch. The [entry point](mod/src/main.ts) checks these features before subscribing to updates. If any are missing, the mod stays inactive and logs their names.

## In-game regression

The fast tests simulate the movement observations and drawing calls that Longshot's fake game cannot supply. [The track test](mod/test/track.test.ts) runs separately alongside the actual mod. It checks the boosted run, 30 consecutive frames at 80% stick, a sprint after rolling, a return to running and removal of the boost. It checks the mod's dev log after the first real billboard is created and after the last one fades. Visually check the artwork in game as well.

Use a disposable test profile with a Child Link save that owns the Bunny Hood. Start on level ground with at least 50 metres clear straight ahead after loading. Use 1× Movement speed and 60 fps. For this test only, set these variables in the test process and launch Longshot in its mod test mode with this project's `mod/` directory as `HOS_MOD_TESTS`. Use the Longshot job queue for game runs in a development checkout.

| Variable | Value |
| --- | --- |
| `HOS_MOD_TESTS_SAVE` | `bunny-hood-track` |
| `HOS_INPUT_EXCLUSIVE` | `1` |
| `HOS_INPUT_FRAME_CLOCK` | `1` |
| `HOS_INPUT_SCRIPT` | `0:LUP/120000` |

The save label opts into this route. Longshot loads the newest save in the test profile. The host input keeps the stick engaged because the game applies movement multipliers only when it detects player input. The test replay adjusts the stick and holds the roll button during specific sections. The test skips on other save labels.

On both ages, also check held and toggled sprint, a map or age change, and hiding the hood while moving. Check that running reaches 6.75 units/s, sprinting reaches 10.30 and the trail fades within about half a second.
