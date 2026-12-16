import type { BillboardOptions, Vec3, WorldShape } from "longshot";
import { enabled } from "longshot/dev";
import log from "longshot/log";

type Sprite = Pick<WorldShape, "moveTo" | "setStyle" | "release">;
export type Draw = (at: Vec3, options: BillboardOptions) => Sprite;

interface Puff {
  shape: Sprite;
  base: Vec3;
  drift: Vec3;
  life: number;
  age: number;
  opacity: number;
  tint: string;
}

const puffs: Puff[] = [];
const spacing = 0.53;
let previous: Vec3 | null = null;
let remaining = 0;
let step = 0;

export function trailActive() {
  return previous !== null || puffs.length > 0;
}

export function clearTrail() {
  for (const p of puffs) p.shape.release();
  puffs.length = 0;
  previous = null;
  remaining = 0;
}

// World billboards receive no scene lighting. Cool and darken new puffs
// through dusk, and return to the texture's daylight colour through dawn.
function daylight(hour: number | null) {
  const sun = hour === null ? 1 : Math.max(0, Math.min(1, Math.min(hour - 5, 20 - hour) / 2));
  return "#" + [140, 155, 190].map((n) => hex(n + (255 - n) * sun)).join("");
}

const hex = (n: number) => Math.round(n).toString(16).padStart(2, "0");

function spawn(draw: Draw, at: Vec3, dx: number, dz: number, tint: string) {
  // Alternate sides of the track. A smaller puff lifts off the outside edge.
  const side = step++ % 2 ? 1 : -1;
  for (const small of [false, true]) {
    const lateral = side * (small ? 0.18 : 0.075);
    const spread = side * (small ? 0.62 : 0.25);
    const height = (small ? 0.19 : 0.43) * (0.85 + Math.random() * 0.3);
    const base = {
      x: at.x - dx * 0.19 + dz * lateral,
      y: at.y - height * 0.12 + 0.025,
      z: at.z - dz * 0.19 - dx * lateral,
    };
    const opacity = small ? 0.6 : 0.83;
    const shape = draw(base, {
      image: "dust/puff" + ((step + Number(small)) % 3) + ".png",
      size: height,
      color: tint + hex(255 * opacity),
      occlude: "hide",
      maxDistance: 28,
    });
    // Trace only transitions in dev runs. The real game's test runner has
    // access to the mod log but cannot inspect the renderer's shape list.
    if (!puffs.length && enabled()) log.debug("Dust billboard created");
    puffs.push({
      shape,
      base,
      tint,
      opacity,
      age: 0,
      life: (small ? 0.3 : 0.45) + Math.random() * 0.06,
      drift: {
        x: dz * spread - dx * 0.35,
        y: (small ? 0.7 : 0.35) + Math.random() * 0.26,
        z: -dx * spread - dz * 0.35,
      },
    });
  }
}

export function stepTrail(dt: number, at: Vec3 | null, draw: Draw, hour: number | null) {
  for (let i = puffs.length - 1; i >= 0; --i) {
    const p = puffs[i];
    p.age += dt;
    if (p.age >= p.life) {
      p.shape.release();
      puffs.splice(i, 1);
      if (!puffs.length && enabled()) log.debug("Dust trail faded");
      continue;
    }
    const t = p.age / p.life;
    const travel = p.age * (1 - 0.4 * t);
    p.shape.moveTo({
      x: p.base.x + travel * p.drift.x,
      y: p.base.y + travel * p.drift.y,
      z: p.base.z + travel * p.drift.z,
    });
    p.shape.setStyle({ color: p.tint + hex(255 * p.opacity * (1 - t * t * (3 - 2 * t))) });
  }

  // Space by distance travelled, interpolating low-FPS frames. Never bridge
  // a stop, teleport or load with a line of dust.
  const from = previous;
  previous = at;
  if (!at || !from) {
    remaining = 0;
    return;
  }
  const x = at.x - from.x,
    z = at.z - from.z;
  const length = Math.hypot(x, z);
  if (length > 2.5 || Math.abs(at.y - from.y) > 1) {
    remaining = 0;
    return;
  }
  if (length < 0.001) return;
  while (remaining < length) {
    const t = remaining / length;
    spawn(
      draw,
      { x: from.x + x * t, y: from.y + (at.y - from.y) * t, z: from.z + z * t },
      x / length,
      z / length,
      daylight(hour),
    );
    remaining += spacing;
  }
  remaining -= length;
}
