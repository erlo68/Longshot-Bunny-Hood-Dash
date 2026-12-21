import { has, type Vec3 } from "longshot";
import world from "longshot/world";

type Probe = {
  frame: number;
  height: number;
  waited: number;
  grace: number;
  supported?: boolean;
  result: "waiting" | "floor" | "drop" | "unknown";
};

// The Market has steps just under a metre high. Look below Link and
// roughly one step ahead. A wall face is not a landing surface.
async function probeFloor(sample: Probe, p: Vec3, v: Vec3, dt: number, sprinting = false) {
  try {
    const speed = Math.hypot(v.x, v.z);
    // Sprint stays active over seams. During a contact gap, sample far
    // enough ahead to cover a couple of updates while the query resolves.
    const distance = sprinting
      ? Math.min(1.1, Math.max(0.55, speed * (2 * dt + 0.025)))
      : Math.min(0.35, Math.max(0.18, speed * dt));
    const reach = distance / Math.max(1, speed);
    // Both samples may already be uphill of Link during a roll. Raise
    // each ray's start with the slope, keeping its bottom and all drop
    // measurements relative to Link's height when the query was made.
    const cast = (ahead: number) => {
      const x = p.x + ahead * v.x;
      const z = p.z + ahead * v.z;
      const rise = Math.max(0, Math.min(0.5, p.y - sample.height + ahead * v.y));
      return world.ray(
        { x, y: sample.height + rise + 0.15, z },
        { x, y: sample.height - 1.05, z },
        { characters: false, water: false },
      );
    };
    const hits = await Promise.all([cast(0), cast(reach)]);
    if (sprinting) {
      // A low step or downhill path has reachable floor at both points.
      // A lip can still be directly under Link when the path ahead ends.
      sample.supported = hits.every(
        (h, i) => h?.hit && (h.normal?.y ?? 1) >= 0.5 && sample.height - h.position.y <= (i === 0 ? 0.58 : 0.91),
      );
    }
    if (hits.some((h) => h?.hit && (h.normal?.y ?? 1) >= 0.5)) sample.result = "floor";
    else sample.result = hits.every((h) => h !== null) ? "drop" : "unknown";
  } catch {
    sample.result = "unknown";
  }
}

export function dropGuard() {
  let probe: Probe | null = null;
  let supportUntil = -1;
  let roll: { sample: Probe; at: Vec3; vx: number; vz: number; deferred?: boolean } | null = null;

  function reset(keepFloor = false) {
    // A reply only updates its own record. Discarding it ends the grace
    // period too. Only an ongoing roll gap can span an action change.
    if (!keepFloor) {
      probe = null;
      supportUntil = -1;
    }
    roll = null;
  }

  // The controller can apply the roll rate to the first fall step
  // before the behaviour changes. Look a few updates along the roll
  // so we can clear both rates as the last grounded step approaches.
  function rollLedge(frame: number, dt: number, p: Vec3 | null, v: Vec3 | null, grounded: boolean, canCoast: boolean) {
    if (!p || !v || !has("world.ray")) return false;
    const speed = Math.hypot(v.x, v.z);
    if (speed < 1) {
      roll = null;
      return false;
    }
    if (roll) {
      const age = frame - roll.sample.frame;
      if (age <= 4 && roll.sample.result === "waiting") return false;
      const along = roll.vx * v.x + roll.vz * v.z;
      const near = Math.hypot(roll.at.x - p.x, roll.at.z - p.z) <= 0.6;
      if (age <= 4 && near && along > 0.8 * speed && roll.sample.result === "drop") {
        // A three-step probe usually replies after two updates. If the
        // carried velocity is safe, let the last grounded step finish.
        // Keep this reply for the next update, rechecking heading and
        // contact then. Never postpone a late or airborne reply.
        const ahead = (roll.at.x - p.x) * roll.vx + (roll.at.z - p.z) * roll.vz;
        if (grounded && canCoast && age <= 2 && ahead > 0 && !roll.deferred) {
          roll.deferred = true;
          return false;
        }
        return true;
      }
    }
    // Consume a pending ledge result even if contact just broke. The
    // gap itself uses the two rays in falling(), including during recovery.
    if (!grounded) {
      roll = null;
      return false;
    }
    const lead = Math.min(0.9 / speed, Math.max(0.02, 3 * dt));
    const at = { x: p.x + lead * v.x, y: p.y + lead * v.y, z: p.z + lead * v.z };
    const sample: Probe = { frame, height: p.y, waited: 0, grace: 0, result: "waiting" };
    roll = { sample, at, vx: v.x / speed, vz: v.z / speed };
    void probeFloor(sample, at, v, dt);
    return false;
  }

  function falling(
    frame: number,
    dt: number,
    airborneWalk: boolean,
    p: Vec3 | null,
    v: Vec3 | null,
    sprinting = false,
    rollGap = false,
  ) {
    // A roll can crest a bump or touch the next slope a frame before
    // the ground flag comes back. Keep sampling across that sign change.
    if (!v || (!rollGap && (!airborneWalk || v.y >= 0))) {
      supportUntil = -1;
      probe = null;
      return false;
    }
    if (probe?.result === "drop") {
      return true;
    }
    if (probe?.result === "floor") {
      supportUntil = probe.supported && frame - probe.frame <= 4 ? frame + 2 : -1;
      probe = null;
    }
    if (!probe) {
      const available = !!p && has("world.ray");
      probe = { frame, height: p?.y ?? 0, waited: 0, grace: 0, result: available ? "waiting" : "unknown" };
      if (available && p) void probeFloor(probe, p, v, dt, sprinting || rollGap);
      // The current dt preceded the query. Only count subsequent updates.
      return false;
    }

    probe.waited += dt;
    const age = frame - probe.frame;
    if (age < 2 && probe.waited < 0.032) return false;

    // Up to 25 ms extra for a late reply on a shallow descent. Limit the
    // whole wait to the ray's four updates and about 50 ms. Never extend
    // a known drop. The game can request fall speed before it reports Fall.
    const shallow = p && probe.height - p.y < 0.18 && v.y > -3.5;
    if (shallow && age < 4 && probe.grace + dt <= 0.025 && probe.waited + dt <= 0.052) {
      probe.grace += dt;
      return false;
    }
    return true;
  }
  return {
    falling,
    rollLedge,
    reset,
    supported: (frame: number) => frame <= supportUntil,
    confirmedDrop: () => probe?.result === "drop",
  };
}
