"""Read only. Spikes per 100 ms bin (one imaging frame at 10 Hz) for the newest revision of every reviewed spike file
that names its imaging recording. Bins start at the file's t = 0 (imaging start); the frame phase is not known, so the
last two counts, which do not depend on it, are given too. Counts only, no event times.

    python tools/aps_per_frame.py SPIKES_FOLDER > table.tsv
"""
import bisect, collections, glob, json, os, re, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from tool_version import version_line  # noqa: E402

if "--version" in sys.argv:
    print(version_line()); sys.exit(0)
if len(sys.argv) != 2:
    sys.exit(__doc__)
d = sys.argv[1]; new = {}
print(f"# {version_line()}. Bins of 100 ms from t = 0; counts only.")
for f in glob.glob(os.path.join(d,'*.spikes.json')):
    m=re.match(r'(.+)\.r(\d+)\.spikes\.json$',os.path.basename(f))
    if m and int(m[2])>new.get(m[1],(0,))[0]: new[m[1]]=(int(m[2]),f)
print('cell\trev\tslice\toffset_s\tn\tbins_1\tbins_2\tbins_3\tbins_4plus\tAPs_sharing_bin\tpct_sharing\tmost_in_bin\tAPs_with_neighbour_lt100ms\tmost_in_any_100ms\tpairs_lt5ms\tbefore_t0')
for c,(r,f) in sorted(new.items()):
    j=json.load(open(f,encoding='utf8')); tz=j.get('timeZero') or {}; im=tz.get('imaging') or []
    if not im or not (j.get('review') or {}).get('reviewed'): continue
    t=sorted(j['times']); n=len(t); off=im[0].get('offset_s',0)
    b=collections.Counter(int((x-off)//0.1) for x in t if x>=off); h=collections.Counter(min(v,4) for v in b.values())
    share=sum(v for v in b.values() if v>=2)
    nb=sum(1 for i,x in enumerate(t) if (i>0 and x-t[i-1]<.1) or (i+1<n and t[i+1]-x<.1))
    mw=max((bisect.bisect_left(t,x+.1)-i for i,x in enumerate(t)),default=0)
    p5=sum(1 for a,bb in zip(t,t[1:]) if bb-a<.005)
    print(f"{c}\t{r}\t{im[0]['recording']}\t{off}\t{n}\t{h[1]}\t{h[2]}\t{h[3]}\t{h[4]}\t{share}\t{100*share/max(n,1):.0f}\t{max(b.values(),default=0)}\t{nb}\t{mw}\t{p5}\t{sum(x<off for x in t)}")
