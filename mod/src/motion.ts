import { ArgumentError, type Age, type Frame, type SettingId, type Vec3 } from "longshot";
import { flags, state } from "longshot/game";
import log from "longshot/log";
import player from "longshot/player";
import settings from "longshot/settings";
import { clearTrail, stepTrail, type Draw } from "./trail.ts";

// Unmodified full-stick ground speeds on 1.1.1. Both ages sprint at 118% of a run.
const runSpeed = { child: 4.5, adult: 5.4 };
const sprintFactor = 1.18;
export const BUNNY = "Armor_Child_Mask_Bunny";

export type ReadPercent = (id: SettingId) => number;

export function runRate(age: Age, read: ReadPercent) {
  return read(`${age}_run`) / 100;
}

export function sprintRate(age: Age, baseSpeed: number, read: ReadPercent) {
  const percent = read(`${age}_sprint`);
  // The sliders display whole percentages. Preserve the exact original
  // 10.30 m/s target at each age's rounded default.
  return percent === (age === "child" ? 194 : 162) ? 10.3 / baseSpeed : percent / 100;
}

export function wearingHood(active = flags.get("PlayerStatus.IsActiveHeadArmor") === 1) {
  return active && flags.text("PlayerStatus.EquipHeadArmor") === BUNNY;
}

let rate = 1;
let changedAt = -Infinity;
let sprinting = false;
let retryAfter = 0;
let lastMap: string | null = null;
let lastAge: Age | null = null;

function release(frame: number) {
  sprinting = false;
  if (rate === 1) return;
  player.clearSpeedRate();
  changedAt = frame;
  rate = 1;
}

// A single mod can own the movement rate. Leave another mod's claim alone.
function apply(next: number, frame: number): boolean {
  if (next === rate) return true;
  // A 100% setting needs no exclusive rate, even during a dusty sprint.
  if (next === 1) {
    release(frame);
    return true;
  }
  if (frame < retryAfter) return false;
  try {
    if (!player.setSpeedRate(next)) return false;
  } catch (error) {
    if (!(error instanceof ArgumentError)) throw error;
    if (!retryAfter) log.warn("Bunny Hood Dash could not set movement speed.", error.message);
    retryAfter = frame + 120;
    return false;
  }
  retryAfter = 0;
  changedAt = frame;
  rate = next;
  return true;
}

export type Motion = { onGround: boolean | null; behaviour: string | null; position: Vec3; velocity: Vec3 };
type ReadMotion = () => Motion | null;

function move(age: Age, frame: number, read: ReadMotion, percent: ReadPercent) {
  if (!wearingHood()) return null;
  const p = read();
  if (!p?.onGround || p.behaviour !== "Walk") return null;
  // Both set and clear take one more update to reach the velocity snapshot.
  // In particular, a boosted walk can look like a run just after release.
  if (frame <= changedAt + 1) return rate === 1 && !sprinting ? null : p;
  const { x, z } = p.velocity;

  // Longshot reports Walk for both gaits. Compare the observed speed to the
  // run at our current rate, so a boosted run cannot trigger its own sprint.
  const fraction = Math.hypot(x, z) / (rate * runSpeed[age]);
  // Exclude slow walking and impulses faster than a normal sprint.
  if (!Number.isFinite(fraction) || fraction < (rate === 1 ? 0.8 : 0.68) || fraction > 1.24) return null;
  const dash = fraction >= (sprinting ? 1.05 : 1.1);
  const next = dash ? sprintRate(age, runSpeed[age] * sprintFactor, percent) : runRate(age, percent);
  if (!apply(next, frame)) return null;
  sprinting = dash;
  return p;
}

export function advance({ dt, frame }: Frame, read: ReadMotion, draw: Draw, percent: ReadPercent = settings.get) {
  const { age, mode, map, loading, timeOfDay } = state();
  if (loading || mode !== "play" || !age || map !== lastMap || age !== lastAge) {
    release(frame);
    clearTrail();
    lastMap = map;
    lastAge = age;
    if (loading || mode !== "play" || !age) return;
  }
  const moving = move(age, frame, read, percent);
  if (!moving) release(frame);
  stepTrail(dt, sprinting ? (moving?.position ?? null) : null, draw, timeOfDay);
}
