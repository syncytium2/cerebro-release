// What the viewer draws behind the series in view (Viewer.tsx): every other detected series of the cells open, and
// a ghost, a saved cell chosen from the data folder. The distributions come from events already in hand; each average
// needs a whole trace, so it is worked out in the detection worker when its layer is first drawn, over a wide window,
// and kept until that series' average list changes.

import { useEffect, useMemo, useRef, useState } from "react";
import { averageInput, maxRiseOf, type AverageAlign, type AverageEvent, type AverageSet } from "../core/average.ts";
import { blobSource } from "../core/bytes.ts";
import type { CellPlan } from "../core/collect.ts";
import type { DetectedEvent } from "../core/detect.ts";
import type { DetectedSeries } from "../core/exportCell.ts";
import { igorWaveName, openHeka, readTraceAsIgorWave, type HekaFile } from "../core/heka.ts";
import { buildLibrary } from "../core/library.ts";
import { savedSeriesAverage, savedSeriesTimes, seriesSettings } from "../core/reload.ts";
import { averageTags, reviewedEvents, type SeriesReview } from "../core/review.ts";
import type { SpikeFile } from "../core/spikeFile.ts";
import { readText, type DataFolder } from "./dataFolder.ts";
import type { DetectReply, DetectRequest } from "./detectWorker.ts";
import { WIDE_AFTER_S, WIDE_BEFORE_S, seriesColor, type ViewerLayer } from "./Viewer.tsx";

type Ask = (build: (id: number) => DetectRequest) => Promise<DetectReply>;

const measures = (events: readonly DetectedEvent[]) => ({
  amplitudes: events.map((e) => Math.abs(e.relPeak) * 1e12),
  widths: events.map((e) => e.fwhm * 1e3),
  intervals: events.slice(1).map((e, i) => e.peakTime - events[i].peakTime),
});

/** Average of several series' averages over the same window, weighted by how many events each holds. */
function pooled(parts: readonly (AverageEvent | null)[]): AverageEvent | null {
  const ok = parts.filter((p): p is AverageEvent => !!p && p.n > 0);
  if (ok.length === 0) return null;
  const len = Math.min(...ok.map((p) => p.wave.y.length));
  const y = new Float64Array(len);
  const n = ok.reduce((s, p) => s + p.n, 0);
  for (const p of ok) for (let i = 0; i < len; i++) y[i] += (p.wave.y[i] * p.n) / n;
  return { wave: { y, x0: ok[0].wave.x0, dx: ok[0].wave.dx }, n, cut: ok.reduce((s, p) => s + p.cut, 0), unaligned: ok.reduce((s, p) => s + (p.unaligned ?? 0), 0) };
}

/** Each alignment's average pooled over several series. */
function pooledSet(parts: readonly AverageSet[]): AverageSet {
  const of = (a: AverageAlign) => pooled(parts.map((p) => p[a]));
  return { peak: of("peak"), rise50: of("rise50"), maxRise: of("maxRise") };
}

interface Ghost {
  path: string;
  label: string;
  status: string;
  layer: ViewerLayer | null;
}

