// Least-squares curve fitting by Levenberg-Marquardt, for the fits Igor's CurveFit and FuncFit make.
//
// Igor stops a fit when chi-square falls by less than V_FitTol (0.001) of itself from one iteration to the next
// ("Curve Fitting" in Igor's manual), so its coefficients sit near the minimum, not at it. This fit goes on to the
// minimum (relative change below 1e-12, or a step that no longer moves a coefficient): where the two differ, Igor's
// answer is the less exact one, and the oracle tests compare with a tolerance that says so.
//
// Unweighted, as the ported fits are (no /W). Coefficients may be held (Igor's /H). Derivatives are by central
// differences unless the model supplies them.

export interface FitModel {
  /** The model at x for coefficients p. */
  f(p: readonly number[], x: number): number;
  /** Optional: d f / d p_j at x, filled into `out`. */
  df?(p: readonly number[], x: number, out: number[]): void;
}

export interface FitResult {
  p: number[];
  chisq: number;
  iterations: number;
  /** False when the iteration limit was reached or chi-square could not be computed. */
  converged: boolean;
}

export interface FitOptions {
  /** Coefficients held at their starting values (Igor's /H="100" holds the first of three). */
  hold?: readonly boolean[];
  maxIterations?: number;
}

function gradient(model: FitModel, p: readonly number[], x: number, out: number[]): void {
  if (model.df) { model.df(p, x, out); return; }
  const q = p.slice();
  for (let j = 0; j < p.length; j++) {
    const h = 1e-7 * Math.max(Math.abs(p[j]), 1e-7);
    q[j] = p[j] + h;
    const a = model.f(q, x);
    q[j] = p[j] - h;
    const b = model.f(q, x);
    q[j] = p[j];
    out[j] = (a - b) / (2 * h);
  }
}

function chiSquare(model: FitModel, p: readonly number[], x: ArrayLike<number>, y: ArrayLike<number>): number {
  let s = 0;
  for (let i = 0; i < x.length; i++) {
    const r = y[i] - model.f(p, x[i]);
    s += r * r;
  }
  return s;
}

/** Solve A d = b for a small symmetric positive-definite A by Gaussian elimination with partial pivoting. */
function solve(A: number[][], b: number[]): number[] | null {
  const n = b.length;
  const M = A.map((row, i) => [...row, b[i]]);
  for (let c = 0; c < n; c++) {
    let piv = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[piv][c])) piv = r;
    if (M[piv][c] === 0 || !Number.isFinite(M[piv][c])) return null;
    [M[c], M[piv]] = [M[piv], M[c]];
    for (let r = c + 1; r < n; r++) {
      const k = M[r][c] / M[c][c];
      for (let j = c; j <= n; j++) M[r][j] -= k * M[c][j];
    }
  }
  const d = new Array<number>(n).fill(0);
  for (let r = n - 1; r >= 0; r--) {
    let s = M[r][n];
    for (let j = r + 1; j < n; j++) s -= M[r][j] * d[j];
    d[r] = s / M[r][r];
  }
  return d;
}

export function levmar(
  model: FitModel, x: ArrayLike<number>, y: ArrayLike<number>, start: readonly number[], options: FitOptions = {},
): FitResult {
  const p = start.slice();
  const free = p.map((_, j) => !(options.hold?.[j] ?? false)).map((f, j) => (f ? j : -1)).filter((j) => j >= 0);
  const maxIt = options.maxIterations ?? 1000;
  let chisq = chiSquare(model, p, x, y);
  if (!Number.isFinite(chisq)) return { p, chisq, iterations: 0, converged: false };
  let lambda = 1e-3;
  const g = new Array<number>(p.length).fill(0);
  for (let it = 1; it <= maxIt; it++) {
    const m = free.length;
    const A = Array.from({ length: m }, () => new Array<number>(m).fill(0));
    const b = new Array<number>(m).fill(0);
    for (let i = 0; i < x.length; i++) {
      gradient(model, p, x[i], g);
      const r = y[i] - model.f(p, x[i]);
      for (let a = 0; a < m; a++) {
        b[a] += g[free[a]] * r;
        for (let c = 0; c <= a; c++) A[a][c] += g[free[a]] * g[free[c]];
      }
    }
    for (let a = 0; a < m; a++) for (let c = 0; c < a; c++) A[c][a] = A[a][c];
    let improved = false;
    while (lambda < 1e16) {
      const D = A.map((row, a) => row.map((v, c) => (a === c ? v * (1 + lambda) : v)));
      const d = solve(D, b);
      if (!d) { lambda *= 10; continue; }
      const q = p.slice();
      free.forEach((j, a) => { q[j] = p[j] + d[a]; });
      const c2 = chiSquare(model, q, x, y);
      if (Number.isFinite(c2) && c2 <= chisq) {
        const moved = free.some((j) => q[j] !== p[j]);
        const rel = chisq === 0 ? 0 : (chisq - c2) / chisq;
        for (const j of free) p[j] = q[j];
        chisq = c2;
        lambda = Math.max(lambda / 10, 1e-12);
        improved = true;
        if (!moved || rel < 1e-12) return { p, chisq, iterations: it, converged: true };
        break;
      }
      lambda *= 10;
    }
    if (!improved) return { p, chisq, iterations: it, converged: true }; // no step lowers chi-square: at the minimum
  }
  return { p, chisq, iterations: maxIt, converged: false };
}
