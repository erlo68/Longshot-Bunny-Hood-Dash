import { surfaceGuard } from "./surface.ts";
import { dropGuard } from "./ground.ts";
import { actionGuard, boostedSwim } from "./actionGuard.ts";
import { has, type ActorInfo, type Age, type Event, type Feature, type PlayerState } from "longshot";
import { mapLoaded, mapLoading, state, update } from "longshot/game";
import items from "longshot/items";
import player from "longshot/player";
import { get } from "longshot/settings";
import { BUNNY, runRate, sprintRate, wearingHood, type ReadPercent } from "./motion.ts";
import { clearTrail, stepTrail, trailActive, type Draw } from "./trail.ts";

// Keep optional APIs behind the feature check. Named imports of new exports
// would prevent the mod from loading on builds without them.
export function canUseGaits() {
  return [
    "player.state.gait",
    "player.speeds",
    "player.actor",
    "items.equipmentWorn",
    "items.equipmentChanged",
    "game.mapLoading",
    "game.mapLoaded",
  ].every((key) => has(key as Feature));
}

type GaitPlayer = {
  actor(): ActorInfo | null;
  state(): (PlayerState & { gait: "walk" | "run" | "sprint" | null }) | null;
  speeds(): { run: number; sprint: number } | null;
  setSpeedRate(rate: number, options: { gait: "run" | "sprint" }): boolean;
};

type ReadActor = () => Pick<ActorInfo, "onGround" | "behaviour"> | null;
const link = player as GaitPlayer & typeof player;

