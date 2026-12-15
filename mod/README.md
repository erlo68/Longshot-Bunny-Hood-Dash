# Bunny Hood Dash

Wear the **Bunny Hood** to run faster across Hyrule. Sprint to kick up a trail of dust that fades as you slow down.

| Link | Running speed | Sprint speed |
| --- | ---: | ---: |
| Child | 150% | ≈194% |
| Adult | 125% | ≈162% |

These figures assume level ground and full stick input. For each age, **100%** is the speed of the same movement (run or sprint) without the hood.

## Installation

1. Disable any other mods that change the Bunny Hood’s movement speed.
2. In the Longshot launcher, choose **Mods → Add mods → Add a file** and open `erlo68.bunny-hood_0.1.2.lsmod`.
3. Enable **Bunny Hood Dash** and review the permission prompt. Load a save with the Bunny Hood available and wear it. The mod does not unlock or equip it for you.

Longshot's Sprint control works in hold and toggle modes. If you use L3, keep **Sprint** enabled in Controls and use your existing binding. The game's usual sprint after a roll works too.

Hiding the hood, unequipping it or changing masks restores ordinary movement. Slower walking, rolling, climbing, swimming and airborne movement keep the game's controls. Only a ground sprint kicks up new dust. The dust already behind you disperses in about half a second.

## Compatibility

Tested with Longshot nightly 1542. The mod targets game version 1.1.1 (build `e0f3ccfa`). Use the default 1× Movement speed. If the running game lacks the required actor or speed controls, the mod stays inactive and lists the missing features in the log. If another mod holds the movement rate, this mod waits for it to release the rate.

Longshot reports running and sprinting as the same action. This mod distinguishes them using grounded movement and measured horizontal speed, accounting for age and its own multiplier. Slopes, obstacles, partial stick input and other speed modifiers can change the result. The dust is an original effect drawn in the world with three procedural textures.

## Permissions

- `state.read` checks the active mask, age, movement and time of day.
- `actors.read` checks the current action and ground contact.
- `state.write` holds and releases a temporary movement multiplier.
- `gfx.world` draws dust behind the runner.

There are no save edits, input remaps, executable patches or direct memory operations.

## Credits and licence

Inspired by [Bunny Hood Speed Boost by ZO_Matrix](https://gamebanana.com/mods/737610). This independent implementation uses Longshot's public script API and its own artwork.

Bunny Hood Dash's original code and artwork are licensed under [GPL-3.0-or-later](LICENSE).
