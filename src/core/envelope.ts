// The lowest and highest sample of a trace in each stretch of `bucket` samples: what a whole recording looks like
// when a screen has far fewer pixels than the trace has samples. Nothing is smoothed or averaged, so an event one
// sample wide still reaches its full height. Used by the join page's calcium view (ADR 636b) to draw every series
// of a cell as one continuous trace, without holding the series themselves.

export interface Envelope {
  /** Time of the first sample, s, on the trace's own axis. */
  x0: number;
  /** Seconds per bucket. */
  dt: number;
  /** Lowest and highest sample of each bucket, in the trace's units. */
  min: Float32Array;
  max: Float32Array;
}

/** `bucket` samples per stretch; the last stretch may hold fewer. Samples that are not finite are skipped. */
export function minMaxEnvelope(y: ArrayLike<number>, x0: number, dx: number, bucket: number): Envelope {
  if (!(bucket >= 1) || !Number.isInteger(bucket)) throw new Error("envelope: the bucket must be a whole number of samples, 1 or more");
  const n = Math.ceil(y.length / bucket);
  const min = new Float32Array(n);
  const max = new Float32Array(n);
  for (let b = 0; b < n; b++) {
    let lo = Infinity;
    let hi = -Infinity;
    const end = Math.min(y.length, (b + 1) * bucket);
    for (let i = b * bucket; i < end; i++) {
      const v = y[i];
      if (v !== v) continue;
      if (v < lo) lo = v;
      if (v > hi) hi = v;
    }
    min[b] = hi >= lo ? lo : NaN;
    max[b] = hi >= lo ? hi : NaN;
  }
  return { x0, dt: dx * bucket, min, max };
}

/** The lowest and highest of the buckets that meet [t1, t2), or null when none does or all are empty. */
export function envelopeRange(e: Envelope, t1: number, t2: number): [number, number] | null {
  const a = Math.max(0, Math.floor((t1 - e.x0) / e.dt));
  const b = Math.min(e.min.length, Math.ceil((t2 - e.x0) / e.dt));
  let lo = Infinity;
  let hi = -Infinity;
  for (let i = a; i < b; i++) {
    if (e.min[i] < lo) lo = e.min[i];
    if (e.max[i] > hi) hi = e.max[i];
  }
  return hi >= lo ? [lo, hi] : null;
}