export function startGaits(
  draw: Draw,
  readActor: ReadActor = link.actor,
  percent: ReadPercent = get,
  readState: () => Pick<PlayerState, "gait" | "position" | "velocity"> | null = link.state,
) {
  const { equipmentChanged } = items as typeof items & {
    equipmentChanged: Event<{ slot: string; item: string | null }>;
  };
  const drops = dropGuard();
  const surface = surfaceGuard();
  let worn: boolean | undefined;
  let age: Age | null = null;
  let held = false;
  let swimHeld = false;
  let swimFrame = -1;
  let swimRate = 1;
  let activeSwimRate = 1;
  let lastBurstSpeed: number | null = null;
  let swimDt = 0;
  let dashElapsed: number | null = null;
  let dashExit: number | null = null;
  let resurfacing = false;
  let swimBlend: { start: number; elapsed: number } | null = null;
  const settleSeconds = 0.08;
  type Moving = "run" | "sprint";
  type Entry = { frame: number; speed: number; gait: Moving };
  let baseRun = 0,
    baseSprint = 0;
  let run = 1,
    sprint = 1;
  let armedRun = 0,
    armedSprint = 0;
  let firstRunFrame = false;
  let missingGait = 0;
  let lastGait: Moving | null = null;
  let entry: Entry | null = null;
  let movementFrame = -1;
  let grounded = false;
  let runUp: { source: Entry; elapsed: number } | null = null;
  let pendingRoll: { source: Entry; elapsed: number; ledge: boolean } | null = null;
  let action: "jump" | "roll" | null = null;
  let origin: Entry | null = null;
  let recovery: { kind: "land" | "roll" | "turn"; target: number; time: number } | null = null;
  let lastAirSpeed = 0,
    beforeContact = 0;
  let airWalk = 0;
  let edge: { source: Entry; elapsed: number; carry: boolean; split: boolean } | null = null;

  function suspendRates() {
    if (held || swimHeld || action || edge) player.clearSpeedRate();
    swimHeld = held = false;
    action = null;
    edge = null;
  }

  function release() {
    swimFrame = -1;
    activeSwimRate = 1;
    dashElapsed = dashExit = null;
    lastBurstSpeed = null;
    resurfacing = false;
    swimBlend = null;
    drops.reset();
    suspendRates();
    entry = null;
    origin = null;
    recovery = null;
    runUp = null;
    pendingRoll = null;
    lastAirSpeed = beforeContact = 0;
    firstRunFrame = false;
    missingGait = 0;
    lastGait = null;
  }

  function applySwim(rate = swimRate) {
    if (held || origin || recovery || action || edge || pendingRoll || lastGait) release();
    if (swimRate === 1 || (swimHeld && activeSwimRate === rate)) return;
    if (!player.setSpeedRate(rate)) {
      release();
      return;
    }
    swimHeld = true;
    activeSwimRate = rate;
  }

  function leaveDash() {
    // The first stroke takes the actual, already boosted dash speed as
    // input. Let the game carry that speed once, even on an early exit.
    dashElapsed = null;
    dashExit = swimRate > 1 ? 0 : null;
    applySwim(1);
  }

  function stepSwim(body: string, speed: number, dt: number) {
    if (body !== "SwimMove") {
      swimBlend = null;
      resurfacing = false;
      dashExit = null;
      if (body === "SwimDash" && swimRate > 1) {
        lastBurstSpeed = null;
        // On 1.1.1 the dash lasts about 0.85 s. The first stroke is
        // committed before its body event. Count from the animation
        // request, allowing a small fraction of a step for frame jitter.
        const elapsed = dashElapsed ?? 0;
        dashElapsed = elapsed + dt;
        // A held or chained dash can outlast the usual exit window.
        const leaving = elapsed >= 50 / 60 - 0.05 * dt && elapsed < 0.85 + 2 * dt;
        applySwim(leaving ? 1 : swimRate);
        return;
      }
      dashElapsed = null;
      applySwim();
      lastBurstSpeed = swimHeld && Number.isFinite(speed) ? speed : null;
      return;
    }
    if (dashElapsed !== null) leaveDash(); // Also works without body events.
    if (dashExit !== null) {
      // At full stick the dash is about 1.5 times a stroke. Its inherited
      // speed decays with a roughly 180 ms time constant. Only boost the
      // returning stroke's share, never the portion left from the dash.
      dashExit += dt;
      const carry = Math.exp(-dashExit / 0.18);
      const stroke = 1 - carry;
      const share = stroke / (stroke + 1.5 * swimRate * carry);
      if (carry < 0.001 || speed <= 0.1) dashExit = null;
      applySwim(dashExit === null ? swimRate : 1 + (swimRate - 1) * share);
      return;
    }
    if (resurfacing) {
      // The game handled the ascent. Start from its unboosted stroke.
      swimBlend = swimRate > 1 ? { start: 1, elapsed: 0 } : null;
      resurfacing = false;
    } else if (lastBurstSpeed !== null && swimHeld && speed > 0.1 && Number.isFinite(speed)) {
      // Both actions share a multiplier. Compare their actual horizontal
      // speeds once, then let the game's own stroke deceleration continue.
      // Bound the correction so a wall or a turn can't amplify the boost.
      const ratio = Math.max(0.85, Math.min(1.15, lastBurstSpeed / speed));
      const start = Math.max(1, Math.min(4, activeSwimRate * ratio));
      swimBlend = { start, elapsed: 0 };
    }
    lastBurstSpeed = null;
    if (!swimBlend || speed <= 0.1) {
      swimBlend = null;
      applySwim();
      return;
    }
    swimBlend.elapsed += dt;
    const t = Math.min(1, swimBlend.elapsed / settleSeconds);
    const rate = swimBlend.start + (swimRate - swimBlend.start) * t;
    if (t >= 1) swimBlend = null;
    applySwim(t >= 1 ? swimRate : rate);
  }

  function config(currentAge: Age) {
    const speeds = link.speeds();
    baseRun = speeds?.run ?? 0;
    baseSprint = speeds?.sprint ?? 0;
    run = runRate(currentAge, percent);
    sprint = speeds && speeds.sprint > 0 ? sprintRate(currentAge, speeds.sprint, percent) : 1;
    const swim = percent(currentAge === "child" ? "child_swim" : "adult_swim");
    swimRate = swim / 100;
  }

  function reset() {
    surface.reset();
    guard.reset();
    release();
    clearTrail();
    worn = undefined;
    age = null;
    baseRun = baseSprint = 0;
  }

  // On 1.1.1 a jump asks for full run speed, while Rolling asks for
  // 1.25 times that speed (5.625 child / 6.75 adult), in the sprint band.
  // Compute one multiplier from the incoming horizontal speed. Never use
  // the result of a scaled action as input to its next frame.
  function rateFor(speed: number, rolling = false) {
    const rate = Math.max(0.25, Math.min(4, speed / (baseRun * (rolling ? 1.25 : 1))));
    // Below Longshot's 15 m/s scaling ceiling a boosted roll behaves
    // like two applications (1.20 x 1.20 gave 8.08 instead of 6.75).
    // Split the multiplier there. At 15.9 m/s only one applied.
    return rolling && rate > 1 && speed <= 15 ? Math.sqrt(rate) : rate;
  }

  function remember(frame: number, speed: number, gait: Moving | null): Entry | null {
    if (!gait || !(baseRun > 0) || !Number.isFinite(speed) || speed < baseRun * 0.8) return null;
    if ((gait === "sprint" ? sprint : run) <= 1) return null;
    return { frame, speed, gait };
  }

  function applyRates(speed: number, fixedRun?: number, nextSprint = sprint) {
    if (!(baseRun > 0)) {
      release();
      return;
    }
    // A takeoff request can precede both the animation and Jump behaviour.
    // While sprinting only, prepare the unused run slot from actual XZ speed.
    // During normal running the run slider must stay independent of velocity.
    let launch = fixedRun ?? run;
    if (fixedRun === undefined && lastGait === "sprint") {
      launch = sprint > 1 && Number.isFinite(speed) && speed >= baseRun * 0.8 ? rateFor(speed) : 1;
    }
    if (held && Math.abs(armedRun - launch) * baseRun < 0.02 && armedSprint === nextSprint) return;
    if (
      !link.setSpeedRate(launch, { gait: "run" }) ||
      ((!held || armedSprint !== nextSprint) && !link.setSpeedRate(nextSprint, { gait: "sprint" }))
    ) {
      player.clearSpeedRate();
      release();
      return;
    }
    held = true;
    armedRun = launch;
    armedSprint = nextSprint;
  }

  // Prepare the inactive sprint slot at the speed of the run. The game
  // has already requested the first sprint step when the gait changes.
  function sprintFrom(rate: number) {
    if (run <= 1 || sprint <= 1 || !(baseSprint > 0)) return sprint;
    return Math.max(1, Math.min(sprint, (rate * baseRun) / baseSprint));
  }

  function groundRates(speed: number, dt: number, prior: Entry | null, level: boolean) {
    if (lastGait === "run") {
      applyRates(speed, run, sprintFrom(run));
      return;
    }
    if (lastGait !== "sprint" || !held || firstRunFrame) {
      applyRates(speed);
      return;
    }
    // A turn can reverse the transition halfway through. Resume from
    // the rate already prepared, leaving the measured velocity out of
    // the acceleration calculation so collisions don't feed back into it.
    const start = sprintFrom(run);
    const step = (sprint - start) * Math.min(1, dt / 0.09);
    const next = Math.min(sprint, Math.max(start, armedSprint) + step);

    // Just before dropping out of sprint, the controller can still ask
    // for up to 1.09x base run. Reserve headroom on deceleration only.
    // Keep the full measured launch rate for steady sprints and ledges.
    const top = baseSprint * sprint;
    const braking =
      level &&
      prior?.gait === "sprint" &&
      speed >= top * 0.9 &&
      speed < prior.speed - top * 0.012 &&
      speed > baseRun * run;
    const limit = braking && sprint > 1 ? rateFor(Math.min(speed, top / 1.09)) : undefined;
    applyRates(speed, limit, next);
  }

  // Jump can follow Rolling directly. Use the fixed roll entry, never
  // the overshoot at the end of the animation or a fall's impact speed.
  function jumpSource(current: Entry | null) {
    if (action === "roll" && origin) return origin;
    if (pendingRoll) return pendingRoll.source;
    if (runUp && (!current || (current.speed <= baseSprint * 1.03 && runUp.source.speed > baseSprint * 1.1)))
      return runUp.source;
    return current;
  }

  function pauseRoll(from: Entry, ledge = false) {
    release();
    pendingRoll = { source: from, elapsed: 0, ledge };
  }

  function startAction(kind: "jump" | "roll", from: Entry) {
    const rolling = kind === "roll";
    if (rolling && !grounded) {
      pauseRoll(from);
      return;
    }
    const rate = rateFor(from.speed, rolling);
    release();
    // The first normal run request comes on the final Rolling update,
    // before Move is announced. Prepare that slot alongside the roll.
    if (!link.setSpeedRate(rate, { gait: rolling ? "sprint" : "run" })) return;
    if (rolling && !link.setSpeedRate(rateFor(from.speed), { gait: "run" })) {
      player.clearSpeedRate();
      return;
    }
    origin = from;
    lastAirSpeed = from.speed;
    action = kind;
    lastGait = from.gait;
  }

  // Only steer the last Walk steps. Fall inherits the controller's XZ
  // speed and applies its own air drag. Scaling Fall itself stacks rates.
  function prepareLedge(source: Entry, split: boolean) {
    const running = source.gait === "run";
    const base = running ? baseRun : baseSprint;
    const rate = Math.min(running ? run : sprint, source.speed / base);
    // The first fall step reuses the already scaled last Walk velocity.
    // The speed setter and move can each apply the new rate once more.
    // Only supply the missing part. The previous request is known even
    // when the velocity sample still describes a step two updates ago.
    const sameBand = !running || source.speed < baseRun * 1.09;
    const previous = running ? armedRun : armedSprint;
    const carry = split && sameBand ? Math.sqrt(rate / Math.max(1, previous)) : rate;
    // A sprint can still launch JumpNearCriff via the run slot.
    applyRates(source.speed, running ? carry : rateFor(source.speed), running ? 1 : carry);
  }

  function startFall() {
    if (edge?.carry) {
      origin = edge.source;
      lastAirSpeed = beforeContact = origin.speed;
    }
    if (!origin || action === "roll") {
      release();
      return;
    }
    suspendRates();
    lastGait = null;
    entry = null;
  }

  function resumeMovement(kind: "roll" | "land") {
    if (!origin) return;
    const source = origin;
    // The impact sample can include a shove from the ground. Use the
    // preceding air speed and never restore speed lost during a long fall.
    const target = kind === "roll" ? source.speed : Math.min(source.speed, beforeContact);
    release();
    const from = remember(source.frame, target, source.gait);
    if (!from) return;
    lastGait = from.gait;
    recovery = { kind, target, time: 0 };
    applyRates(target, rateFor(target));
  }

  function carryIntoRun(dt: number) {
    if (!recovery || lastGait !== "sprint") return false;
    // The game requests a run for 123-133 ms after a sprint roll. In a
    // tight turn it may do so for just a few frames. Only coast while
    // still steering at a run. Walk, idle and actual falls cancel it.
    const turn = recovery.kind === "turn";
    const wait = turn ? 0.06 : recovery.kind === "roll" ? 0.14 : 0;
    recovery.time += dt;
    const t = Math.max(0, (recovery.time - wait) / (turn ? 0.12 : settleSeconds));
    if (t >= 1) return false;
    const weight = turn ? t * t * (3 - 2 * t) : t;
    const initial = rateFor(recovery.target);
    const rate = initial + (run - initial) * weight;
    applyRates(recovery.target, rate, turn ? sprintFrom(rate) : sprint);
    return true;
  }

  function onBody(name: string, frame: number, firstStroke: boolean) {
    if (firstStroke) {
      resurfacing = true;
      return;
    }
    // A swim action can start directly from treading water. Only start
    // early if this update already confirmed Swim and passed the guards.
    if (frame === swimFrame && name === "SwimMove" && dashElapsed !== null) {
      leaveDash();
      return;
    }
    if (frame === swimFrame && (name === "SwimDash" || name === "SwimDive")) {
      swimBlend = null;
      resurfacing = false;
      lastBurstSpeed = null;
      dashExit = null;
      dashElapsed = name === "SwimDash" && swimRate > 1 ? swimDt : null;
      applySwim();
      return;
    }
    // Events follow update in the same frame. Fall -> Rolling is a landing,
    // with no voluntary Walk/Land sample, and must not inherit impact speed.
    const from = movementFrame === frame ? entry : null;
    if (name === "Rolling") {
      // A normal roll uses the sprint band too. Clear the ground sprint
      // multiplier even for a roll from a 100% run or no movement.
      if (from) startAction("roll", from);
      else if (action !== "roll" && !pendingRoll) release();
    } else if (name === "Jump" || name === "JumpNearCriff") {
      const source = jumpSource(from);
      if (source) startAction("jump", source);
      else if (action !== "jump") {
        release();
      }
    } else if (name === "Move" && action === "roll" && grounded) {
      resumeMovement("roll");
    } else if (name === "Land" && origin && action !== "roll") {
      resumeMovement("land");
    } else if (name === "Fall") {
      startFall();
    } else if (action === "roll" || pendingRoll || name === "AutoJump" || (recovery && name !== "Move")) {
      release();
    }
  }

  const guard = actionGuard(release, () => worn === true, onBody);

  mapLoading.on(reset);
  mapLoaded.on(reset);
  equipmentChanged.on(({ slot, item }) => {
    if (slot !== "accessory") return;
    worn = item === BUNNY;
    if (!worn) {
      surface.reset();
      release();
      guard.reset();
    }
  });

  update.on(({ dt, frame }) => {
    if (worn === false && !trailActive()) return;
    const game = state();
    if (game.loading || game.mode !== "play" || !game.age) {
      reset();
      return;
    }
    // The equipment event reports changes only, never the initial save.
    if (game.age !== age) {
      reset();
      age = game.age;
      const active = items.equipmentWorn("accessory");
      if (active === null) {
        age = null;
        return;
      }
      worn = wearingHood(active);
      config(game.age);
    }
    const actor = worn ? readActor() : null;
    const observed = worn ? readState() : null;
    const gait = observed?.gait;
    let at = null;
    const pos = observed?.position ?? null;
    const swimBody = actor?.behaviour === "Swim" ? guard.swimBody() : "";
    const surfacing = surface.hold(swimBody, pos?.y, observed?.velocity?.y ?? 0, dt, swimRate);
    const swimming = !surfacing && boostedSwim(swimBody);
    if (swimHeld && !swimming) release();
    // A real drop and a seam can both start as airborne Walk. A known
    // grotto clears immediately. Elsewhere check for floor before Fall.
    const velocity = observed?.velocity ?? null;
    const speed = velocity ? Math.hypot(velocity.x, velocity.z) : 0;
    const walking = actor?.behaviour === "Walk";
    const rolling = actor?.behaviour === "Rolling";
    grounded = actor?.onGround === true;
    // Keep observations across a short gap between a movement request,
    // a body animation and the next behaviour snapshot. No rate is
    // retained by these timers. Stop, guard and map events discard them.
    if (runUp && (runUp.elapsed += dt) > 0.09) runUp = null;
    if (pendingRoll && (pendingRoll.elapsed += dt) > 0.08) pendingRoll = null;
    if (walking && (gait === "walk" || (grounded && speed < baseRun * 0.5))) runUp = null;
    const landing = actor?.behaviour === "Land" && recovery?.kind === "land";
    const steppingOff = (held || edge !== null) && (walking || landing) && actor?.onGround === false;
    const rollingOff = !grounded && (rolling || action === "roll" || recovery?.kind === "roll");
    const grotto = worn && guard.nearGrotto(pos, velocity, dt, steppingOff || rollingOff);
    airWalk = steppingOff && walking ? airWalk + dt : 0;
    // A shallow floor hit does not exclude Fall, e.g. over a sloped bank.
    // Prepare the handoff one update ahead of the four-tick Walk grace.
    const handoff = steppingOff && walking && (velocity?.y ?? 0) < 0 && airWalk + dt + 0.002 >= 4 / 60;
    const falling = drops.falling(frame, dt, steppingOff && held && !edge && !grotto, pos, velocity);
    const prior = movementFrame + 1 === frame ? entry : null;
    movementFrame = frame;
    entry = null;

    if (origin && (actor?.behaviour === "Jump" || actor?.behaviour === "Fall")) {
      beforeContact = lastAirSpeed;
      lastAirSpeed = speed;
    }
    const blocked = !worn || grotto || guard.carrying(pos);
    if (blocked) {
      release();
    } else if (swimming) {
      stepSwim(swimBody, speed, dt);
    } else if (surfacing) {
      release();
      resurfacing = true;
    } else if (rolling) {
      // Airborne rolls can still say Rolling for several updates.
      // Suspend both slots immediately. A brief seam may resume the same
      // voluntary roll, but only on fresh ground contact.
      if (!grounded) {
        if (action === "roll" && origin) pauseRoll(origin);
        else if (!pendingRoll && prior) pauseRoll(prior);
        else if (!pendingRoll) release();
      } else if (action !== "roll") {
        // Only a momentary contact gap can resume the same roll.
        // A confirmed ledge retains data solely for an explicit jump.
        if (!pendingRoll?.ledge) {
          const from = pendingRoll?.source ?? prior;
          if (from) startAction("roll", from);
          else release();
        }
      } else if (origin && drops.rollLedge(frame, dt, pos, velocity)) {
        pauseRoll(origin, true);
      }
    } else if (actor?.behaviour === "Jump") {
      if ((velocity?.y ?? 0) <= 0) suspendRates();
      else if (action !== "jump") {
        const from = jumpSource(prior);
        if (from) startAction("jump", from);
        else release();
      }
    } else if (actor?.behaviour === "Fall") {
      startFall();
    } else if (rollingOff || pendingRoll) {
      release();
    } else if (
      walking &&
      actor?.onGround === false &&
      (falling || handoff || edge || (held && gait == null && lastGait))
    ) {
      // Capture XZ once at the drop, before the stock controller can
      // replace it. A missing gait alone can only prepare an actual jump.
      if (!edge) {
        const measured = remember(frame, speed, lastGait);
        const from = jumpSource(measured);
        const confirmed = handoff || (falling && drops.confirmedDrop());
        release();
        if (from) {
          const base = from.gait === "sprint" ? baseSprint : baseRun;
          const carry = confirmed && measured === from && gait === from.gait && base > 0 && from.speed > base;
          edge = { source: from, elapsed: 0, carry, split: false };
        }
      } else {
        edge.elapsed += dt;
      }
      if (edge && edge.elapsed <= 0.09) {
        const { source, elapsed } = edge;
        entry = source;
        // Don't restart a boost if the player slowed or stopped steering.
        if (gait !== source.gait || !(speed >= baseRun * 0.8) || airWalk > 0.15) edge.carry = false;
        if (edge.carry) {
          if (handoff) edge.split = true;
          prepareLedge(source, edge.split);
        } else if (
          source.gait === "sprint" &&
          elapsed < 0.07 &&
          (gait === "sprint" || (gait == null && (velocity?.y ?? -1) >= 0))
        ) {
          applyRates(source.speed, rateFor(source.speed), 1);
        } else if (held) {
          player.clearSpeedRate();
          held = false;
        }
      } else if (edge) release();
    } else if (walking && actor && (actor.onGround || (held && gait != null))) {
      if (action === "roll") resumeMovement("roll");
      else if (edge) {
        // Contact can return just before takeoff. The first velocity
        // after that contact may still reflect the interrupted sprint.
        const source = edge.source;
        const elapsed = edge.elapsed + dt;
        release();
        if (elapsed <= 0.09 && gait !== "walk" && speed >= baseRun * 0.8) {
          runUp = { source, elapsed };
          lastGait = source.gait;
        }
      } else if (origin || action) release();
      if (!(baseRun > 0)) config(game.age);
      if (
        !recovery &&
        held &&
        gait === "run" &&
        lastGait === "sprint" &&
        !firstRunFrame &&
        actor.onGround &&
        sprint > 1 &&
        run > 1 &&
        speed > baseRun * run
      ) {
        // Freeze the incoming speed once. Re-sampling the scaled run
        // every update would magnify short uphill or downhill spikes.
        const target = Math.min(speed, (baseSprint * sprint) / 1.09);
        if (target > baseRun * run) recovery = { kind: "turn", target, time: 0 };
      }
      if (!(recovery && gait === "run" && carryIntoRun(dt))) {
        if (recovery) {
          recovery = null;
          lastGait = null;
          firstRunFrame = false;
        }
        if (gait === "sprint") {
          lastGait = "sprint";
          firstRunFrame = false;
          missingGait = 0;
        } else if (gait === "run") {
          // Sprint -> one run sample -> Jump is a normal sprint takeoff.
          // On a sustained switch to running, restore the run slider.
          if (lastGait === "sprint" && !firstRunFrame) {
            firstRunFrame = true;
          } else {
            lastGait = "run";
            firstRunFrame = false;
          }
          missingGait = 0;
        } else if (gait === "walk") {
          firstRunFrame = false;
          lastGait = null;
          missingGait = 0;
        } else if (actor.onGround && ++missingGait > 2) {
          firstRunFrame = false;
          lastGait = null;
        }
        if (gait === "sprint" || gait === "run") {
          const sample = jumpSource(remember(frame, speed, lastGait));
          const measured =
            lastGait === "sprint" && sample?.gait === "sprint" && speed >= baseRun * 0.8 ? sample.speed : speed;
          groundRates(measured, dt, prior, grounded && Math.abs(velocity?.y ?? 0) <= 2);
        } else {
          // A last unclassified step can precede Jump. Only prepare
          // the launch slot while Link is still moving on the ground.
          const ready = grounded && gait == null && speed >= baseRun * 0.8;
          applyRates(speed, ready && runUp ? rateFor(runUp.source.speed) : run);
        }
      }
      entry = remember(frame, speed, lastGait);
      const fastStep = gait === "sprint" && speed > baseSprint * 1.1;
      if (entry && (grounded || fastStep) && gait === entry.gait && !recovery && jumpSource(entry) === entry) {
        runUp = { source: entry, elapsed: 0 };
      }
      if (held && actor.onGround && gait === "sprint") at = pos;
    } else if (walking) {
      // Some roll animations start on the very update that loses contact
      // and gait. Save this velocity for the event, never for a later fall.
      const from = remember(frame, speed, lastGait);
      release();
      entry = from;
    } else if (actor?.behaviour === "Land" && (actor.onGround || (landing && held && gait != null && !falling))) {
      if (origin && action !== "roll") resumeMovement("land");
      // A landing uses the run slot before sprint is available. The first
      // velocity can be stock, so never recalculate the target from it.
      if (recovery?.kind === "land" && held && gait !== "walk") {
        entry = remember(frame, speed, lastGait);
      } else {
        release();
      }
    } else {
      release();
    }
    swimFrame = !blocked && actor?.behaviour === "Swim" ? frame : -1;
    if (swimFrame === frame) swimDt = dt;
    if (at || trailActive()) stepTrail(dt, at, draw, game.timeOfDay);
  });

  // Don't carry an old sample across a settings change.
  return (id: string) => {
    if (!age || !id.startsWith(age + "_")) return;
    const previousSwim = swimRate;
    config(age);
    if (swimHeld && previousSwim !== swimRate) {
      release();
      applySwim();
    } else if (origin || recovery || pendingRoll || action || edge) {
      if (!id.endsWith("_swim")) release();
    } else if (held) {
      runUp = null;
      entry = null;
      lastGait = null;
      firstRunFrame = false;
      applyRates(0);
    }
  };
}
