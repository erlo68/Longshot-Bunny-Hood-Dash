import { setEquipment, setEquipmentWorn } from "longshot/items";
import type { Tests } from "longshot/testing";
import { canUseGaits } from "../src/gaits.ts";

// Opt-in, disposable Child Link save. See the project README for the required
// host stick input. This runs alongside src/main.ts without a second listener.
export default {
  "production entry boosts a run, settles at partial stick and draws sprint dust": {
    game: true,
    timeout: 1800,
    async run(g, a) {
      await g.loadSave("bunny-hood-track");
      a.equal(g.state().age, "child");
      const native = canUseGaits();
      const near = (target: number, gait?: "walk" | "run" | "sprint") => {
        const p = g.player();
        const v = p?.velocity;
        const speed = v ? Math.hypot(v.x, v.z) : NaN;
        a.ok(Math.abs(speed - target) < 0.14, `frame ${g.frame}: expected ${target}, got ${speed}`);
        if (native && gait) a.equal(p && Reflect.get(p, "gait"), gait, `frame ${g.frame}: expected ${gait}`);
      };
      const logged = (text: string, since: number) =>
        g.logs.some((line) => line.frame >= since && line.text.includes(text));

      a.ok(setEquipment("accessory", "Armor_Child_Mask_Bunny"), "test save needs the Bunny Hood");
      await g.frames(10);
      a.ok(setEquipmentWorn("accessory", true));
      await g.frames(35);
      near(6.75, "run");
      if (native) a.ok(logged("Using Longshot gait rates", 0), "the mod did not select gait rates");

      const walk = g.replay("0:LY=0.8/80");
      await g.frames(45);
      for (let i = 0; i < 30; i++) {
        near(2.97, "walk");
        await g.frames(1);
      }
      await walk;
      await g.frames(32);
      near(6.75, "run");
      const sprintFrame = g.frame;
      const sprint = g.replay("0:LUP+A/90");
      await g.frames(86);
      near(10.3, "sprint");
      const lastSprintSample = g.frame;
      a.ok(logged("Dust billboard created", sprintFrame), "no sprint billboard");
      a.ok(!logged("Dust trail faded", sprintFrame), "dust disappeared during the sprint");
      await sprint;
      await g.frames(45);
      near(6.75, "run");
      a.ok(logged("Dust trail faded", lastSprintSample + 1), "no fade after the sprint");
      a.ok(setEquipmentWorn("accessory", false));
      await g.frames(12);
      // With our rates released Longshot may stop classifying gait. Check
      // actual speed, then prove the hood can restart it from that state.
      near(4.5);
      a.ok(setEquipmentWorn("accessory", true));
      await g.frames(12);
      near(6.75, "run");
      a.ok(setEquipmentWorn("accessory", false));
      await g.frames(12);
      near(4.5);
      a.equal(g.faults.length, 0);
    },
  },
} satisfies Tests;
