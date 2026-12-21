import { has, type Vec3 } from "longshot";
import world from "longshot/world";

type Probe = {
  frame: number;
  height: number;
  waited: number;
  grace: number;
  result: "waiting" | "floor" | "drop" | "unknown";
};

// The Market has steps just under a metre high. Look below Link and
// roughly one step ahead. A wall face is not a landing surface.
async function probeFloor(sample: Probe, p: Vec3, v: Vec3, dt: number) {
  try {
    const speed = Math.hypot(v.x, v.z);
    const reach = Math.min(0.35, Math.max(0.18, speed * dt)) / Math.max(1, speed);
    const cast = (x: number, z: number) =>
      world.ray({ x, y: p.y + 0.15, z }, { x, y: p.y - 1.05, z }, { characters: false, water: false });
    const hits = await Promise.all([cast(p.x, p.z), cast(p.x + reach * v.x, p.z + reach * v.z)]);
    if (hits.some((h) => h?.hit && (h.normal?.y ?? 1) >= 0.5)) sample.result = "floor";
    else sample.result = hits.every((h) => h !== null) ? "drop" : "unknown";
  } catch {
    sample.result = "unknown";
  }
}

export function dropGuard() {
  let probe: Probe | null = null;
  let roll: { sample: Probe; at: Vec3; vx: number; vz: number } | null = null;

  function reset() {
    // A reply only updates its own record. Discarding it ends the grace
    // period as well, including on landing or changing maps.
    probe = null;
    roll = null;
  }

  // The controller can apply the roll rate to the first fall step
  // before the behaviour changes. Look a few updates along the roll
  // so we can clear both rates as the last grounded step approaches.
  function rollLedge(frame: number, dt: number, p: Vec3 | null, v: Vec3 | null) {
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
      if (age <= 4 && near && along > 0.8 * speed && roll.sample.result === "drop") return true;
    }
    const lead = Math.min(0.9 / speed, Math.max(0.02, 3 * dt));
    const at = { x: p.x + lead * v.x, y: p.y, z: p.z + lead * v.z };
    const sample: Probe = { frame, height: p.y, waited: 0, grace: 0, result: "waiting" };
    roll = { sample, at, vx: v.x / speed, vz: v.z / speed };
    void probeFloor(sample, at, v, dt);
    return false;
  }

  function falling(frame: number, dt: number, airborneWalk: boolean, p: Vec3 | null, v: Vec3 | null) {
    if (!airborneWalk || !v || v.y >= 0) {
      probe = null;
      return false;
    }
    if (probe?.result === "drop") {
      return true;
    }
    if (probe?.result === "floor") probe = null;
    if (!probe) {
      const available = !!p && has("world.ray");
      probe = { frame, height: p?.y ?? 0, waited: 0, grace: 0, result: available ? "waiting" : "unknown" };
      if (available && p) void probeFloor(probe, p, v, dt);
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
  return { falling, rollLedge, reset, confirmedDrop: () => probe?.result === "drop" };
}
