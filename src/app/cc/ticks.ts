// Round tick values for a y axis: steps of 1, 2 or 5 × 10ⁿ, about `want` of them across [lo, hi].

export function niceStep(span: number, want = 5): number {
  if (!(span > 0)) return 1;
  const raw = span / want;
  const p = Math.pow(10, Math.floor(Math.log10(raw)));
  const m = raw / p;
  return (m < 1.5 ? 1 : m < 3.5 ? 2 : m < 7.5 ? 5 : 10) * p;
}

export function niceTicks(lo: number, hi: number, want = 5): number[] {
  const step = niceStep(hi - lo, want);
  const out: number[] = [];
  for (let v = Math.ceil(lo / step) * step; v <= hi + step * 1e-9; v += step) out.push(Math.abs(v) < step * 1e-9 ? 0 : v);
  return out;
}

/** The label for a tick: no more decimals than the step needs. */
export function tickLabel(v: number, step: number): string {
  const d = Math.max(0, -Math.floor(Math.log10(step) + 1e-9));
  return Math.abs(v) >= 1e5 || (v !== 0 && Math.abs(v) < 1e-3) ? v.toExponential(1) : v.toFixed(d);
}
