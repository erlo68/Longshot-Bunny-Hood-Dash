# Bunny Hood Dash

Wear the **Bunny Hood** to run faster across Hyrule. Sprint to kick up a trail of dust that fades as you slow down.

| Link | Running speed | Sprint speed |
| --- | ---: | ---: |
| Child | 150% | ≈194% |
| Adult | 125% | ≈162% |

These figures assume level ground and full stick input. For each age, **100%** is the speed of the same movement (run or sprint) without the hood.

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
