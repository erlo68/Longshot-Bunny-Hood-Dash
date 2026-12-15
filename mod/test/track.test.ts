import { setEquipment, setEquipmentWorn } from "longshot/items";
import type { Tests } from "longshot/testing";

// Opt-in, disposable Child Link save. See the project README for the required
// host stick input. This runs alongside src/main.ts without a second listener.
export default {
  "production entry boosts a run, settles at partial stick and draws sprint dust": {
    game: true,
    timeout: 1800,
    async run(g, a) {
      await g.loadSave("bunny-hood-track");
      a.equal(g.state().age, "child");
      const near = (target: number) => {
        const v = g.player()?.velocity;
        const speed = v ? Math.hypot(v.x, v.z) : NaN;
        a.ok(Math.abs(speed - target) < 0.14, `frame ${g.frame}: expected ${target}, got ${speed}`);
      };
      const logged = (text: string, since: number) =>
        g.logs.some((line) => line.frame >= since && line.text.includes(text));

      a.ok(setEquipment("accessory", "Armor_Child_Mask_Bunny"), "test save needs the Bunny Hood");
      await g.frames(10);
      a.ok(setEquipmentWorn("accessory", true));
      await g.frames(35);
      near(6.75);

      const walk = g.replay("0:LY=0.8/80");
      await g.frames(45);
      for (let i = 0; i < 30; i++) {
        near(2.97);
        await g.frames(1);
      }
      await walk;
      await g.frames(32);
      near(6.75);
      const sprintFrame = g.frame;
      const sprint = g.replay("0:LUP+A/90");
      await g.frames(86);
      near(10.3);
      const lastSprintSample = g.frame;
      a.ok(logged("Dust billboard created", sprintFrame), "no sprint billboard");
      a.ok(!logged("Dust trail faded", sprintFrame), "dust disappeared during the sprint");
      await sprint;
      await g.frames(45);
      near(6.75);
      a.ok(logged("Dust trail faded", lastSprintSample + 1), "no fade after the sprint");
      a.ok(setEquipmentWorn("accessory", false));
      await g.frames(12);
      near(4.5);
      a.equal(g.faults.length, 0);
    },
  },
} satisfies Tests;
