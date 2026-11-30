# Is it worth buying in the middle of an open Donchian-20 long, not on the BUY day? Usage: python midtrend.py <data dir>
# Same criterion as test.py (+1 ATR before -1 ATR within 20 candles, against buying on any day), split by how far the
# price already is above the trail (the 20-candle low), in ATRs, and by how many days the long has run.
import os, pickle, sys
import numpy as np
import pandas as pd
sys.argv = [sys.argv[0], sys.argv[1]]
src = open(os.path.join(os.path.dirname(__file__), "test.py"), encoding="utf-8").read()
exec(src.split("prep = {}")[0])  # the indicator and scoring functions only

SPLIT = pd.Timestamp("2019-01-01")
rows = []
for s, d in px.items():
    d = d[d.index >= "2010-01-01"]
    if len(d) < 400: continue
    h, l, c = (d[k].to_numpy(float) for k in "hlc")
    a = atr(h, l, c, 14)
    (buy, sell, dirs), _ = donchian(h, l, c, 20)
    lo = pd.Series(l).shift(1).rolling(20).min().to_numpy()
    t = ema(c, 200)
    age = np.zeros(len(c), int)
    for i in range(1, len(c)):
        age[i] = age[i - 1] + 1 if dirs[i] == 1 and dirs[i - 1] == 1 else 0
    idx = np.arange(220, len(c) - 1)
    res = outcome(h, l, c, a, idx, 1)
    for k, i in enumerate(idx):
        if np.isnan(res[k]) or np.isnan(a[i]) or a[i] <= 0: continue
        rows.append((d.index[i] >= SPLIT, dirs[i] == 1 and c[i] > t[i], age[i], (c[i] - lo[i]) / a[i], res[k]))
df = pd.DataFrame(rows, columns=["test", "long", "age", "dist", "win"])
for period, g in (("2010-2018", df[~df.test]), ("2019-2026", df[df.test])):
    base = g.win.mean()
    print(f"\n{period}: any day {base:.3f} (n={len(g)})")
    on = g[g.long & (g.age > 0)]
    print(f"  mid-trend, above EMA200: {on.win.mean():.3f} (n={len(on)}) edge {on.win.mean() - base:+.3f}")
    for lo_, hi_ in ((0, 1), (1, 2), (2, 3), (3, 5), (5, 99)):
        b = on[(on.dist >= lo_) & (on.dist < hi_)]
        print(f"    {lo_}-{hi_} ATR above the trail: {b.win.mean():.3f} (n={len(b)}) edge {b.win.mean() - base:+.3f}")
    for lo_, hi_ in ((1, 10), (10, 30), (30, 60), (60, 999)):
        b = on[(on.age >= lo_) & (on.age < hi_)]
        print(f"    long running {lo_}-{hi_} days: {b.win.mean():.3f} (n={len(b)}) edge {b.win.mean() - base:+.3f}")
