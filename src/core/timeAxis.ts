// Ticks for a time axis: steps a person counts in (5, 10, 15, 20, 30, 60, 120 s),
// labelled in seconds while the step is under a minute and in minutes from
// there up, so a view of a few seconds reads in seconds and a whole series in
// minutes.

/** The steps offered, s. */
export const TIME_STEPS = [
  0.0001, 0.0002, 0.0005, 0.001, 0.002, 0.005, 0.01, 0.02, 0.05, 0.1, 0.2, 0.5,
  1, 2, 5, 10, 15, 20, 30, 60, 120, 300, 600, 900, 1200, 1800, 3600, 7200,
];

export interface TimeTicks {
  step: number;
  /** What the labels count in. */
  unit: "s" | "min";
  ticks: { t: number; label: string }[];
}

/** The ticks between t1 and t2 (s): the smallest step that gives no more than `maxTicks`. */
export function timeTicks(t1: number, t2: number, maxTicks: number): TimeTicks {
  const span = t2 - t1;
  if (!(span > 0) || !(maxTicks >= 1)) return { step: 0, unit: "s", ticks: [] };
  const step = TIME_STEPS.find((s) => span / s <= maxTicks) ?? TIME_STEPS[TIME_STEPS.length - 1];
  const unit = step >= 60 ? "min" : "s";
  const digits = step >= 1 ? 0 : Math.ceil(-Math.log10(step) - 1e-9);
  const ticks: TimeTicks["ticks"] = [];
  // counted in whole steps, so the labels do not drift
  for (let k = Math.ceil(t1 / step - 1e-9); k * step <= t2 + step * 1e-9; k++) {
    const t = k * step;
    ticks.push({ t, label: unit === "min" ? String(Math.round(t / 60)) : t.toFixed(digits) });
  }
  return { step, unit, ticks };
}
