// Igor Pro's numeric built-ins, reproduced closely enough to give Igor's answers.
//
// The analyses being ported were validated, and published, on Igor's numbers.
// Each op here follows Igor 9's reference ("Igor Reference.ihf": Smooth,
// Differentiate, FindLevel(s), WaveStats, area) and, where that text is silent
// (end points, x-to-point rounding), the behaviour measured against real Igor
// output in the oracle tests. src/core/igorOps.oracle.test.ts is the evidence
// for each choice; change nothing here without it.
//
// A "wave" is samples plus uniform x scaling, x(i) = x0 + i*dx, like Igor's.
// Igor stores results in the destination wave's own precision: a float32 wave
// rounds every stored value to float32. Here the array type carries that: an op
// given a Float32Array returns one, so each stored intermediate is rounded as in
// Igor. The next op reads the rounded values, and the difference shows up in
// level-crossing times.

export interface Wave {
  y: Float32Array | Float64Array;
  x0: number;
  dx: number;
}

export function wave(y: Float32Array | Float64Array, dx: number, x0 = 0): Wave {
  return { y, x0, dx };
}

const like = (w: Wave, n = w.y.length): Float32Array | Float64Array =>
  w.y instanceof Float32Array ? new Float32Array(n) : new Float64Array(n);

// ---------------------------------------------------------------------------
// x <-> point

/** Fractional point position of x. */
export function x2p(w: Wave, x: number): number {
  return (x - w.x0) / w.dx;
}

/** Igor's x2pnt: nearest point, clipped to the wave. */
export function x2pnt(w: Wave, x: number): number {
  const p = Math.round(x2p(w, x));
  return Math.min(Math.max(p, 0), w.y.length - 1);
}

export function pnt2x(w: Wave, p: number): number {
  return w.x0 + p * w.dx;
}

// ---------------------------------------------------------------------------
// Smooth /B num   (boxcar, one pass, default /E=0 "bounce" ends)
//
// Even num is raised to the next odd number (no /EVEN). num < 2: no smoothing.
// Bounce: the missing w[-i] is w[i], the missing w[last+i] is w[last-i].
// NaNs are skipped and the mean taken over the remaining points.

export function smoothBox(w: Wave, num: number): Wave {
  const n = w.y.length;
  const out = like(w);
  if (num < 2 || n === 0) {
    out.set(w.y);
    return { ...w, y: out };
  }
  const box = num % 2 === 0 ? num + 1 : num;
  const half = (box - 1) / 2;
  const last = n - 1;
  const y = w.y;
  const at = (j: number) => {
    // one reflection is enough unless the box is wider than the wave
    while (j < 0 || j > last) j = j < 0 ? -j : 2 * last - j;
    return y[j];
  };
  for (let i = 0; i < n; i++) {
    let sum = 0;
    let count = 0;
    const lo = i - half;
    const hi = i + half;
    if (lo >= 0 && hi <= last) {
      for (let j = lo; j <= hi; j++) {
        const v = y[j];
        if (v === v) { sum += v; count++; }
      }
    } else {
      for (let j = lo; j <= hi; j++) {
        const v = at(j);
        if (v === v) { sum += v; count++; }
      }
    }
    out[i] = count === 0 ? NaN : sum / count;
  }
  return { ...w, y: out };
}

// ---------------------------------------------------------------------------
// Differentiate (default /METH=0 central difference, /EP=0 approximate ends)

export function differentiate(w: Wave): Wave {
  const n = w.y.length;
  const y = w.y;
  const out = like(w);
  const dx = w.dx;
  if (n === 1) {
    out[0] = 0;
  } else if (n > 1) {
    out[0] = (y[1] - y[0]) / dx;
    for (let i = 1; i < n - 1; i++) out[i] = (y[i + 1] - y[i - 1]) / (2 * dx);
    out[n - 1] = (y[n - 1] - y[n - 2]) / dx;
  }
  return { ...w, y: out };
}

// ---------------------------------------------------------------------------
// FindLevel / FindLevels
//
// A crossing is a pair of consecutive samples that straddle `level` (one below,
// one at-or-above, in either order); its x is found by linear interpolation.
// "Does not locate values exactly equal to level; it locates transitions."
// A range whose start is after its end is searched backwards.

export type Edge = 0 | 1 | 2; // 0 either, 1 rising, 2 falling (as seen start -> end of the wave)

export interface LevelResult {
  found: boolean;
  x: number;
  rising: boolean;
}

function crossingX(w: Wave, i: number, j: number, level: number): number {
  // i, j adjacent points (either order); interpolate in point space, then scale
  const yi = w.y[i];
  const yj = w.y[j];
  const p = i + ((level - yi) / (yj - yi)) * (j - i);
  return w.x0 + p * w.dx;
}

