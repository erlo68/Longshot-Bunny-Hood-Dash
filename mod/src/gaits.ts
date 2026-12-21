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
  let swimSpeed = 0;
  let dashPeak = 0;
  let dashStart: number | null = null;
  let dashElapsed: number | null = null;
  let dashExit: number | null = null;
  let resurfacing = false;
  let swimBlend: { start: number; elapsed: number } | null = null;
  const settleSeconds = 0.08;
  type Moving = "run" | "sprint";
  type Entry = { frame: number; speed: number; gait: Moving; rollPace?: number };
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
  let rollGroundY: number | undefined;
  let rollDescent = 0;
  let rollGapSeconds = 0;
  let rollGrace = false;
  let rollTime = 0;
  let rollFactor = 1;
  let rollBandFailed = false;
  const rollToRun = 1 / 1.25;
  const rollDuration = 28 / 60;
  let runUp: { source: Entry; elapsed: number } | null = null;
  let landingRoll: Entry | null = null;
  let pendingRoll: { source: Entry; elapsed: number; phase: "queued" | "ledge" | "air" } | null = null;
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

  function release(keepRollFloor = false) {
    swimFrame = -1;
    activeSwimRate = 1;
    dashElapsed = dashExit = null;
    dashStart = null;
    dashPeak = swimSpeed = 0;
    lastBurstSpeed = null;
    resurfacing = false;
    swimBlend = null;
    drops.reset(keepRollFloor);
    suspendRates();
    entry = null;
    origin = null;
    recovery = null;
    runUp = null;
    pendingRoll = null;
    landingRoll = null;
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
    dashStart = null;
    dashExit = swimRate > 1 ? 0 : null;
    applySwim(1);
  }

  function beginDash(speed: number, dt: number) {
    // A repeat may arrive during the previous dash or its returning
    // stroke. Use the clean dash's measured peak as a launch ceiling.
    const chained = dashElapsed !== null || dashExit !== null;
    if (!chained) dashPeak = 0;
    dashStart =
      chained && dashPeak > 0 && speed > 0 && Number.isFinite(speed)
        ? Math.max(1, Math.min(swimRate, dashPeak / speed))
        : null;
    dashElapsed = swimRate > 1 ? dt : null;
    dashExit = null;
    applySwim(dashStart ?? swimRate);
  }

  function stepSwim(body: string, speed: number, dt: number) {
    if (body !== "SwimMove") {
      swimBlend = null;
      resurfacing = false;
      if (body === "SwimDash" && swimRate > 1) {
        lastBurstSpeed = null;
        if (dashElapsed === null) {
          beginDash(speed, dt);
          return;
        }
        // On 1.1.1 the dash lasts about 0.85 s. The first stroke is
        // committed before its body event. Count from the animation
        // request, allowing a small fraction of a step for frame jitter.
        const elapsed = dashElapsed;
        dashElapsed = elapsed + dt;
        if (dashStart === null && elapsed < 0.12 && Number.isFinite(speed)) dashPeak = Math.max(dashPeak, speed);
        // As the old dash decays, let the new one use its full rate.
        const rate = dashStart === null ? swimRate : swimRate - (swimRate - dashStart) * Math.exp(-elapsed / 0.18);
        // A held or chained dash can outlast the usual exit window.
        const leaving = elapsed >= 50 / 60 - 0.05 * dt && elapsed < 0.85 + 2 * dt;
        applySwim(leaving ? 1 : rate);
        return;
      }
      dashElapsed = dashExit = dashStart = null;
      dashPeak = 0;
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
    rollGroundY = undefined;
    rollDescent = 0;
    rollTime = 0;
    rollGapSeconds = 0;
    rollGrace = false;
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
    // Both the speed setter and the move scale a roll. The 15 m/s
    // cutoff applies to each call's input. Even a faster roll can dip
    // below it on exit and take a second full boost. Split every boost
    // so the intermediate speed stays below the cutoff throughout.
    return rolling && rate > 1 ? Math.sqrt(rate) : rate;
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
    if (pendingRoll && (pendingRoll.phase !== "air" || rollGapSeconds <= 0.08)) return pendingRoll.source;
    if (runUp && (!current || (current.speed <= baseSprint * 1.03 && runUp.source.speed > baseSprint * 1.1)))
      return runUp.source;
    return current;
  }

  function pauseRoll(from: Entry, landing = false) {
    release();
    // A manual roll can start after Walk has already left the lip. Its
    // approach belongs to the roll for as long as Rolling stays airborne.
    // Only the automatic landing animation waits for its first contact.
    const phase = landing ? "queued" : grounded ? "ledge" : "air";
    pendingRoll = { source: from, elapsed: 0, phase };
    if (phase === "air") beforeContact = lastAirSpeed = from.speed;
  }

  // Keep the two most recent air samples without holding a rate. The
  // final one can include impact even though onGround is still false.
  function trackRollInAir(speed: number) {
    if (!pendingRoll || pendingRoll.phase === "queued") return;
    beforeContact = pendingRoll.phase === "air" ? lastAirSpeed : pendingRoll.source.speed;
    lastAirSpeed = speed;
    if (pendingRoll.phase === "ledge") pendingRoll.elapsed = 0;
    pendingRoll.phase = "air";
  }

  function recoverRoll(frame: number, source: Entry, rolling: boolean) {
    const limit = source.gait === "sprint" ? baseSprint * sprint : baseRun * run;
    const target = Math.min(beforeContact, source.speed, limit);
    const from = remember(frame, target, source.gait);
    if (!from) release();
    else if (rolling) startAction("roll", from);
    else resumeMovement("roll", from);
  }

  function startAction(kind: "jump" | "roll", from: Entry) {
    const rolling = kind === "roll";
    if (rolling && !grounded) {
      pauseRoll(from);
      return;
    }
    const rate = rateFor(rolling ? (from.rollPace ?? from.speed) : from.speed, rolling);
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
    rollFactor = rate;
    rollBandFailed = false;
    lastGait = from.gait;
  }

  function stepRoll(pace: number, measured: number, dt: number, hadGrace: boolean) {
    if (!grounded || !(dt > 0) || !(pace > baseRun * 1.25)) return;
    const remaining = rollDuration - rollTime;
    let factor = rateFor(pace, true);

    // On the ground the setter asks for 1.25 runs and the move uses
    // the result. In the air only the move runs, with an already boosted
    // speed. During a steady roll, shift the setter into the run band
    // (1.25 * 0.8 = 1). The prepared run rate supplies the whole boost
    // there, so a carried sprint cannot get another boost on a seam.
    // Keep the normal split for slow rolls, where a carried speed could
    // itself enter the run band, and for speeds above the scaling limit.
    if (pace >= baseRun * 1.8 && pace <= 15 && remaining > Math.max(0.035, 3 * dt)) {
      const error = Math.abs(measured / pace - 1);
      if (rollFactor === rollToRun && !hadGrace && error > 0.08) rollBandFailed = true;
      if (!rollBandFailed && (rollFactor === rollToRun || (rollTime >= 4 * dt && error < 0.025))) factor = rollToRun;
    }

    // The animation's last move can ask for about 11% extra, spread
    // across one or two steps. The request here drives the velocity
    // two samples later. Leave the first run request at the entry pace.
    if (remaining > 0 && remaining < 1.55 * dt) {
      const phase = remaining / dt;
      const weight = Math.max(0, Math.min(1, (phase - 0.18) / 0.45, (1.55 - phase) / 0.5));
      const surge = 0.105 * weight * Math.min(1, 0.009 / dt);
      factor = Math.max(1, factor / Math.sqrt(1 + surge));
    }
    if (factor === rollFactor) return;
    if (!link.setSpeedRate(factor, { gait: "sprint" })) {
      release();
      return;
    }
    rollFactor = factor;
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

  function startFall(prior: Entry | null = entry) {
    if (pendingRoll?.phase === "air") {
      origin = pendingRoll.source;
      pendingRoll = null;
    }
    // Behaviour can change before the animation event at high frame rates.
    // Keep an approach for the eventual landing without setting an air rate.
    // A speed above the scaling ceiling can make gait null on the last
    // Walk update. Its recorded entry is still valid for landing.
    const source = edge?.carry ? edge.source : prior;
    if (!origin && action !== "roll" && source) {
      origin = source;
      lastAirSpeed = beforeContact = source.speed;
    }
    if (!origin || action === "roll") {
      release();
      return;
    }
    suspendRates();
    lastGait = null;
    entry = null;
  }

  // Use the last air sample before impact. A landing roll can start with
  // a zero velocity or a collision impulse, neither is a useful run-up.
  function rollOnLanding(frame: number, source: Entry | null, approach: number) {
    const gait = source?.gait ?? "run";
    const limit = gait === "sprint" ? baseSprint * sprint : baseRun * run;
    const stockRoll = baseRun * 1.25;
    if (limit <= stockRoll || !Number.isFinite(approach) || (!source && approach < baseRun * 0.5)) return null;
    const floor = Math.max(stockRoll, Math.min(baseRun * run, limit));
    const target = Math.min(limit, Math.max(floor, Math.min(approach, source?.speed ?? limit)));
    return remember(frame, target, gait);
  }

  function resumeMovement(kind: "roll" | "land", source: Entry | null = origin) {
    if (!source) return;
    // The impact sample can include a shove from the ground. Use the
    // preceding air speed and never restore speed lost during a long fall.
    const target = kind === "roll" ? source.speed : Math.min(source.speed, beforeContact);
    release(kind === "roll" && rollGrace);
    const from = remember(source.frame, target, source.gait);
    if (!from) return;
    lastGait = from.gait;
    recovery = { kind, target, time: 0 };
    // The controller can request sprint directly at the end of a roll.
    // Start its ramp at the carried pace, even before gait reports sprint.
    const rate = rateFor(target);
    applyRates(target, rate, sprintFrom(rate));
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
    applyRates(recovery.target, rate, sprintFrom(rate));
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
      if (name === "SwimDash") beginDash(swimSpeed, swimDt);
      else {
        dashElapsed = dashExit = dashStart = null;
        dashPeak = 0;
        applySwim();
      }
      return;
    }
    // The automatic roll animation can start on the final Fall update.
    // Queue its pace until Rolling actually makes contact.
    const from = movementFrame === frame ? entry : null;
    if (name === "Rolling") {
      // A normal roll uses the sprint band too. Clear the ground sprint
      // multiplier even for a roll from a 100% run or no movement.
      const landing = landingRoll?.frame === frame ? landingRoll : null;
      if (landing) pauseRoll(landing, true);
      else if (from) startAction("roll", from);
      else if (action !== "roll" && !pendingRoll) release();
    } else if (name === "Jump" || name === "JumpNearCriff") {
      const source = jumpSource(from);
      if (source) startAction("jump", source);
      else if (action !== "jump") {
        release();
      }
    } else if (name === "Move" && action === "roll" && (grounded || rollGrace)) {
      resumeMovement("roll");
    } else if (name === "Move" && pendingRoll?.phase === "air") {
      // Move can arrive on the final airborne frame. Wait for contact.
      return;
    } else if (name === "Move" && recovery?.kind === "land" && held) {
      const rate = rateFor(recovery.target);
      applyRates(recovery.target, rate, sprintFrom(rate));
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
    // The Rolling animation is requested on the preceding behaviour's
    // last update. Include its dt, even across a lost ground contact.
    rollTime = rolling && frame === movementFrame + 1 ? rollTime + dt : dt;
    grounded = actor?.onGround === true;
    // Keep observations across a short gap between a movement request,
    // a body animation and the next behaviour snapshot. No rate is
    // retained by these timers. Stop, guard and map events discard them.
    if (runUp && (runUp.elapsed += dt) > 0.09) runUp = null;
    // The animation handoff is brief, but a roll can stay in the air
    // much longer. Count only the time waiting for a state change.
    if (pendingRoll && !(pendingRoll.phase === "air" && rolling)) {
      if ((pendingRoll.elapsed += dt) > 0.08) pendingRoll = null;
    }
    if (walking && (gait === "walk" || (grounded && speed < baseRun * 0.5))) runUp = null;
    const landing = actor?.behaviour === "Land" && recovery?.kind === "land";
    const steppingOff = (held || edge !== null) && (walking || landing) && actor?.onGround === false;
    const rollingOff =
      !grounded && (rolling || action === "roll" || recovery?.kind === "roll" || pendingRoll?.phase === "air");
    const grotto = worn && guard.nearGrotto(pos, velocity, dt, steppingOff || rollingOff);
    airWalk = steppingOff && walking ? airWalk + dt : 0;
    // Walk + sprint is authoritative over uneven terrain. Only preempt
    // it at a ledge: the first Fall speed can be scaled before the game
    // reports Fall. Nearby floor underfoot AND ahead rules out that case.
    const sprinting = walking && gait === "sprint";
    // Longshot leaves any request above 15 m/s alone. At a steady
    // maximum sprint the carried speed clears that limit even with drag,
    // so the gait alone suffices until Fall or a change of pace.
    const fullSprint = sprinting && speed > 15.4 && baseSprint * armedSprint > 15.4;
    const mayDrop = steppingOff && !fullSprint;
    // A landing can return directly to sprint while the controller still
    // reports a contact gap. Use the same path check for that first step.
    const continuingSprint = sprinting || (landing && lastGait === "sprint");
    // A small seam can span Rolling -> Move. Keep one clock across both
    // phases and measure the drop from the last real ground contact.
    // The last grounded descent sets the expected height on a ramp.
    const hadGrace = rollGrace;
    if (grounded || !rollingOff) {
      rollGroundY = grounded ? pos?.y : undefined;
      rollDescent = grounded ? Math.max(0, -(velocity?.y ?? 0)) : 0;
      rollGapSeconds = 0;
    } else {
      rollGapSeconds += dt;
    }
    const rollGap =
      rollingOff &&
      actor?.onGround === false &&
      ((rolling && action === "roll") ||
        (walking && gait !== "walk" && (action === "roll" || (held && recovery?.kind === "roll")))) &&
      speed >= baseRun * 0.5 &&
      !grotto;
    const checkWalk = mayDrop && held && !edge && !grotto;
    const falling = drops.falling(frame, dt, checkWalk, pos, velocity, continuingSprint, rollGap);
    // Keep the short allowance while the rays are in flight. Only extend
    // it over a shallow step with recent floor both below Link and ahead.
    const drop = rollGroundY != null && pos ? rollGroundY - pos.y : Infinity;
    const vy = velocity?.y ?? -Infinity;
    const shortGap = rollGapSeconds <= 0.08 && drop <= 0.08 && vy > -3.5;
    // Follow an existing downslope for at most three 60 Hz updates.
    // A flat takeoff, a missing floor or a genuine Fall cannot extend it.
    const downhillGap =
      rollDescent > 0 &&
      rollGapSeconds <= 0.052 &&
      (rolling || airWalk + dt + 0.002 < 4 / 60 || drops.supported(frame)) &&
      drop <= Math.min(0.36, 0.08 + rollDescent * rollGapSeconds) &&
      vy > -Math.min(7.5, rollDescent + 1.75);
    const supportedGap = rollGap && rollGapSeconds <= 0.15 && drop <= 0.36 && vy > -4.6 && drops.supported(frame);
    // A carried roll below the controller's cutoff can get the sprint
    // multiplier again on every airborne move. Suspend as soon as the
    // speed grows, or on a second low sample even if the slope hides it.
    // A large overshoot can itself be above the scaling limit.
    const rollPace = action === "roll" && origin ? (origin.rollPace ?? origin.speed) : 0;
    const rescaling =
      rollGap &&
      rolling &&
      rollPace > baseRun * 1.25 &&
      ((speed <= 15 && (hadGrace || speed > rollPace + 0.05)) || speed > rollPace * 1.12);
    rollGrace =
      rollGap &&
      !rescaling &&
      !drops.confirmedDrop() &&
      (downhillGap || (shortGap && (rolling || !falling)) || (supportedGap && !falling));
    const handoff =
      mayDrop &&
      walking &&
      (velocity?.y ?? 0) < 0 &&
      airWalk + dt + 0.002 >= 4 / 60 &&
      !(sprinting && drops.supported(frame));
    const prior = movementFrame + 1 === frame ? entry : null;
    movementFrame = frame;
    entry = null;

    // After the apex, ground contact can push Y positive while the game
    // still reports Jump. Keep the last descent sample for Land without
    // starting another jump or reapplying a multiplier in the air.
    const jumpContact = actor?.behaviour === "Jump" && origin !== null && action === null && (velocity?.y ?? 0) > 0;
    if (origin && (actor?.behaviour === "Jump" || actor?.behaviour === "Fall")) {
      beforeContact = lastAirSpeed;
      if (!jumpContact) lastAirSpeed = speed;
    }
    const blocked = !worn || grotto || guard.carrying(pos);
    if (blocked) {
      release();
    } else if (swimming) {
      stepSwim(swimBody, speed, dt);
    } else if (surfacing) {
      release();
      resurfacing = true;
    } else if (pendingRoll?.phase === "air" && (rolling || walking)) {
      if (actor?.onGround === false) trackRollInAir(speed);
      else if (grounded && gait !== "walk" && speed >= baseRun * 0.5) recoverRoll(frame, pendingRoll.source, rolling);
      else release();
    } else if (rolling) {
      // Only delay prediction when another carried step cannot multiply
      // the roll speed. Confirmed loss of floor still clears immediately.
      const canCoast = (rollPace > 15.4 && speed > 15) || (rollFactor === rollToRun && speed > baseRun * 1.25);
      if (
        action === "roll" &&
        origin &&
        (drops.confirmedDrop() || drops.rollLedge(frame, dt, pos, velocity, grounded, canCoast))
      ) {
        pauseRoll(origin);
      } else if (!grounded && !rollGrace) {
        if (action === "roll" && origin) pauseRoll(origin);
        else if (!pendingRoll && prior) pauseRoll(prior);
        else if (!pendingRoll) release();
      } else if (action !== "roll") {
        // A ledge prediction alone cannot restore the boost. Wait for
        // actual loss of contact followed by a grounded update.
        if (pendingRoll?.phase !== "ledge") {
          const from = pendingRoll?.source ?? (landingRoll?.frame === frame - 1 ? landingRoll : null) ?? prior;
          if (from) startAction("roll", from);
          else release();
        }
      }
      if (actor?.onGround === false) trackRollInAir(speed);
      else if (action === "roll" && origin && rollPace > 0) stepRoll(rollPace, Math.hypot(speed, vy), dt, hadGrace);
    } else if (actor?.behaviour === "Jump") {
      if ((velocity?.y ?? 0) <= 0 || jumpContact) suspendRates();
      else if (action !== "jump") {
        const from = jumpSource(prior);
        if (from) startAction("jump", from);
        else release();
      }
    } else if (actor?.behaviour === "Fall") {
      startFall(prior);
      landingRoll = rollOnLanding(frame, origin, origin ? beforeContact : speed);
    } else if ((rollingOff && !rollGrace) || pendingRoll) {
      release();
    } else if (
      walking &&
      !rollGrace &&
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
    } else if (walking && actor && (actor.onGround || rollGrace || (held && gait != null))) {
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
      // The controller can briefly omit gait while crossing the seam.
      // The first grounded Walk after a roll can still have no gait.
      const firstStep =
        grounded && recovery?.kind === "roll" && (recovery.time === 0 || hadGrace) && speed >= baseRun * 0.5;
      const keepRun = gait === "run" || (gait == null && (rollGrace || firstStep));
      if (!(recovery && keepRun && carryIntoRun(dt))) {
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
      // On an uphill sprint the ground has already projected Link's
      // velocity. Projecting XZ a second time for Rolling can put a full
      // sprint back below 15 m/s, where a seam multiplies it again.
      // Use the measured pace along the ramp only for that grounded roll.
      // Keep jumps, ledges and roll exits tied to the horizontal sample.
      const top = baseSprint * sprint;
      if (entry && grounded && gait === "sprint" && top > 15.4 && vy > 0 && speed >= top * 0.85 && speed < top) {
        const pace = Math.hypot(speed, vy);
        if (pace >= top * 0.98 && pace <= top * 1.02) entry.rollPace = Math.min(top, pace);
      }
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
        landingRoll = rollOnLanding(frame, { frame, speed: recovery.target, gait: lastGait ?? "run" }, recovery.target);
        // Land can go straight back to Fall on a second ledge.
        const rate = rateFor(recovery.target);
        const ledge = actor.onGround === false && gait !== "sprint" && !drops.supported(frame);
        applyRates(recovery.target, rate, ledge ? 1 : sprintFrom(rate));
      } else {
        release();
        if (grounded && gait !== "walk") landingRoll = rollOnLanding(frame, null, speed);
      }
    } else {
      release();
    }
    swimFrame = !blocked && actor?.behaviour === "Swim" ? frame : -1;
    if (swimFrame === frame) {
      swimDt = dt;
      swimSpeed = speed;
    }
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
