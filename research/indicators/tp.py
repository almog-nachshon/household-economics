# Usage: python tp.py <data dir>/prices.pkl. Results in docs/indicator-test.md ("TP אחד").
# One take profit or three? Every BUY of the indicator (close above the prior 20-candle high, turning the direction up,
# above the EMA 200), entry at the signal close, SL at the prior 20-candle low. Exits compared, in R (risk units):
#   single TP at k R with the fixed SL; the 1/3-1/3-1/3 split at 1R/2R/3R; no TP, out on the indicator's SELL
#   (close below the prior 20-candle low, i.e. the trailing line) or the SL. Both hit in one candle = the SL first.
# A gap past a level fills at the open. Trades still open after MAXH candles close at that candle's close.
import pickle, sys
import numpy as np
import pandas as pd

px = pickle.load(open(sys.argv[1], "rb"))["px"]
SPLIT = pd.Timestamp("2019-01-01")
MAXH = 120

def ema(x, n):
    a = 2 / (n + 1); out = np.empty(len(x)); s = x[0]
    for i, v in enumerate(x): s = v if i == 0 else a * v + (1 - a) * s; out[i] = s
    return out

def exit_tp(o, h, l, c, i, e, sl, tp):
    for j in range(i + 1, min(i + 1 + MAXH, len(c))):
        if o[j] <= sl: return o[j]
        if o[j] >= tp: return o[j]
        if l[j] <= sl: return sl
        if h[j] >= tp: return tp
    return c[min(i + MAXH, len(c) - 1)]

def exit_trail(o, h, l, c, lo, i, e, sl):
    for j in range(i + 1, min(i + 1 + MAXH * 2, len(c))):
        if o[j] <= sl: return o[j]
        if l[j] <= sl: return sl
        if c[j] < lo[j]: return c[j]  # the indicator's SELL: close below the prior 20-candle low
    return c[min(i + MAXH * 2, len(c) - 1)]

rows = []
for s, d in px.items():
    d = d[d.index >= "2009-01-01"]
    if len(d) < 400: continue
    o, h, l, c = (d[k].to_numpy(float) for k in "ohlc")
    hi = pd.Series(h).shift(1).rolling(20).max().to_numpy()
    lo = pd.Series(l).shift(1).rolling(20).min().to_numpy()
    t = ema(c, 200)
    dr = 0
    for i in range(1, len(c) - 1):
        was = dr
        if np.isnan(hi[i]): continue
        dr = 1 if c[i] > hi[i] else -1 if c[i] < lo[i] else dr
        if not (dr == 1 and was != 1 and c[i] > t[i] and i > 220): continue
        e, sl = c[i], lo[i]
        r = e - sl
        if r <= 0: continue
        res = {"test": d.index[i] >= SPLIT, "riskpct": 100 * r / e}
        for k in (1, 1.5, 2, 2.5, 3, 4):
            res[f"TP {k}R"] = (exit_tp(o, h, l, c, i, e, sl, e + k * r) - e) / r
        res["3 TPs 1/2/3R"] = np.mean([(exit_tp(o, h, l, c, i, e, sl, e + k * r) - e) / r for k in (1, 2, 3)])
        res["no TP, indicator SELL"] = (exit_trail(o, h, l, c, lo, i, e, sl) - e) / r
        rows.append(res)

df = pd.DataFrame(rows)
cols = [x for x in df.columns if x not in ("test", "riskpct")]
print(f"trades {len(df)}, median risk {df.riskpct.median():.1f}% of the price")
for name, g in (("2010-2018", df[~df.test]), ("2019-2026", df[df.test])):
    print(f"\n{name} (n={len(g)})")
    for k in cols:
        x = g[k]
        print(f"  {k:24s} avg {x.mean():+.3f}R  win {100 * (x > 0).mean():4.1f}%  median {x.median():+.2f}R  worst-10% {x.quantile(.1):+.2f}R")
