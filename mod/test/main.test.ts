import { advance, type Motion, type ReadPercent } from "../src/motion.ts";
import { canUseGaits, startGaits } from "../src/gaits.ts";
import type { Draw } from "../src/trail.ts";
import type { Feature, Vec3 } from "longshot";
import { update } from "longshot/game";
import type { FakeGame, Test, Tests } from "longshot/testing";

// Inject motion samples at the update boundary to exercise the fallback.
let action: Pick<Motion, "onGround" | "behaviour"> | null = null;
let speedNow = 0;
// The runner has no asset folder. Track the real particle requests and their
// handle lifetime here. The on-disk PNGs are checked in the game.
type Marker = { id: number; a: Vec3; image?: string; occlude?: string; color: number };
const sprites = new Map<number, Marker>();
let id = 0;
const draw: Draw = (at, options) => {
  const key = ++id;
  const color = (value: string) => parseInt(value.slice(1), 16);
  sprites.set(key, { id: key, a: at, image: options.image, occlude: options.occlude, color: color(options.color!) });
  return {
    moveTo(a) {
      sprites.set(key, { ...sprites.get(key)!, a });
    },
    setStyle(style) {
      sprites.set(key, { ...sprites.get(key)!, color: color(style.color!) });
    },
    release() {
      sprites.delete(key);
    },
  };
};
// The test runner lives outside the mod's settings context. Read the
// actual declared settings through its fake-game API instead.
const percentages =
  (g: FakeGame): ReadPercent =>
  (id) =>
    Number(g.setting(id));
const fake = (run: Test) =>
  ({
    fake: true,
    run: async (g, a) => {
      sprites.clear();
      speedNow = 0;
      action = null;
      if ("setGait" in g) g.removeFeature("player.state.gait" as Feature);
      await g.start();
      const sub = update.on((frame) =>
        advance(
          frame,
          () => {
            const position = g.player()?.position;
            return action && position ? { ...action, position, velocity: { x: speedNow, y: 0, z: 0 } } : null;
          },
          draw,
          percentages(g),
        ),
      );
      try {
        await run(g, a);
      } finally {
        sub.off();
      }
    },
  }) satisfies import("longshot/testing").TestSpec;
const hood = "Armor_Child_Mask_Bunny";

function mask(g: FakeGame, item = hood, worn = true) {
  // The fake engine accepts String64 flags. Nightly 1542 types setFlag as number only.
  Reflect.apply(g.setFlag, g, ["PlayerStatus.EquipHeadArmor", item, { kind: "text" }]);
  g.setFlag("PlayerStatus.IsActiveHeadArmor", Number(worn), { kind: "bool" });
}

function start(g: FakeGame, age: "child" | "adult" = "child") {
  g.enterMap("test-track", { age });
  mask(g);
  action = { behaviour: "Walk", onGround: true };
}

async function sample(g: FakeGame, speed: number, x = 0, dt = 1 / 60) {
  speedNow = speed;
  g.setPlayer({ position: { x, y: 2, z: 0 } });
  await g.frames(1, { dt });
}

const shapes = () => Array.from(sprites.values());

