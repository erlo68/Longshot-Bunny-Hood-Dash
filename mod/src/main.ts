import { has, type Actor } from "longshot";
import { list } from "longshot/actors";
import { update } from "longshot/game";
import { world } from "longshot/gfx";
import log from "longshot/log";
import player from "longshot/player";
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
const hooks = [
  "actors.list",
  "actors.info",
  "actors.info.behaviour",
  "player.setSpeedRate",
  "player.clearSpeedRate",
] as const;
const missing = hooks.filter((hook) => !has(hook));
if (missing.length) {
  log.warn(`Bunny Hood Dash is inactive. This build lacks ${missing.join(", ")}.`);
} else {
  update.on((frame) => advance(frame, readMotion, world.billboard));
}
