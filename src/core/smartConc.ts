// Smart concatenate: put the events of several series on one time axis.
//
// Port of smartConc (JP_smart_conc_vAGG.ipf:28). Each series' peak times are
// shifted by the series' start time minus the FIRST series' start time, so the
// result is one stream of event times whose zero is the start of the first
// series. The stretches between series, when nothing was recorded, are
// reported as gaps.
//
// What is ported: the event times (_sct), the gap outline (_gapx, _gapy) and
// the durations and gap lists Igor writes into the _sct wave note.
// Not ported yet: the cut-out event traces (_scx, _scy), which only the plot
// needs, and the shuffle database.
//
// Departures from the Igor code, each deliberate:
// - Igor inserts a 0 into an empty _ptb wave and leaves it there
//   (JP_smart_conc_vAGG.ipf:165). The input is not modified here.
// - With no events in any series Igor leaves a one-point _sct holding 0 and
//   returns an empty string. Here the times are simply empty.
// - Igor keeps the gap lists as text made with num2str (6 significant digits).
//   Here they are numbers.
//
// Kept, because the result depends on it: a series whose first peak time is
// exactly 0 contributes no events (Igor reads that as "empty", :126 and :137).
// Series are taken in the order given; Igor does not sort them by time either.

export interface ConcSeries {
  /** For messages only, e.g. Igor's wave name. */
  name: string;
  /** Absolute start time, s: the sweep's PatchMaster time stamp (Igor's START note). */
  start: number;
  /** Recorded length, s: points x sample interval (Igor's rightx - leftx). */
  duration: number;
  /** Peak times within the series, s [_ptb]. */
  peakTimes: ArrayLike<number>;
}

export interface ConcSeriesInfo {
  name: string;
  /** Added to this series' peak times: start minus the first series' start, s. */
  offset: number;
  /** Unrecorded time between the previous series' end and this one's start, s; 0 for the first. */
  gapBefore: number;
  /** Events this series contributed. */
  nEvents: number;
}

export interface SmartConcResult {
  /** Concatenated event times, s from the start of the first series [_sct]. */
  times: Float64Array;
  /** Outline of the gaps for plotting, exactly as Igor builds it [_gapx]. */
  gapX: Float64Array;
  /** 1 inside a gap, 0 outside [_gapy]. */
  gapY: Float64Array;
  /** First start to last end, s (note key DURATION). */
  duration: number;
  /** Recorded time only, s (RECDURATION). */
  recDuration: number;
  /** Unrecorded time only, s (GAPDURATION). */
  gapDuration: number;
  /** Start of each gap, s (GAPSTARTS). */
  gapStarts: number[];
  /** End of each gap, s (GAPENDS). */
  gapEnds: number[];
  series: ConcSeriesInfo[];
}

/** Half-width of the step Igor draws at each gap edge, s. */
const GAP_EDGE = 0.0001;

export function smartConc(list: readonly ConcSeries[]): SmartConcResult {
  if (list.length === 0) throw new Error("smartConc: no series given");

  const times: number[] = [];
  const gapX: number[] = [0];
  const gapY: number[] = [0];
  const gapStarts: number[] = [];
  const gapEnds: number[] = [];
  const series: ConcSeriesInfo[] = [];

  const t0 = list[0].start;
  let duration = 0;
  let recDuration = 0;
  let gapDuration = 0;
  let previousEnd = 0;

  list.forEach((s, i) => {
    const offset = s.start - t0;
    let gap = 0;
    if (i > 0) {
      gap = s.start - previousEnd;
      const gapStart = previousEnd - t0;
      gapX.push(gapStart - GAP_EDGE, gapStart, offset, offset + GAP_EDGE);
      gapY.push(0, 1, 1, 0);
      gapStarts.push(gapStart);
      gapEnds.push(offset);
    }

    let nEvents = 0;
    if (s.peakTimes.length > 0 && s.peakTimes[0] !== 0) {
      for (let k = 0; k < s.peakTimes.length; k++) times.push(s.peakTimes[k] + offset);
      nEvents = s.peakTimes.length;
    }

    recDuration += s.duration;
    gapDuration += gap;
    duration += s.duration + gap;
    previousEnd = s.start + s.duration;
    series.push({ name: s.name, offset, gapBefore: gap, nEvents });
  });

  gapX.push(duration);
  gapY.push(0);

  return {
    times: Float64Array.from(times),
    gapX: Float64Array.from(gapX),
    gapY: Float64Array.from(gapY),
    duration,
    recDuration,
    gapDuration,
    gapStarts,
    gapEnds,
    series,
  };
}