export default {
  "each age has independent live run and sprint sliders, including stock speed and reset": {
    fake: true,
    run: async (g, a) => {
      if (!Reflect.has(g, "setGait")) g.skip("requires Longshot's gait test controls");
      g.enterMap("test-track", { age: "child" });
      g.setPlayer({ position: { x: 0, y: 0, z: 0 } });
      g.setEquipment("accessory", hood);
      g.setSetting("child_run", 300);
      g.setSetting("adult_sprint", 213);
      await g.start();
      const refresh = startGaits(draw, () => ({ onGround: true, behaviour: "Walk" }), percentages(g));
      // settings.changed goes to the mod, not the runner's separate listeners.
      const set = (id: string, value: number | null) => {
        g.setSetting(id, value);
        refresh(id);
      };
      const check = async (run: number, sprint: number) => {
        await g.frames(2);
        for (const [gait, rate] of [
          ["run", run],
          ["sprint", sprint],
          ["walk", 1],
        ] as const) {
          g.setGait(gait);
          a.ok(Math.abs(g.speedRate - rate) < 0.0001, `${gait}: expected ${rate}, got ${g.speedRate}`);
        }
      };
      await check(3, 10.3 / 5.31);
      set("child_sprint", 100);
      await check(3, 1);
      set("adult_run", 100);
      await check(3, 1);
      g.setState({ mode: "loading" });
      await g.frames(1);
      g.enterMap("test-track", { age: "adult" });
      g.setEquipment("accessory", hood);
      await check(1, 2.13);
      set("adult_sprint", 300);
      set("adult_run", 157);
      await check(1.57, 3);
      set("adult_sprint", null);
      set("adult_run", null);
      await check(1.25, 10.3 / 6.372);
      g.setEquipment("accessory", hood, { worn: false });
      await check(1, 1);
      a.equal(g.faults.length, 0);
    },
  },
  "gait rates follow the accessory, age and ground contact without velocity samples": {
    fake: true,
    run: async (g, a) => {
      if (!Reflect.has(g, "setGait")) g.skip("requires Longshot's gait test controls");
      const game = g as FakeGame & {
        setGait(gait: "walk" | "run" | "sprint" | null): void;
        setEquipment(slot: "accessory", item: string | null, options?: { worn: boolean }): void;
      };
      // The fake player has no ground or behaviour readings. Exercise the
      // ordinary listeners with just that actor snapshot and the draw call supplied.
      g.enterMap("test-track", { age: "child" });
      g.setPlayer({ position: { x: 0, y: 0, z: 0 } });
      game.setEquipment("accessory", hood);
      game.setGait("run");
      await g.start();
      a.ok(canUseGaits());
      sprites.clear();
      let reads = 0;
      action = { onGround: true, behaviour: "Walk" };
      startGaits(
        draw,
        () => {
          reads++;
          return action;
        },
        percentages(g),
      );
      const near = (rate: number) => a.ok(Math.abs(g.speedRate - rate) < 0.001, `expected ${rate}, got ${g.speedRate}`);
      await g.frames(2);
      near(1.5);
      game.setGait("walk");
      near(1);
      game.setGait("sprint");
      near(6.75 / 5.31);
      await g.frames(7);
      near(10.3 / 5.31);
      await sample(g, 0, 0.1);
      await sample(g, 0, 0.45);
      a.ok(shapes().length > 0);
      game.setEquipment("accessory", hood, { worn: false });
      await g.frames(2);
      near(1);
      const before = reads;
      await g.frames(45);
      a.equal(reads, before);
      a.equal(shapes().length, 0);
      game.setEquipment("accessory", hood);
      await g.frames(3);
      near(10.3 / 5.31);
      action = { onGround: false, behaviour: "Walk" };
      await g.frames(1);
      near(10.3 / 5.31); // One frame of lost contact can be a seam.
      action = { onGround: false, behaviour: "Fall" };
      await g.frames(1);
      near(1);
      action = { onGround: true, behaviour: "Swim" };
      await g.frames(1);
      near(1);
      action = { onGround: true, behaviour: "Walk" };
      g.setState({ mode: "loading" });
      await g.frames(1);
      g.enterMap("test-track", { age: "adult" });
      game.setGait("run");
      await g.frames(3);
      near(1.25);
      game.setGait("sprint");
      near(6.75 / 6.372);
      await g.frames(7);
      near(10.3 / 6.372);
      game.setEquipment("accessory", "Armor_Child_Mask_Keaton");
      await g.frames(2);
      near(1);
    },
  },
  "missing speed control leaves the mod inactive and warns once": {
    fake: true,
    run: async (g, a) => {
      g.removeFeature("player.clearSpeedRate");
      await g.start();
      start(g);
      await g.frames(10);
      const warnings = g.logs.filter((line) => line.level === "warn" && line.text.includes("player.clearSpeedRate"));
      a.equal(warnings.length, 1);
      a.equal(g.speedRate, 1);
      a.equal(g.faults.length, 0);
    },
  },
  "fallback allows a stock sprint with dust after a triple-speed run": fake(async (g, a) => {
    start(g);
    g.setSetting("child_run", 300);
    g.setSetting("child_sprint", 100);
    await sample(g, 4.5);
    a.equal(g.speedRate, 3);
    await sample(g, 13.5);
    await sample(g, 5.31 * 3);
    a.equal(g.speedRate, 1);
    await sample(g, 5.31, 0.1);
    a.ok(shapes().length > 0);
    await sample(g, 5.31, 0.2);
    mask(g, hood, false);
    await sample(g, 5.31, 0.3);
    await g.frames(40);
    a.equal(shapes().length, 0);
    a.equal(g.speedRate, 1);
  }),
  "fallback reads adult sliders and can return to normal running speed": fake(async (g, a) => {
    start(g, "adult");
    g.setSetting("adult_run", 100);
    g.setSetting("adult_sprint", 300);
    await sample(g, 5.4);
    a.equal(g.speedRate, 1);
    await sample(g, 6.372);
    a.equal(g.speedRate, 3);
    await sample(g, 6.372 * 3, 0.3);
    a.ok(shapes().length > 0);
    g.setSetting("adult_sprint", 173);
    await sample(g, 6.372 * 3, 0.6);
    a.ok(Math.abs(g.speedRate - 1.73) < 0.001);
    await sample(g, 6.372 * 1.73, 0.8);
    await sample(g, 5.4 * 1.73, 1);
    a.equal(g.speedRate, 1);
    await sample(g, 5.4, 1.1);
    await g.frames(40);
    a.equal(shapes().length, 0);
  }),
  "child run, sprint, and return to run without reading the sprint button": fake(async (g, a) => {
    start(g);
    await sample(g, 4.5);
    a.equal(g.speedRate, 1.5);
    await sample(g, 6.75);
    a.equal(shapes().length, 0);
    await sample(g, 5.31 * g.speedRate, 0.12);
    a.ok(Math.abs(g.speedRate * 5.31 - 10.3) < 0.001);
    for (let i = 1; i <= 12; i++) await sample(g, 10.3, 0.12 + i * 0.17);
    a.ok(shapes().length > 3);
    await sample(g, 4.5 * g.speedRate, 2.4);
    a.equal(g.speedRate, 1.5);
    await sample(g, 6.75, 2.5);
    await g.frames(35);
    a.equal(shapes().length, 0);
    a.equal(g.speedRate, 1.5);
  }),
  "one frame of old velocity after a rate change does not cause oscillation": fake(async (g, a) => {
    start(g);
    for (const speed of [4.5, 4.5, 6.75, 6.75]) {
      await sample(g, speed);
      a.equal(g.speedRate, 1.5);
    }
    for (const speed of [7.965, 7.965, 10.3, 10.3]) {
      await sample(g, speed);
      a.ok(Math.abs(g.speedRate * 5.31 - 10.3) < 0.001);
    }
    for (const speed of [8.73, 8.73, 6.75]) {
      await sample(g, speed);
      a.equal(g.speedRate, 1.5);
    }
  }),
  "easing to 80% stick does not reapply the boost from a stale boosted sample": fake(async (g, a) => {
    start(g);
    await sample(g, 4.5);
    await sample(g, 4.5);
    await sample(g, 6.75);
    a.equal(g.speedRate, 1.5);
    // At 80% stick, Child Link walks at 2.97. A rate change takes two
    // updates to show up in the velocity snapshot, including a release.
    let observedRate = g.speedRate;
    for (let i = 0; i < 45; i++) {
      const next = g.speedRate;
      await sample(g, 2.97 * observedRate, i * 0.05);
      observedRate = next;
      a.equal(g.speedRate, 1);
    }
    a.equal(shapes().length, 0);
    await sample(g, 4.5);
    a.equal(g.speedRate, 1.5);
  }),
  "adult has the same targets with different base speeds": fake(async (g, a) => {
    start(g, "adult");
    await sample(g, 5.4);
    a.equal(g.speedRate, 1.25);
    await sample(g, 6.75, 0.1);
    a.equal(shapes().length, 0);
    await sample(g, 6.372 * g.speedRate, 0.2);
    await sample(g, 10.3, 0.4);
    a.ok(Math.abs(g.speedRate * 6.372 - 10.3) < 0.001);
    a.ok(shapes().length > 0);
  }),
  "a hidden, removed or different mask restores stock movement": fake(async (g, a) => {
    start(g);
    for (const [item, worn] of [
      [hood, false],
      ["", false],
      ["Armor_Child_Mask_Keaton", true],
    ] as const) {
      mask(g);
      await sample(g, 4.5);
      a.equal(g.speedRate, 1.5);
      mask(g, item, worn);
      await sample(g, 6.75);
      a.equal(g.speedRate, 1);
      // Even if put back on immediately, ignore the last boosted reading.
      mask(g);
      await sample(g, 6.75);
      a.equal(g.speedRate, 1);
    }
  }),
  "walk, rolls, jumps, swimming, idle and missing actors cannot keep a boost": fake(async (g, a) => {
    start(g);
    await sample(g, 12);
    a.equal(g.speedRate, 1);
    await sample(g, 1.45);
    a.equal(g.speedRate, 1);
    for (const [behaviour, onGround] of [
      ["Walk", false],
      ["Rolling", true],
      ["Swim", true],
      ["Wait", true],
      ["Jump", false],
      ["Walk", null],
    ] as const) {
      action = { behaviour: "Walk", onGround: true };
      await sample(g, 4.5);
      a.equal(g.speedRate, 1.5);
      action = { behaviour, onGround };
      await sample(g, 8);
      a.equal(g.speedRate, 1);
      await sample(g, 4.5);
      a.equal(g.speedRate, 1);
    }
    action = null;
    await sample(g, 5.31);
    a.equal(g.speedRate, 1);
    a.equal(shapes().length, 0);
  }),
  "sprint dust stays in the world and fades after hiding the hood": fake(async (g, a) => {
    start(g);
    await sample(g, 5.31);
    await sample(g, 10.3, 0.17);
    const puff = shapes()[0];
    a.equal(puff.occlude, "hide");
    a.match(puff.image!, /^dust\/puff[012]\.png$/);
    mask(g, hood, false);
    await sample(g, 10.3, 0.34);
    a.equal(g.speedRate, 1);
    await g.frames(10);
    const faded = shapes()[0];
    a.equal(puff.id, faded.id);
    a.ok(faded.a.y > puff.a.y && faded.a.x < puff.a.x);
    a.ok((faded.color & 255) < (puff.color & 255));
    await g.frames(24);
    a.equal(shapes().length, 0);
  }),
  "steady travel gives a bounded trail at 30 and 120 fps, with no teleport streak": fake(async (g, a) => {
    start(g);
    await sample(g, 5.31);
    let x = 0;
    for (const fps of [30, 120]) {
      for (let i = 0; i < fps; i++) {
        x += 10.3 / fps;
        await sample(g, 10.3, x, 1 / fps);
        a.ok(shapes().length <= 22);
      }
      a.ok(shapes().length >= 12);
    }
    const before = shapes().length;
    await sample(g, 10.3, x + 50);
    a.ok(shapes().length <= before);
    await sample(g, 0, x + 50);
    a.equal(g.speedRate, 1);
    await g.frames(34);
    a.equal(shapes().length, 0);
  }),
  "pause, load and title changes release the rate and all shapes": fake(async (g, a) => {
    for (const mode of ["paused", "loading", "title"] as const) {
      start(g);
      await sample(g, 5.31);
      await sample(g, 10.3, 0.17);
      a.ok(shapes().length > 0);
      g.setState({ mode });
      await g.frames(1);
      a.equal(g.speedRate, 1);
      a.equal(shapes().length, 0);
      await g.frames(1);
      a.equal(g.speedRate, 1);
    }
  }),
} satisfies Tests;
