import { has, type ActorInfo, type Age, type Event, type Feature, type PlayerState } from "longshot";
import { mapLoaded, mapLoading, state, update } from "longshot/game";
import items from "longshot/items";
import player from "longshot/player";
import { get } from "longshot/settings";
import { BUNNY, runRate, sprintRate, wearingHood, type ReadPercent } from "./motion.ts";
import { clearTrail, stepTrail, trailActive, type Draw } from "./trail.ts";

// Keep optional APIs behind the feature check. Named imports of new exports
// would prevent the mod from loading on builds without them.
export function canUseGaits() {
  return [
    "player.state.gait",
    "player.speeds",
    "player.actor",
    "items.equipmentWorn",
    "items.equipmentChanged",
    "game.mapLoading",
    "game.mapLoaded",
  ].every((key) => has(key as Feature));
}

type GaitPlayer = {
  actor(): ActorInfo | null;
  state(): (PlayerState & { gait: "walk" | "run" | "sprint" | null }) | null;
  speeds(): { run: number; sprint: number } | null;
  setSpeedRate(rate: number, options: { gait: "run" | "sprint" }): boolean;
};

type ReadActor = () => Pick<ActorInfo, "onGround" | "behaviour"> | null;
const link = player as GaitPlayer & typeof player;

export function startGaits(draw: Draw, readActor: ReadActor = link.actor, percent: ReadPercent = get) {
  const { equipmentChanged } = items as typeof items & {
    equipmentChanged: Event<{ slot: string; item: string | null }>;
  };
  let worn: boolean | undefined;
  let age: Age | null = null;
  let held = false;

  function release() {
    if (held) player.clearSpeedRate();
    held = false;
  }

  function reset() {
    release();
    clearTrail();
    worn = undefined;
    age = null;
  }

  function applyRates(currentAge: Age) {
    const speeds = link.speeds();
    held =
      !!speeds &&
      link.setSpeedRate(runRate(currentAge, percent), { gait: "run" }) &&
      link.setSpeedRate(sprintRate(currentAge, speeds.sprint, percent), { gait: "sprint" });
    if (!held) player.clearSpeedRate();
    return held;
  }

  mapLoading.on(reset);
  mapLoaded.on(reset);
  equipmentChanged.on(({ slot, item }) => {
    if (slot !== "accessory") return;
    worn = item === BUNNY;
    if (!worn) release();
  });

  update.on(({ dt }) => {
    if (worn === false && !trailActive()) return;
    const game = state();
    if (game.loading || game.mode !== "play" || !game.age) {
      reset();
      return;
    }
    // The equipment event reports changes only, never the initial save.
    if (game.age !== age) {
      reset();
      age = game.age;
      const active = items.equipmentWorn("accessory");
      if (active === null) {
        age = null;
        return;
      }
      worn = wearingHood(active);
    }
    // The game also assigns a gait in water. Only ground locomotion should
    // hold either rate. Longshot selects the right one before movement.
    const actor = worn ? readActor() : null;
    let at = null;
    if (actor?.onGround && actor.behaviour === "Walk") {
      if (held || applyRates(game.age)) {
        const p = link.state();
        if (p?.gait === "sprint") at = p.position;
      }
    } else {
      release();
    }
    if (at || trailActive()) stepTrail(dt, at, draw, game.timeOfDay);
  });

  // Only refresh live rates. While the hood is off, the next hold reads
  // the latest sliders, including changes made in the launcher.
  return (id: string) => {
    if (held && age && id.startsWith(`${age}_`)) applyRates(age);
  };
}