function straddles(a: number, b: number, level: number): boolean {
  return (a < level && b >= level) || (a >= level && b < level);
}

/** Point range for /R=(startX,endX), in search order. */
function rangePoints(w: Wave, startX: number, endX: number): [number, number] {
  return [x2pnt(w, startX), x2pnt(w, endX)];
}

export function findLevel(
  w: Wave,
  level: number,
  opts: { startX?: number; endX?: number; edge?: Edge } = {},
): LevelResult {
  const n = w.y.length;
  const edge = opts.edge ?? 0;
  let [p0, p1] =
    opts.startX === undefined || opts.endX === undefined
      ? [0, n - 1]
      : rangePoints(w, opts.startX, opts.endX);
  const step = p1 >= p0 ? 1 : -1;
  for (let i = p0; i !== p1; i += step) {
    const j = i + step;
    const a = w.y[i];
    const b = w.y[j];
    if (!straddles(a, b, level)) continue;
    // rising/falling is judged start -> end of the WAVE, whatever the search direction
    const lo = Math.min(i, j);
    const rising = w.y[lo + 1] > w.y[lo];
    if (edge === 1 && !rising) continue;
    if (edge === 2 && rising) continue;
    return { found: true, x: crossingX(w, i, j, level), rising };
  }
  return { found: false, x: NaN, rising: false };
}

export function findLevels(w: Wave, level: number, opts: { edge?: Edge } = {}): Float64Array {
  const n = w.y.length;
  const edge = opts.edge ?? 0;
  const found: number[] = [];
  for (let i = 0; i < n - 1; i++) {
    const a = w.y[i];
    const b = w.y[i + 1];
    if (!straddles(a, b, level)) continue;
    const rising = b > a;
    if (edge === 1 && !rising) continue;
    if (edge === 2 && rising) continue;
    found.push(crossingX(w, i, i + 1, level));
  }
  return Float64Array.from(found);
}

// ---------------------------------------------------------------------------
// WaveStats /R=(startX,endX): the subset used by the analyses

export interface Stats {
  n: number;
  avg: number;
  min: number;
  max: number;
  /** x of the first minimum / maximum in the range */
  minLoc: number;
  maxLoc: number;
}

export function waveStats(w: Wave, startX?: number, endX?: number): Stats {
  let p0 = 0;
  let p1 = w.y.length - 1;
  if (startX !== undefined && endX !== undefined) {
    [p0, p1] = rangePoints(w, startX, endX);
    if (p0 > p1) [p0, p1] = [p1, p0];
  }
  let n = 0;
  let sum = 0;
  let min = Infinity;
  let max = -Infinity;
  let minP = -1;
  let maxP = -1;
  for (let i = p0; i <= p1; i++) {
    const v = w.y[i];
    if (!Number.isFinite(v)) continue;
    n++;
    sum += v;
    if (v < min) { min = v; minP = i; }
    if (v > max) { max = v; maxP = i; }
  }
  return {
    n,
    avg: n ? sum / n : NaN,
    min: n ? min : NaN,
    max: n ? max : NaN,
    minLoc: minP < 0 ? NaN : pnt2x(w, minP),
    maxLoc: maxP < 0 ? NaN : pnt2x(w, maxP),
  };
}

// ---------------------------------------------------------------------------
// area(w, x1, x2): trapezoidal, with linearly interpolated partial end
// intervals, limits clipped to the wave's x range, NaN anywhere -> NaN.

function interp(w: Wave, p: number): number {
  const i = Math.floor(p);
  if (i >= w.y.length - 1) return w.y[w.y.length - 1];
  const f = p - i;
  return f === 0 ? w.y[i] : w.y[i] + f * (w.y[i + 1] - w.y[i]);
}

export function area(w: Wave, x1: number, x2: number): number {
  const n = w.y.length;
  if (n === 0) return NaN;
  let sign = 1;
  let a = x2p(w, x1);
  let b = x2p(w, x2);
  if (a > b) { [a, b] = [b, a]; sign = -1; }
  a = Math.min(Math.max(a, 0), n - 1);
  b = Math.min(Math.max(b, 0), n - 1);
  if (a === b) return 0;
  let total = 0;
  const ia = Math.ceil(a);
  const ib = Math.floor(b);
  if (ia > ib) {
    // both limits inside one interval
    total = ((interp(w, a) + interp(w, b)) / 2) * (b - a);
  } else {
    total += ((interp(w, a) + w.y[ia]) / 2) * (ia - a);
    for (let i = ia; i < ib; i++) total += (w.y[i] + w.y[i + 1]) / 2;
    total += ((w.y[ib] + interp(w, b)) / 2) * (b - ib);
  }
  return sign * total * w.dx;
}
