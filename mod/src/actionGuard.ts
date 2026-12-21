import { has, type ActorEvent, type ActorInfo, type Vec3 } from "longshot";
import actors from "longshot/actors";
import player from "longshot/player";

// A bottom kick and the final surfacing animation always use the game's rate.
export function boostedSwim(name: string) {
  return (
    name === "SwimMove" || name === "SwimDash" || name === "SwimDive" || name === "SwimDiveEnd" || name === "SwimRise"
  );
}

// The last Walk before Throw can already request sprint speed. Stop applying
// rates at pickup. The lift events run after game.update in the same frame.
export function actionGuard(
  release: () => void,
  worn: () => boolean,
  onBody: (name: string, frame: number, firstStroke: boolean) => void,
) {
  let carried: string | null = null;
  let checkHand = true;
  let body = "";
  let lastDashRequest = -1;

  // A_02 is the leaf at HidingHole_FieldExitGo. It shares the field map
  // with the ground above. Check height too, and ignore other leaf variants.
  const exitLeaf = { file: "Obj_Plant_MagicBeanLeaf_A_02" };
  const holeMarker = { file: "LookAttentionActor_HidingHoleEntrance" };
  const canWatchPads = has("actors.list") && has("actors.spawned") && has("actors.removed");
  let padPositions: Vec3[] = [];
  let holePositions: Vec3[] = [];
  let padsChanged = true;
  let atPad = false;
  function refreshPads() {
    padsChanged = true;
  }
  if (canWatchPads) {
    actors.spawned.on(refreshPads, exitLeaf);
    actors.removed.on(refreshPads, exitLeaf);
    actors.spawned.on(refreshPads, holeMarker);
    actors.removed.on(refreshPads, holeMarker);
  }

  function nearGrotto(pos: Vec3 | null, v: Vec3 | null, dt: number, steppingOff: boolean) {
    if (!canWatchPads || !pos) return atPad;
    if (padsChanged) {
      // The exits are stationary until the lift takes over. Rebuild only
      // when the visible set changes, including a mod started in a grotto.
      padsChanged = false;
      padPositions = [];
      for (const leaf of actors.list(exitLeaf)) {
        if (leaf.position) padPositions.push(leaf.position);
      }
      holePositions = [];
      for (const hole of actors.list(holeMarker)) {
        if (hole.position) holePositions.push(hole.position);
      }
    }

    // At the lip, Link loses contact several updates before Walk becomes
    // Fall. The first unclassified frame is already too late to clear.
    if (steppingOff && v && v.y < 0) {
      // If the marker is absent, every stock entrance is directly above
      // its exit leaf. Require vertical separation to exclude the exit.
      const overHole = holePositions.some(
        (hole) => Math.abs(pos.y - hole.y) <= 2 && Math.hypot(pos.x - hole.x, pos.z - hole.z) <= 1,
      );
      const aboveLeaf =
        !overHole &&
        padPositions.some((leaf) => pos.y - leaf.y > 12 && Math.hypot(pos.x - leaf.x, pos.z - leaf.z) <= 1);
      if (overHole || aboveLeaf) {
        return true;
      }
    }
    // HidingHole_Exit_PlayerAction walks Link to the center before
    // the leaf plays its lift. The handoff occurs about 1.15 m out.
    let pad: Vec3 | null = null;
    let distance = Infinity;
    for (const candidate of padPositions) {
      if (Math.abs(candidate.y - pos.y) > 1.5) continue;
      const d = Math.hypot(candidate.x - pos.x, candidate.z - pos.z);
      if (d < distance) {
        pad = candidate;
        distance = d;
      }
    }

    let block = false;
    if (pad && distance <= 1.5) {
      const dx = pad.x - pos.x,
        dz = pad.z - pos.z;
      const vx = v?.x ?? 0,
        vz = v?.z ?? 0;
      const inward = dx * vx + dz * vz;
      // Only guard an approach. Walking off the leaf or running past
      // its edge should keep the normal hood boost. At speed, cover the
      // two updates the controller can take to reflect a rate change.
      if (atPad && inward >= 0) block = true;
      else if (inward > 0) {
        const t = Math.min(2 * dt, inward / (vx * vx + vz * vz));
        block = distance <= 1.3 || Math.hypot(dx - vx * t, dz - vz * t) <= 1.2;
      }
    }
    atPad = block;
    return block;
  }

  function begin(key: string) {
    if (carried === key) return;
    carried = key;
    release();
  }

  function end(e: { key: string }) {
    if (carried !== e.key) return;
    carried = null;
  }

  // A bomb can first appear already in hand. Those actors have no earlier
  // free state to trigger lifted. Also cover equipping the hood mid-carry.
  function nearLink(at: Vec3 | null) {
    const pos = player.state()?.position;
    return !!at && !!pos && Math.hypot(at.x - pos.x, at.y - pos.y, at.z - pos.z) <= 2.5;
  }

  function inHand(a: ActorInfo) {
    return a.lift === "carried" || a.lift === "lifting" || a.lift === "puttingDown" || a.lift === "puttingAway";
  }

  const watch =
    has("actors.lifted") &&
    has("actors.thrown") &&
    has("actors.dropped") &&
    has("actors.removed") &&
    has("actors.info");
  if (watch) {
    actors.lifted.on((e) => {
      const lifter = e.lifter?.info();
      if (lifter ? lifter.type === "Player" : nearLink(e.position)) begin(e.key);
    });
    actors.thrown.on(end);
    actors.dropped.on(end);
    actors.removed.on(end);
    if (has("actors.spawned")) {
      const bombSpawn = (e: ActorEvent) => {
        if (carried === e.key) return;
        const a = e.actor.info();
        if (a && inHand(a) && nearLink(a.position)) begin(e.key);
        else checkHand = true;
      };
      // The observed inventory bomb reports Item_Bomb, distinct from the
      // Obj_Bomb actor file and the Weapon_Bomb type on other builds.
      actors.spawned.on(bombSpawn, { type: "Item_Bomb" });
      actors.spawned.on(bombSpawn, { type: "Weapon_Bomb" });
      actors.spawned.on(bombSpawn, { file: "Obj_Bomb" });
    }
  }

  // Body events distinguish movement from scripted transitions before
  // the behaviour changes.
  if (has("actors.animated")) {
    actors.animated.on(
      (e) => {
        if (e.slot !== 0 || !e.name) return;
        if (!worn()) return;
        // Two dashes can share a body name with no stroke in between.
        // Ignore a play request repeated continuously by the controller.
        const dash = e.name === "SwimDash";
        const restarted = dash && e.frame > lastDashRequest + 1;
        if (dash) lastDashRequest = e.frame;
        if (body === e.name && !restarted) return;
        // The controller can enter LiftThrow while the action is still Walk.
        // The controller can request a stroke just before SwimRiseEnd.
        // Release at that first request, including a direct return to swimming.
        const firstStroke =
          e.name === "SwimMove" && (body === "SwimRise" || body === "SwimDiveEnd" || body === "SwimDive");
        if (e.name === "LiftThrow" || firstStroke || (boostedSwim(body) && !boostedSwim(e.name))) release();
        if (body === "WeaponEquipOn" || e.name === "WeaponEquipOn") checkHand = true;
        body = e.name;
        onBody(body, e.frame, firstStroke);
      },
      { type: "Player" },
    );
  }

  return {
    nearGrotto,
    reset() {
      padsChanged = true;
      padPositions = [];
      holePositions = [];
      atPad = false;
      checkHand = true;
      carried = null;
      body = "";
      lastDashRequest = -1;
    },
    swimBody() {
      // The hood can come on in the middle of a stroke. Read the current
      // body once then follow animation events, including changes within Swim.
      if ((!body || !has("actors.animated")) && has("actors.animation")) {
        body =
          player
            .actor()
            ?.actor.animation()
            ?.find((a) => a.slot === 0)?.name ?? "";
      }
      return body;
    },
    carrying(pos: Vec3 | null) {
      if (watch && checkHand && pos && has("actors.list")) {
        checkHand = false;
        if (carried === null) {
          const object = actors.list({ near: { position: pos, within: 2.5 } }).find(inHand);
          if (object) begin(object.key);
        }
      }
      return carried !== null || body === "LiftThrow";
    },
  };
}
