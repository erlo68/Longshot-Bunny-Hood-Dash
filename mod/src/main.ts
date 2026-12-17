import { has, type Actor } from "longshot";
import { list } from "longshot/actors";
import { enabled } from "longshot/dev";
import { update } from "longshot/game";
import { world } from "longshot/gfx";
import log from "longshot/log";
import player from "longshot/player";
import { changed } from "longshot/settings";
import { canUseGaits, startGaits } from "./gaits.ts";
import { advance, type Motion } from "./motion.ts";

let actor: Actor | undefined;

function readMotion(): Motion | null {
  // info() returns null when this handle expires, including across reloads.
  // Listing even one match builds snapshots for all actors on the first query.
  const link = actor?.info() ?? list({ type: "Player", limit: 1 })[0];
  actor = link?.actor;
  if (!link) return null;
  const p = player.state();
  if (!p?.velocity || !p.position) return null;
  return { onGround: link.onGround, behaviour: link.behaviour, position: p.position, velocity: p.velocity };
}

// The standalone builder cannot detect these game hooks. Check them once
// in the running game before subscribing or claiming a movement rate.
const gaits = canUseGaits();
const hooks = [
  "actors.info.behaviour",
  "player.setSpeedRate",
  "player.clearSpeedRate",
  ...(gaits ? [] : (["actors.list", "actors.info"] as const)),
] as const;
const missing = hooks.filter((hook) => !has(hook));
if (missing.length) {
  log.warn(`Bunny Hood Dash is inactive. This build lacks ${missing.join(", ")}.`);
} else if (gaits) {
  const refresh = startGaits(world.billboard);
  changed.on(({ id }) => refresh(id));
  if (enabled()) log.debug("Using Longshot gait rates");
} else {
  update.on((frame) => advance(frame, readMotion, world.billboard));
}
