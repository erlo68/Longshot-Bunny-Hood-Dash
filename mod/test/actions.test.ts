import type { FakeGame, Tests } from "longshot/testing";
import { surfaceGuard } from "../src/surface.ts";
import { startGaits } from "../src/gaits.ts";
import player from "longshot/player";
import type { Motion } from "../src/motion.ts";

// The fake player reports zero velocity. Feed the recorded speed at the same update boundary.
let velocity = { x: 0, y: 0, z: 0 };
let state: Pick<Motion, "onGround" | "behaviour">;
const hood = "Armor_Child_Mask_Bunny";
const position = { x: 0, y: 1, z: 0 };

function move(g: FakeGame, behaviour: string, speed: number, vertical = 0, onGround = false) {
  state = { behaviour, onGround };
  velocity = { x: speed, y: vertical, z: 0 };
  g.setPlayer({ position, velocity: { x: speed, y: vertical, z: 0 } });
  g.setActor("link", {
    type: "Player",
    position,
    behaviour,
    onGround,
    body: true,
    velocity: { x: speed, y: vertical, z: 0 },
  });
}
async function start(g: FakeGame, age: "child" | "adult" = "child") {
  g.enterMap("test-track", { age });
  g.setEquipment("accessory", hood);
  move(g, "Walk", age === "child" ? 6.75 : 6.74, 0, true);
  g.setGait("run");
  await g.start();
  const refresh = startGaits(
    () => ({ moveTo() {}, setStyle() {}, release() {} }),
    () => state,
    (id) => Number(g.setting(id)),
    () => ({ position, velocity, gait: player.state()?.gait ?? null }),
  );
  await g.frames(3);
  return (key: string, v: number | null) => {
    g.setSetting(key, v);
    refresh(key);
  };
}
export default {
  "a sprint leaving a bank does not reapply the sprint multiplier to its own speed": {
    fake: true,
    async run(g, a) {
      const set = await start(g);
      for (const dt of [1 / 60, 1 / 120]) {
        for (const [percent, target] of [
          [194, 10.3],
          [300, 15.93],
        ]) {
          set("child_sprint", percent);
          move(g, "Walk", target, 0, true);
          g.setGait("sprint");
          await g.frames(18, { dt });
          const full = target / 5.31;
          a.ok(Math.abs(g.speedRate - full) < 0.001, "steady sprint");
          // Cross the lip horizontally, then descend. The fake engine
          // has no floor results, so begin the downward samples two
          // frames before handoff, inside the query timeout.
          const handoff = Math.round(4 / 60 / dt) - 1;
          if (handoff > 3) {
            move(g, "Walk", target, 0);
            await g.frames(handoff - 3, { dt });
          }
          move(g, "Walk", target, -1);
          await g.frames(2, { dt });
          for (let i = 0; i < 3; i++) {
            const previous = g.speedRate;
            await g.frames(1, { dt });
            a.ok(
              Math.abs(previous * g.speedRate * g.speedRate - full) < 0.01,
              "last walk and two controller calls must yield one boost at " +
                1 / dt +
                " Hz, step " +
                i +
                " prev=" +
                previous +
                " next=" +
                g.speedRate,
            );
          }
          move(g, "Fall", target - 0.2, -4);
          await g.frames(1, { dt });
          a.equal(g.speedRate, 1);
        }
      }
    },
  },
  "a dive keeps the swim rate through entry and ascent and clears it on the surfacing request": {
    fake: true,
    async run(g, a) {
      const set = await start(g);
      set("child_swim", 200);
      g.setGait(null);
      move(g, "Swim", 3.3);
      await g.frames(3);
      const play = (name: string) => {
        g.setFaces("link", [name]);
        a.ok(g.playAnimation("link", 0, name), name);
      };
      for (const dt of [1 / 30, 1 / 60, 1 / 120]) {
        play("SwimWait");
        await g.frames(2, { dt });
        a.equal(g.speedRate, 1);
        play("SwimDive");
        await g.frames(1, { dt });
        a.equal(g.speedRate, 2, "dive entry from tread");
        for (const vy of [0.1, -0.5, -6, -3, 0, -4]) {
          velocity.y = vy;
          await g.frames(1, { dt });
          a.equal(g.speedRate, 2, "the dive does not pulse with vertical velocity");
        }
        play("SwimDiveEnd");
        await g.frames(3, { dt });
        a.equal(g.speedRate, 2);
        position.y = -4;
        velocity.y = 5;
        play("SwimRise");
        await g.frames(4, { dt });
        a.equal(g.speedRate, 2, "ascent at depth");
        position.y = 1;
        play("SwimMove");
        await g.frames(1, { dt });
        a.ok(g.speedRate < 1.5, "a stroke just before surfacing releases the dive rate");
        play("SwimRiseEnd");
        await g.frames(3, { dt });
        a.equal(g.speedRate, 1, "surfacing is unboosted");
        velocity.y = 0;
        play("SwimMove");
        await g.frames(12, { dt });
        a.equal(g.speedRate, 2, "the next stroke recovers the swim rate");
      }
    },
  },
  "a shallow rise cuts the boost before a skipped or late surfacing animation": {
    fake: true,
    async run(g, a) {
      for (const dt of [1 / 30, 1 / 60, 1 / 120]) {
        const { hold, reset } = surfaceGuard();
        const stroke = (name: string, y: number, vy: number) => hold(name, y, vy, dt, 3);
        a.ok(stroke("SwimRise", 5, 4), "unknown waterline");
        reset();
        a.ok(!stroke("SwimDive", 12, 0));
        a.ok(!stroke("SwimDive", 10.5, 0.2));
        a.ok(stroke("SwimDiveEndKick", 10.5, 5));
        a.ok(stroke("SwimRise", 11.3, 5.4), "a kick just below the surface");
        a.ok(stroke("SwimRise", 11, 1), "no second burst");
        a.ok(stroke("SwimMove", 12, 3), "first stroke after a skipped surfacing animation");
        a.ok(!stroke("SwimMove", 12, 0));
      }
    },
  },
  "swim follows age, sliders, dash recovery and removal": {
    fake: true,
    async run(g, a) {
      const set = await start(g);
      a.ok(Math.abs(g.speedRate - 1.5) < 0.001, "run rate " + g.speedRate);
      g.setGait(null);
      move(g, "Swim", 3.3);
      const play = async (name: string) => {
        g.setFaces("link", [name]);
        a.ok(g.playAnimation("link", 0, name), name);
        await g.frames(3);
      };
      await play("SwimMove");
      a.equal(g.speedRate, 1.5);
      set("adult_swim", 100);
      await g.frames(2);
      a.equal(g.speedRate, 1.5);
      set("child_swim", 300);
      await g.frames(2);
      a.equal(g.speedRate, 3);
      await play("SwimDash");
      a.equal(g.speedRate, 3);
      await play("SwimMove");
      a.ok(g.speedRate >= 1 && g.speedRate < 1.25, "boost restarts gently");
      await g.frames(80);
      a.equal(g.speedRate, 3);
      await play("SwimDive");
      a.equal(g.speedRate, 3);
      await play("SwimDiveEndKick");
      a.equal(g.speedRate, 1);
      await play("SwimRise");
      a.equal(g.speedRate, 1);
      await play("SwimRiseEnd");
      a.equal(g.speedRate, 1);
      await play("SwimMove");
      await g.frames(8);
      a.equal(g.speedRate, 3);
      set("child_swim", 100);
      await g.frames(2);
      a.equal(g.speedRate, 1);
      set("child_swim", null);
      await g.frames(2);
      a.equal(g.speedRate, 1.5);
      g.setEquipment("accessory", hood, { worn: false });
      await g.frames(2);
      a.equal(g.speedRate, 1);
    },
  },
  "a missing floor result clears early without restoring a boost later": {
    fake: true,
    async run(g, a) {
      await start(g);
      move(g, "Walk", 10.3, 0, true);
      g.setGait("sprint");
      await g.frames(16, { dt: 1 / 120 });
      move(g, "Walk", 10.3, -1);
      await g.frames(6, { dt: 1 / 120 });
      a.equal(g.speedRate, 1);
      await g.frames(2, { dt: 1 / 120 });
      a.equal(g.speedRate, 1);
      move(g, "Fall", 5.2, -4);
      await g.frames(2);
      a.equal(g.speedRate, 1);
    },
  },
  "a seam preserves the run but Fall clears every gait": {
    fake: true,
    async run(g, a) {
      await start(g);
      move(g, "Walk", 6.75, -1);
      await g.frames(1);
      a.ok(Math.abs(g.speedRate - 1.5) < 0.001, "one seam preserves incoming run");
      move(g, "Fall", 6.5, -4);
      await g.frames(2);
      for (const gait of ["walk", "run", "sprint", null] as const) {
        g.setGait(gait);
        a.equal(g.speedRate, 1);
      }
    },
  },
  "carrying a pot or approaching a grotto exit suppresses the run rate": {
    fake: true,
    async run(g, a) {
      await start(g);
      a.equal(g.speedRate, 1.5);
      g.setActor("pot", { type: "Pot", position, lift: "free" });
      await g.frames(2);
      g.setActor("pot", { type: "Pot", position, lift: "carried", lifter: "link" });
      await g.frames(3);
      a.ok(g.speedRate === 1, "carrying");
      g.removeActor("pot");
      await g.frames(3);
      a.equal(g.speedRate, 1.5);
      g.setActor("leaf", { file: "Obj_Plant_MagicBeanLeaf_A_02", position: { x: 1, y: 1, z: 0 } });
      await g.frames(3);
      a.equal(g.speedRate, 1);
      g.removeActor("leaf");
      await g.frames(3);
      a.equal(g.speedRate, 1.5);
    },
  },
} satisfies Tests;