export function useViewerLayers(opts: {
  cells: readonly CellPlan[];
  files: ReadonlyMap<string, HekaFile>;
  results: Readonly<Record<string, DetectedSeries | undefined>>;
  reviews: Readonly<Record<string, SeriesReview | undefined>>;
  current: string | null;
  ask: Ask;
  folder: DataFolder | null | undefined;
}) {
  const { cells, files, results, reviews, current, ask, folder } = opts;
  const units = useMemo(() => cells.flatMap((c) => c.units), [cells]);
  /** Layers turned off; every other one is drawn. The ghost starts on when chosen. */
  const [hidden, setHidden] = useState<ReadonlySet<string>>(new Set());
  /** Each other series' average: the average list it was worked out for, and the result. */
  const [averages, setAverages] = useState<Record<string, { sig: string; avg: AverageSet | null }>>({});
  const busy = useRef(false);
  const [ghost, setGhost] = useState<Ghost | null>(null);

  const others = useMemo(() => units.flatMap((u, i) => {
    const r = results[u.wave];
    if (!r || u.wave === current) return [];
    const review = reviews[u.wave];
    const standing = reviewedEvents(r.events, review);
    const tags = averageTags(r.events, review, r.params.traceDuration_ms * 1e-3, u.duration);
    const inAverage = standing.filter((e) => tags.get(e.peakTime)?.inAverage);
    const sig = `${inAverage.length}:${inAverage.reduce((s, e) => s + e.peakTime, 0)}`;
    return [{ u, i, standing, inAverage, sig }];
  }), [units, results, reviews, current]);

  const shown = useMemo(() => {
    const keys = [...others.map((o) => o.u.wave), ...(ghost?.layer ? ["ghost"] : [])];
    return new Set(keys.filter((k) => !hidden.has(k)));
  }, [others, ghost, hidden]);

  // the averages of the series drawn, one at a time in the worker
  useEffect(() => {
    if (busy.current) return;
    const next = others.find((o) => shown.has(o.u.wave) && averages[o.u.wave]?.sig !== o.sig);
    const file = next && files.get(next.u.stem);
    if (!next || !file) return;
    busy.current = true;
    void (async () => {
      let avg: AverageSet | null = null;
      try {
        const w = await readTraceAsIgorWave(file, next.u.trace);
        const events = next.inAverage.map(averageInput);
        const maxRise = maxRiseOf(results[next.u.wave]!.params);
        const r = await ask((id) => ({ kind: "average", id, y: w.y, dx: w.dx, events, before_s: WIDE_BEFORE_S, after_s: WIDE_AFTER_S, maxRise }));
        avg = r.average ?? null;
      } catch {
        avg = null;
      }
      busy.current = false;
      setAverages((a) => ({ ...a, [next.u.wave]: { sig: next.sig, avg } }));
    })();
  }, [others, shown, averages, files, ask, results]);

  const layers = useMemo<ViewerLayer[]>(() => [
    ...others.map((o) => {
      const cached = averages[o.u.wave];
      return {
        key: o.u.wave, label: `s${o.u.series.index}`, kind: "series" as const, color: seriesColor(o.i),
        title: `Series ${o.u.series.index} of ${o.u.stem}: ${o.standing.length} events standing, ${o.inAverage.length} in its average`,
        ...measures(o.standing),
        average: cached && cached.sig === o.sig ? cached.avg : ("loading" as const),
      };
    }),
    ...(ghost?.layer ? [ghost.layer] : []),
  ], [others, averages, ghost]);

  // the saved cells the folder holds, for the ghost
  const saved = useMemo(() => (folder ? buildLibrary([...folder.files.keys()], folder.dirs).filter((c) => c.spikes).map((c) => ({ cell: c.cell, path: c.spikes!.path })) : []), [folder]);

  async function chooseGhost(path: string) {
    if (!path) {
      setGhost(null);
      return;
    }
    if (!folder) return;
    const label = path.slice(path.lastIndexOf("/") + 1).replace(/\.spikes\.json$/, "");
    const say = (status: string, layer: ViewerLayer | null = null) => setGhost((g) => (g && g.path !== path ? g : { path, label, status, layer }));
    say("reading…");
    try {
      const f = JSON.parse(await readText(folder, path)) as SpikeFile;
      const stem = /^(.+?)g\d+s\d+sw\d+t\d+$/.exec(f.series?.[0]?.wave ?? "")?.[1];
      if (!stem) throw new Error("the file does not say which series it joined");
      const recPath = [...folder.files.keys()].find((p) => p.startsWith("lp/") && p.slice(p.lastIndexOf("/") + 1).toLowerCase() === `${stem.toLowerCase()}.dat`);
      if (!recPath) throw new Error(`its recording ${stem}.dat is not in the folder`);
      const heka = await openHeka(blobSource(await folder.files.get(recPath)!.getFile()));
      const saved = savedSeriesTimes(f);
      const avgLists = savedSeriesAverage(f);
      const standing: DetectedEvent[] = [];
      const intervals: number[] = [];
      const parts: AverageSet[] = [];
      for (let i = 0; i < f.series.length; i++) {
        const s = f.series[i];
        say(`series ${s.series} (${i + 1} of ${f.series.length})…`);
        let trace = null;
        for (const g of heka.groups) for (const hs of g.series) for (const sw of hs.sweeps) for (const t of sw.traces) if (igorWaveName(stem, g, hs, sw, t) === s.wave) trace = t;
        if (!trace) throw new Error(`${s.wave} is not in ${stem}.dat`);
        const w = await readTraceAsIgorWave(heka, trace);
        const r = await ask((id) => ({
          kind: "ghost", id, y: w.y, dx: w.dx, params: seriesSettings(f, i)?.params ?? null, saved: saved[i], average: avgLists ? avgLists[i] : null,
          duration_s: s.duration_s, before_s: WIDE_BEFORE_S, after_s: WIDE_AFTER_S,
        }));
        if (r.error) throw new Error(r.error);
        standing.push(...r.events);
        intervals.push(...measures(r.events).intervals);
        if (r.average) parts.push(r.average);
      }
      const m = measures(standing);
      const average = pooledSet(parts);
      say(`${standing.length} events, ${average.peak?.n ?? 0} in the average`, {
        key: "ghost", label, kind: "ghost", color: "var(--muted)",
        title: `${label}, as saved: ${standing.length} events, ${average.peak?.n ?? 0} in its average${f.review?.reviewed ? ", reviewed" : ""}${f.note ? `. Note: ${f.note}` : ""}`,
        amplitudes: m.amplitudes, widths: m.widths, intervals, average,
      });
      setHidden((h) => {
        const n = new Set(h);
        n.delete("ghost");
        return n;
      });
    } catch (e) {
      say(`not drawn: ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  const tools = folder ? (
    <p className="viewer-layers">
      <label title="A saved cell drawn faint and dashed behind these plots, to compare sizes and shapes with. Its recording is read and its events found again as saved, so it takes a moment.">
        <span className="sub">ghost:</span>{" "}
        <select value={ghost?.path ?? ""} onChange={(e) => void chooseGhost(e.target.value)} aria-label="Ghost: a saved cell to compare with">
          <option value="">none</option>
          {saved.map((s) => <option key={s.path} value={s.path}>{s.cell}</option>)}
        </select>
      </label>
      {ghost && <span className="sub"> {ghost.status}</span>}
    </p>
  ) : null;

  return {
    layers,
    shown,
    onShow: (key: string, on: boolean) => setHidden((h) => {
      const n = new Set(h);
      if (on) n.delete(key);
      else n.add(key);
      return n;
    }),
    tools,
  };
}
