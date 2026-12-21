// SwimRiseEnd can arrive after Link has already left the water, or the
// controller can skip it entirely. Only anticipate it on the upward leg.
export function surfaceGuard() {
  let waterline: number | null = null;
  let risingDone = false;
  let diving = false;

  function reset() {
    waterline = null;
    risingDone = false;
    diving = false;
  }

  function hold(body: string, y: number | undefined, vy: number, dt: number, rate: number) {
    if (body === "SwimDive") {
      // Keep the full rate from the first request, including level entry
      // and the pause between downward strokes.
      if (!diving) waterline = y ?? null;
      diving = true;
      risingDone = false;
      return false;
    }
    diving = false;
    if (body === "SwimDiveEnd") return false;
    if (body === "SwimDiveEndKick") return true;
    if (body === "SwimRise") {
      // The unboosted upstroke peaks at about 3 m/s. At the start of
      // a stroke the controller can apply the rate twice before we see
      // the new speed. Leave two updates plus the surface transition.
      const clearance = 0.35 + 2 * dt * Math.max(vy, 3 * rate * rate);
      if (waterline == null || y == null || waterline - y <= clearance) risingDone = true;
      return risingDone;
    }
    const firstStroke = body === "SwimMove" && waterline != null;
    reset();
    return firstStroke || body === "SwimRiseEnd";
  }
  return { hold, reset };
}
