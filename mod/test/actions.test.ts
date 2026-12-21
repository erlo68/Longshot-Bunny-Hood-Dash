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
          [265, 14.0715],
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
              // Longshot leaves a carried speed above 15 m/s unscaled.
              target > 15 ? g.speedRate === full : Math.abs(previous * g.speedRate * g.speedRate - full) < 0.01,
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
  "a steady maximum sprint follows gait across a long contact gap and releases on Fall": {
    fake: true,
    async run(g, a) {
      const set = await start(g);
      set("child_sprint", 300);
      for (const dt of [1 / 60, 1 / 120]) {
        move(g, "Walk", 15.92, 0, true);
        g.setGait("sprint");
        await g.frames(24, { dt });
        // Link stays in Walk longer than either edge timer on a bank.
        move(g, "Walk", 15.92, -3.5);
        for (let i = 0; i < Math.round(0.23 / dt); i++) {
          await g.frames(1, { dt });
          a.equal(g.speedRate, 3, "hold while the controller still requests sprint");
        }
        move(g, "Walk", 15.9, -1, true);
        await g.frames(1, { dt });
        a.equal(g.speedRate, 3);
        move(g, "Fall", 15.7, -4);
        await g.frames(1, { dt });
        a.equal(g.speedRate, 1);
      }
    },
  },
  "a fast manual roll can ease below the scaling cutoff without a second full boost": {
    fake: true,
    async run(g, a) {
      const set = await start(g);
      set("child_sprint", 300);
      const entry = 15.805;
      g.setGait("sprint");
      move(g, "Walk", entry, 0, true);
      await g.frames(24);
      move(g, "Rolling", entry, 0, true);
      await g.frames(2);
      // The fake controller exposes the rate. Reproduce the two calls
      // while the requested roll speed is still in the sprint band.
      const rate = g.speedRate;
      const step = (speed: number) => {
        const intermediate = speed * rate;
        return intermediate > 15 ? intermediate : intermediate * rate;
      };
      a.ok(Math.abs(step(5.625) - entry) < 0.02, "carry the measured sprint speed");
      const exit = step(5.21);
      a.ok(exit > 14 && exit <= entry, "ease out of the roll without a forward skip");
      g.setGait("run");
      a.ok(Math.abs(4.5 * g.speedRate - entry) < 0.02, "the first run step keeps its own rate");
    },
  },
  "rolling off a ledge carries the last clean air speed into Rolling or Walk on contact": {
    fake: true,
    async run(g, a) {
      const set = await start(g);
      set("child_sprint", 300);
      const play = (name: string) => {
        g.setFaces("link", [name]);
        a.ok(g.playAnimation("link", 0, name), name);
      };
      for (const dt of [1 / 60, 1 / 120]) {
        for (const direct of [false, true]) {
          g.setGait("sprint");
          move(g, "Walk", 15.83, 0, true);
          await g.frames(24, { dt });
          play("Rolling");
          move(g, "Rolling", 15.8, 0, true);
          await g.frames(4, { dt });
          move(g, "Rolling", 14, -6);
          await g.frames(Math.round(0.3 / dt), { dt });
          a.equal(g.speedRate, 1, "no sprint rate during the drop");
          g.setGait("run");
          a.equal(g.speedRate, 1, "no run rate during the drop");
          g.setGait(null);
          move(g, "Rolling", 17.03, -3.9);
          await g.frames(1, { dt });
          if (!direct) {
            move(g, "Rolling", 5.47, -1.2, true);
            // Read the contact request before the roll's final easing step.
            await g.frames(1, { dt });
            g.setGait("sprint");
            a.ok(Math.abs(5.625 * g.speedRate * g.speedRate - 14) < 0.02, "resume from before impact");
            g.setGait(null);
            await g.frames(2, { dt });
          }
          play("Move");
          if (direct) {
            g.setGait("run");
            a.equal(g.speedRate, 1, "Move alone does not confirm contact");
            g.setGait(null);
          }
          move(g, "Walk", 4.41, -1, true);
          await g.frames(1, { dt });
          g.setGait("run");
          a.ok(Math.abs(4.5 * g.speedRate - 14) < 0.02, "keep the approach speed through the first run step");
        }
      }
    },
  },
  "a manual roll requested in the air remembers the approach beyond the animation timeout": {
    fake: true,
    async run(g, a) {
      const set = await start(g);
      set("child_sprint", 300);
      for (const dt of [1 / 60, 1 / 120]) {
        g.setGait("sprint");
        move(g, "Walk", 15.89, 0, true);
        await g.frames(24, { dt });
        move(g, "Walk", 15.89, -1.3);
        await g.frames(1, { dt });
        g.setFaces("link", ["Rolling", "Move"]);
        a.ok(g.playAnimation("link", 0, "Rolling"));
        move(g, "Rolling", 15.86, -4);
        await g.frames(Math.round(0.16 / dt), { dt });
        a.equal(g.speedRate, 1);
        g.setGait(null);
        move(g, "Rolling", 16.4, -3.4);
        await g.frames(1, { dt });
        move(g, "Rolling", 5.5, -1.1, true);
        await g.frames(1, { dt });
        g.setGait("sprint");
        a.ok(Math.abs(5.625 * g.speedRate * g.speedRate - 15.86) < 0.02);
        a.ok(g.playAnimation("link", 0, "Move"));
      }
    },
  },
  "a descending roll exit keeps its pace through a brief contact and gait gap": {
    fake: true,
    async run(g, a) {
      const set = await start(g);
      set("child_sprint", 300);
      const dt = 0.01;
      g.setGait("sprint");
      move(g, "Walk", 15.9, 0, true);
      await g.frames(24, { dt });
      move(g, "Rolling", 15.9, 0, true);
      await g.frames(4, { dt });
      g.setGait("run");
      move(g, "Walk", 15.53, -5.41, true);
      await g.frames(4, { dt });
      move(g, "Walk", 16.51, -5.75);
      await g.frames(1, { dt });
      a.ok(Math.abs(g.speedRate * 4.5 - 15.9) < 0.02);
      g.setGait(null);
      move(g, "Walk", 16.57, -6.06);
      await g.frames(2, { dt });
      move(g, "Walk", 15.5, -1.24, true);
      await g.frames(1, { dt });
      g.setGait("run");
      a.ok(Math.abs(g.speedRate * 4.5 - 15.9) < 0.02);
    },
  },
  "an airborne roll releases a compounding rate and restores only its entry speed": {
    fake: true,
    async run(g, a) {
      await start(g);
      g.setGait("sprint");
      move(g, "Walk", 7.145, 0, true);
      await g.frames(12);
      move(g, "Rolling", 7.13, 0, true);
      await g.frames(3);
      move(g, "Rolling", 8.04, -0.58);
      await g.frames(1);
      a.equal(g.speedRate, 1);
      await g.frames(3);
      move(g, "Rolling", 5.6, -0.6, true);
      await g.frames(1);
      a.ok(Math.abs(5.625 * g.speedRate * g.speedRate - 7.145) < 0.02);
    },
  },
  "a maximum uphill sprint is projected onto the ramp once during the roll": {
    fake: true,
    async run(g, a) {
      const set = await start(g);
      set("child_sprint", 300);
      g.setGait("sprint");
      move(g, "Walk", 14.619, 6.273, true);
      await g.frames(24);
      move(g, "Rolling", 14.48, 6.57, true);
      await g.frames(2);
      a.ok(Math.abs(5.625 * g.speedRate * g.speedRate - Math.hypot(14.619, 6.273)) < 0.02);
      g.setGait("run");
      a.ok(Math.abs(4.5 * g.speedRate - 14.619) < 0.02, "exit stays horizontal");
    },
  },
  "a steady landing roll boosts the fresh request once and cannot multiply an airborne sprint": {
    fake: true,
    async run(g, a) {
      const set = await start(g);
      set("child_sprint", 300);
      const pace = 13.349;
      const dt = 1 / 120;
      g.setGait("sprint");
      move(g, "Walk", pace, 0, true);
      await g.frames(24, { dt });
      move(g, "Rolling", pace, 0, true);
      await g.frames(12, { dt });
      const first = 5.625 * g.speedRate;
      a.ok(g.speedRate <= 1, "carried sprint gains no speed");
      a.ok(first >= 4.5 * 0.8 && first < 4.5 * 1.09);
      g.setGait("run");
      a.ok(Math.abs(first * g.speedRate - pace) < 0.02);
      move(g, "Rolling", 20.535, -1.92);
      await g.frames(1, { dt });
      a.equal(g.speedRate, 1, "clear both rates even if the overshoot crossed 15 m/s");
      g.setGait("sprint");
      a.equal(g.speedRate, 1);
    },
  },
  "the last roll step eases without reducing the following run rate": {
    fake: true,
    async run(g, a) {
      const set = await start(g);
      set("child_sprint", 300);
      const dt = 1 / 120;
      g.setGait("sprint");
      move(g, "Walk", 15.9, 0, true);
      await g.frames(24, { dt });
      move(g, "Rolling", 15.9, 0, true);
      await g.frames(54, { dt });
      a.ok(Math.abs(5.625 * 1.11 * g.speedRate * g.speedRate - 15.9) < 0.2);
      await g.frames(1, { dt });
      a.ok(Math.abs(5.625 * g.speedRate * g.speedRate - 15.9) < 0.02);
      g.setGait("run");
      a.ok(Math.abs(4.5 * g.speedRate - 15.9) < 0.02);
    },
  },
  "a landing roll waits for contact, keeps its pace and eases back into sprint": {
    fake: true,
    async run(g, a) {
      const set = await start(g);
      set("child_sprint", 300);
      for (const dt of [1 / 60, 1 / 120]) {
        const play = (name: string) => {
          g.setFaces("link", [name]);
          a.ok(g.playAnimation("link", 0, name), name);
        };
        move(g, "Walk", 15.93, 0, true);
        g.setGait("sprint");
        await g.frames(24, { dt });
        play("Fall");
        move(g, "Fall", 9, -11);
        await g.frames(3, { dt });
        a.equal(g.speedRate, 1);
        // Do not turn the impact spike into a launch or boost a falling step.
        move(g, "Fall", 18, -16);
        await g.frames(1, { dt });
        play("Rolling");
        a.equal(g.speedRate, 1);
        move(g, "Rolling", 0, 0, true);
        await g.frames(4, { dt });
        const carried = 5.625 * g.speedRate * g.speedRate;
        a.ok(Math.abs(carried - 9) < 0.02, "landing pace " + carried);
        play("Move");
        move(g, "Walk", 9, 0, true);
        g.setGait("run");
        await g.frames(Math.round(0.1 / dt), { dt });
        a.ok(Math.abs(g.speedRate * 4.5 - 9) < 0.02, "keep pace through the run request");
        g.setGait("sprint");
        let speed = g.speedRate * 5.31;
        a.ok(Math.abs(speed - 9) < 0.02, "sprint starts at the exit speed");
        for (let i = 0; i < Math.round(0.16 / dt); i++) {
          move(g, "Walk", speed, 0, true);
          await g.frames(1, { dt });
          const next = g.speedRate * 5.31;
          a.ok(next >= speed - 0.01 && next <= speed + 115 * dt, "smooth ramp " + speed + " -> " + next);
          speed = next;
        }
        a.ok(Math.abs(speed - 15.93) < 0.02, "back to full sprint");
      }
    },
  },
  "a landing roll at stock settings does not start a speed boost": {
    fake: true,
    async run(g, a) {
      const set = await start(g);
      set("child_run", 100);
      set("child_sprint", 100);
      g.setGait("sprint");
      move(g, "Fall", 6, -15);
      await g.frames(3);
      move(g, "Rolling", 5.625, 0, true);
      await g.frames(3);
      a.equal(g.speedRate, 1);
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
  "a second swim dash uses the measured first launch while a stroke still carries momentum": {
    fake: true,
    async run(g, a) {
      const set = await start(g);
      set("child_swim", 200);
      const dt = 1 / 120;
      g.setGait(null);
      move(g, "Swim", 6.54);
      g.setFaces("link", ["SwimMove", "SwimDash"]);
      a.ok(g.playAnimation("link", 0, "SwimMove"));
      await g.frames(3, { dt });
      a.ok(g.playAnimation("link", 0, "SwimDash"));
      a.equal(g.speedRate, 2);
      move(g, "Swim", 12.94);
      await g.frames(4, { dt });
      a.ok(g.playAnimation("link", 0, "SwimMove"));
      move(g, "Swim", 8.96);
      await g.frames(4, { dt });
      a.ok(g.playAnimation("link", 0, "SwimDash"));
      // The fake game dispatches the animation after the next update.
      await g.frames(1, { dt });
      a.ok(Math.abs(8.96 * g.speedRate - 12.94) < 0.02, "use the first dash's peak on a repeat");
      await g.frames(48, { dt });
      a.ok(g.speedRate > 1.9 && g.speedRate <= 2);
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
