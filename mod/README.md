# Bunny Hood Dash

Wear the **Bunny Hood** to run faster across Hyrule. Sprint to kick up a trail of dust that fades as you slow down.

## Speed settings

Open **Mods → Bunny Hood Dash** to adjust **Run** and **Sprint** separately for each age. The four sliders range from **100% to 300%** in 1% steps. Changes apply in play without re-equipping the hood.

| Link | Default Run | Default Sprint |
| --- | ---: | ---: |
| Child | 150% | ≈194% |
| Adult | 125% | ≈162% |

**100%** is that age’s normal speed for the same movement without the hood. A 100% sprint still leaves dust. The default sprint percentages are rounded for display. Use **Reset** to restore the original speed.

Run and Sprint are independent. If you want sprinting to stay faster than running, keep Sprint at least as high as Run.

## Installation

1. Disable any other mods that change the Bunny Hood’s movement speed.
2. In the Longshot launcher, choose **Mods → Add mods → Add a file** and open `erlo68.bunny-hood_0.3.0.lsmod`.
3. Enable **Bunny Hood Dash** and review the permission prompt. Load a save with the Bunny Hood available and wear it. The mod does not unlock or equip it for you.

Longshot's Sprint control works in hold and toggle modes. If you use L3, keep **Sprint** enabled in Controls and use your existing binding. The game's usual sprint after a roll works too.

Hiding the hood, unequipping it or changing masks restores ordinary movement. Slower walking, rolling, climbing, swimming and airborne movement keep the game's controls. Only a ground sprint kicks up new dust. The dust already behind you disperses in about half a second.

## Compatibility

No other mod is required. The mod targets game version 1.1.1 (build `e0f3ccfa`). For the speeds shown above, use the default 1× Movement speed and disable other speed modifiers.

On builds with gait and equipment events, Longshot selects the run or sprint rate from Link’s movement input. Other speed multipliers stack with these rates. On builds without these features, the mod estimates the gait from Link’s horizontal speed and waits if another mod has exclusive control. Slopes, obstacles and partial stick input can affect the result. If required controls are missing, the mod stays inactive and lists them in the log.

## Permissions

- `state.read` checks the active mask, age, movement and time of day.
- `items.read` detects when you put on, hide or remove the hood.
- `actors.read` checks the current action and ground contact.
- `state.write` holds and releases a temporary movement multiplier.
- `gfx.world` draws dust behind the runner.

There are no save edits, input remaps, executable patches or direct memory operations.

## Credits and licence

Inspired by [Bunny Hood Speed Boost by ZO_Matrix](https://gamebanana.com/mods/737610). This independent implementation uses Longshot's public script API and its own artwork.

Bunny Hood Dash's original code and artwork are licensed under [GPL-3.0-or-later](LICENSE).
