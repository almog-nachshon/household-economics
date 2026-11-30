# The "indicator vs a coin flip" test on the site's own universe. Usage: python test.py <data dir> [out.md]
# Every BUY is scored by whether the price reaches +1 ATR before -1 ATR within 20 candles (a tie in one candle counts
# half, neither = no result), the same criterion as the TradeIQ video. The bar to beat is not 50% but the same score
# for buying on every day (stocks drift up), on the same symbols and dates. Parameters are picked only on 2010-2018;
# 2019-2026 is the untouched check. Also reported: holding from each BUY to the next SELL, against buy and hold.
import math, os, pickle, sys
import numpy as np
import pandas as pd

DATA, OUT = sys.argv[1], (sys.argv[2] if len(sys.argv) > 2 else None)
# PRICES / SPLIT / LABEL pick another timeframe (fetch_intraday.py); the default is the daily test.
px = pickle.load(open(os.path.join(DATA, os.environ.get("PRICES", "prices.pkl")), "rb"))["px"]
SPLIT = pd.Timestamp(os.environ.get("SPLIT", "2019-01-01"))
LABEL = os.environ.get("LABEL", "יומי")
H = 20

def rma(x, n):
    out = np.full(len(x), np.nan); a = 1.0 / n; s = np.nan
    for i, v in enumerate(x):
        if np.isnan(v): continue
        s = v if np.isnan(s) else s + a * (v - s)
        out[i] = s
    return out

def ema(x, n):
    return pd.Series(x).ewm(span=n, adjust=False).mean().to_numpy()

def atr(h, l, c, n):
    pc = np.r_[np.nan, c[:-1]]
    tr = np.nanmax(np.c_[h - l, np.abs(h - pc), np.abs(l - pc)], axis=1)
    return rma(tr, n)

def flips(direction):
    # direction: +1 long / -1 short per bar (0 = undecided). BUY where it turns +1, SELL where it turns -1.
    d = np.asarray(direction); prev = np.r_[0, d[:-1]]
    return (d == 1) & (prev == -1), (d == -1) & (prev == 1), d

# ---- indicators (standard public formulas, default inputs unless a grid is given) ----
def supertrend(h, l, c, n=10, m=3.0):
    a = atr(h, l, c, n); hl2 = (h + l) / 2
    up = hl2 - m * a; dn = hl2 + m * a
    d = np.zeros(len(c)); fu = up.copy(); fd = dn.copy()
    for i in range(1, len(c)):
        if np.isnan(a[i]): continue
        fu[i] = max(up[i], fu[i - 1]) if not np.isnan(fu[i - 1]) and c[i - 1] > fu[i - 1] else up[i]
        fd[i] = min(dn[i], fd[i - 1]) if not np.isnan(fd[i - 1]) and c[i - 1] < fd[i - 1] else dn[i]
        prev = d[i - 1] or 1
        d[i] = 1 if (prev == -1 and c[i] > fd[i - 1]) else -1 if (prev == 1 and c[i] < fu[i - 1]) else prev
    return flips(d), np.where(d == 1, fu, fd)

def chandelier(h, l, c, n=22, m=3.0):
    a = atr(h, l, c, n)
    hc = pd.Series(c).rolling(n).max().to_numpy(); lc = pd.Series(c).rolling(n).min().to_numpy()
    ls = hc - m * a; ss = lc + m * a; d = np.zeros(len(c))
    for i in range(1, len(c)):
        if np.isnan(ls[i]) or np.isnan(ls[i - 1]): d[i] = d[i - 1]; continue
        if c[i - 1] > ls[i - 1]: ls[i] = max(ls[i], ls[i - 1])
        if c[i - 1] < ss[i - 1]: ss[i] = min(ss[i], ss[i - 1])
        d[i] = 1 if c[i] > ss[i - 1] else -1 if c[i] < ls[i - 1] else (d[i - 1] or 1)
    return flips(d), np.where(d == 1, ls, ss)

def utbot(h, l, c, key=1.0, n=10):
    loss = key * atr(h, l, c, n); ts = np.full(len(c), np.nan); d = np.zeros(len(c))
    for i in range(1, len(c)):
        if np.isnan(loss[i]): continue
        p = ts[i - 1]
        if np.isnan(p): ts[i] = c[i] - loss[i]
        elif c[i] > p and c[i - 1] > p: ts[i] = max(p, c[i] - loss[i])
        elif c[i] < p and c[i - 1] < p: ts[i] = min(p, c[i] + loss[i])
        else: ts[i] = c[i] - loss[i] if c[i] > p else c[i] + loss[i]
        d[i] = 1 if c[i] > ts[i] else -1
    return flips(d), ts

def donchian(h, l, c, n=20):
    hi = pd.Series(h).shift(1).rolling(n).max().to_numpy(); lo = pd.Series(l).shift(1).rolling(n).min().to_numpy()
    d = np.zeros(len(c))
    for i in range(1, len(c)):
        d[i] = 1 if c[i] > hi[i] else -1 if c[i] < lo[i] else d[i - 1]
    return flips(d), None

def donchian_trend(h, l, c, n=20, e=200):
    # Donchian 20 taken only on the side of the long trend: BUY above the EMA 200, SELL below it.
    (b, se, d), _ = donchian(h, l, c, n)
    t = ema(c, e)
    return (b & (c > t), se & (c < t), d), None

def ema_cross(h, l, c, f=9, s=21):
    d = np.where(ema(c, f) > ema(c, s), 1, -1); d[:s] = 0
    return flips(d), None

def psar(h, l, c, step=0.02, mx=0.2):
    n = len(c); d = np.zeros(n); sar = np.full(n, np.nan)
    up = True; af = step; ep = h[0]; s = l[0]
    for i in range(1, n):
        s = s + af * (ep - s)
        if up:
            s = min(s, l[i - 1], l[i - 2] if i > 1 else l[i - 1])
            if l[i] < s: up = False; s = ep; ep = l[i]; af = step
            elif h[i] > ep: ep = h[i]; af = min(af + step, mx)
        else:
            s = max(s, h[i - 1], h[i - 2] if i > 1 else h[i - 1])
            if h[i] > s: up = True; s = ep; ep = h[i]; af = step
            elif l[i] < ep: ep = l[i]; af = min(af + step, mx)
        sar[i] = s; d[i] = 1 if up else -1
    d[:5] = 0
    return flips(d), sar

def halftrend(h, l, c, amp=2, dev=2):
    a2 = atr(h, l, c, 100) / 2
    hp = pd.Series(h).rolling(amp).max().to_numpy(); lp = pd.Series(l).rolling(amp).min().to_numpy()
    hma = pd.Series(h).rolling(amp).mean().to_numpy(); lma = pd.Series(l).rolling(amp).mean().to_numpy()
    trend = 0; nxt = 0; maxlow = l[0]; minhigh = h[0]; d = np.zeros(len(c))
    for i in range(1, len(c)):
        if np.isnan(a2[i]) or np.isnan(hma[i]): continue
        if nxt == 1:
            maxlow = max(lp[i], maxlow)
            if hma[i] < maxlow and c[i] < l[i - 1]: trend = 1; nxt = 0; minhigh = hp[i]
        else:
            minhigh = min(hp[i], minhigh)
            if lma[i] > minhigh and c[i] > h[i - 1]: trend = 0; nxt = 1; maxlow = lp[i]
        d[i] = 1 if trend == 0 else -1
    return flips(d), None

def rangefilter(h, l, c, per=100, mult=3.0):
    r = ema(ema(np.abs(np.diff(c, prepend=c[0])), per), per * 2 - 1) * mult
    f = np.zeros(len(c)); f[0] = c[0]; d = np.zeros(len(c)); upw = 0; dnw = 0; state = 0
    for i in range(1, len(c)):
        p = f[i - 1]
        f[i] = (p if c[i] - r[i] < p else c[i] - r[i]) if c[i] > p else (p if c[i] + r[i] > p else c[i] + r[i])
        upw = upw + 1 if f[i] > p else 0 if f[i] < p else upw
        dnw = dnw + 1 if f[i] < p else 0 if f[i] > p else dnw
        if c[i] > f[i] and upw > 0: state = 1
        elif c[i] < f[i] and dnw > 0: state = -1
        d[i] = state
    d[:per] = 0
    return flips(d), f

def var_ma(c, n=2, cmo=9):
    # VAR / VIDYA: an EMA whose speed follows the Chande momentum of the last 9 closes (the OTT's moving average).
    d = np.diff(c, prepend=c[0]); up = pd.Series(np.maximum(d, 0)).rolling(cmo).sum().to_numpy()
    dn = pd.Series(np.maximum(-d, 0)).rolling(cmo).sum().to_numpy()
    k = np.nan_to_num(np.abs((up - dn) / (up + dn)))
    a = 2.0 / (n + 1); out = np.zeros(len(c)); out[0] = c[0]
    for i in range(1, len(c)):
        out[i] = a * k[i] * c[i] + (1 - a * k[i]) * out[i - 1]
    return out

def ott(h, l, c, n=2, pct=1.4):
    # Optimized Trend Tracker: a percent trailing stop around the VAR average, shifted by half the percent; BUY when
    # the average crosses above the OTT line of two candles before, SELL when it crosses below.
    m = var_ma(c, n); f = m * pct / 100
    ls = m - f; ss = m + f; d = np.ones(len(c))
    for i in range(1, len(c)):
        if m[i] > ls[i - 1]: ls[i] = max(ls[i], ls[i - 1])
        if m[i] < ss[i - 1]: ss[i] = min(ss[i], ss[i - 1])
        d[i] = 1 if (d[i - 1] == -1 and m[i] > ss[i - 1]) else -1 if (d[i - 1] == 1 and m[i] < ls[i - 1]) else d[i - 1]
    mt = np.where(d == 1, ls, ss)
    o = np.where(m > mt, mt * (200 + pct) / 200, mt * (200 - pct) / 200)
    o2 = np.r_[np.nan, np.nan, o[:-2]]
    side = np.where(m > o2, 1, np.where(m < o2, -1, 0)); side[:30] = 0
    for i in range(1, len(side)):
        if side[i] == 0: side[i] = side[i - 1]
    return flips(side), o

def ours(h, l, c, v):
    # The current indicator: uptrend (close > SMA50 > SMA200), close above the prior 20-bar high on 1.25x volume;
    # out on a close below the breakout level, SMA 50 or a 3-ATR trail from the peak.
    s50 = pd.Series(c).rolling(50).mean().to_numpy(); s200 = pd.Series(c).rolling(200).mean().to_numpy()
    up20 = pd.Series(h).shift(1).rolling(20).max().to_numpy()
    pv = pd.Series(v).shift(1).rolling(20).mean().to_numpy()
    tr = np.nanmax(np.c_[h - l, np.abs(h - np.r_[np.nan, c[:-1]]), np.abs(l - np.r_[np.nan, c[:-1]])], axis=1)
    a14 = pd.Series(tr).rolling(14).mean().to_numpy()
    buy = np.zeros(len(c), bool); sell = np.zeros(len(c), bool); d = np.full(len(c), -1)
    on = False; brk = peak = ex = np.nan
    for i in range(201, len(c)):
        if on and (c[i] < brk or c[i] < s50[i] or c[i] < ex):
            sell[i] = True; on = False
        elif not on and c[i] > s50[i] > s200[i] and c[i] > up20[i] and pv[i] > 0 and v[i] >= 1.25 * pv[i] \
                and (c[i - 1] <= up20[i - 1] or not (c[i - 1] > s50[i - 1] > s200[i - 1]) or v[i - 1] < 1.25 * pv[i - 1]):
            buy[i] = True; on = True; peak = c[i]; brk = up20[i]; ex = peak - 3 * a14[i]
        if on:
            peak = max(peak, c[i]); ex = max(ex, peak - 3 * a14[i]); d[i] = 1
    return (buy, sell, d), None

GRID = {
    "Optimized Trend Tracker": (ott, [dict(n=2, pct=p) for p in (1.4, 2.0, 3.0, 5.0)] + [dict(n=5, pct=3.0)]),
    "Supertrend": (supertrend, [dict(n=10, m=m) for m in (2.0, 3.0, 4.0)] + [dict(n=14, m=3.0)]),
    "Chandelier Exit": (chandelier, [dict(n=22, m=m) for m in (2.0, 3.0, 4.0)] + [dict(n=14, m=3.0)]),
    "UT Bot": (utbot, [dict(key=k, n=10) for k in (1.0, 2.0, 3.0)]),
    "HalfTrend": (halftrend, [dict(amp=a) for a in (2, 3, 5)]),
    "Donchian": (donchian, [dict(n=n) for n in (20, 55)]),
    "Donchian + EMA 200": (donchian_trend, [dict(n=20, e=200)]),
    "EMA cross": (ema_cross, [dict(f=9, s=21), dict(f=20, s=50)]),
    "Parabolic SAR": (psar, [dict(step=0.02, mx=0.2)]),
    "Range Filter": (rangefilter, [dict(per=100, mult=3.0), dict(per=50, mult=2.0)]),
}

def outcome(h, l, c, a, idx, sign):
    # +1 ATR before -1 ATR (sign=+1 for BUY, -1 for SELL): 1 win, 0 loss, 0.5 same-candle tie, nan none in H candles.
    res = np.full(len(idx), np.nan)
    for k, i in enumerate(idx):
        if np.isnan(a[i]) or i + 1 >= len(c): continue
        e = c[i]; tgt = e + sign * a[i]; stp = e - sign * a[i]
        for j in range(i + 1, min(i + 1 + H, len(c))):
            win = h[j] >= tgt if sign > 0 else l[j] <= tgt
            lose = l[j] <= stp if sign > 0 else h[j] >= stp
            if win or lose:
                res[k] = 0.5 if (win and lose) else 1.0 if win else 0.0
                break
    return res

def baseline(h, l, c, a, sign, step=3):
    return outcome(h, l, c, a, np.arange(200, len(c) - 1, step), sign), np.arange(200, len(c) - 1, step)

def holding(c, buy, sell, dates, start, end):
    # Long from each BUY close to the next SELL close; returns per trade.
    out = []; entry = None
    for i in range(len(c)):
        if buy[i] and entry is None and start <= dates[i] < end: entry = i
        elif sell[i] and entry is not None:
            out.append(c[i] / c[entry] - 1); entry = None
    return out

prep = {}
ATRPCT = []
for s, d in px.items():
    d = d[d.index >= "2010-01-01"]
    if len(d) < 400: continue
    h, l, c, v = (d[k].to_numpy(float) for k in "hlcv")
    ATRPCT.append(float(np.nanmedian(atr(h, l, c, 14) / c)))
    v = np.nan_to_num(v)
    prep[s] = (h, l, c, v, atr(h, l, c, 14), d.index)

def score(fn, params, period):
    start, end = period
    wins = []; base = []; sw = []; sbase = []; trades = []; bh = []; n_buy = 0
    for s, (h, l, c, v, a, dates) in prep.items():
        (buy, sell, _), _ = fn(h, l, c, v) if fn is ours else fn(h, l, c, **params)
        m = (dates >= start) & (dates < end)
        bi = np.where(buy & m)[0]; si = np.where(sell & m)[0]; n_buy += len(bi)
        wins += list(outcome(h, l, c, a, bi, 1)); sw += list(outcome(h, l, c, a, si, -1))
        b, bidx = baseline(h, l, c, a, 1); keep = m[bidx]; base += list(b[keep])
        sb, _ = baseline(h, l, c, a, -1); sbase += list(sb[keep])
        trades += holding(c, buy, sell, dates, start, end)
        mi = np.where(m)[0]
        if len(mi) > 1: bh.append(c[mi[-1]] / c[mi[0]] - 1)
    w = np.array([x for x in wins if not np.isnan(x)]); b = np.array([x for x in base if not np.isnan(x)])
    x = np.array([y for y in sw if not np.isnan(y)]); y = np.array([z for z in sbase if not np.isnan(z)])
    p0 = b.mean(); z = (w.mean() - p0) / math.sqrt(p0 * (1 - p0) / max(len(w), 1)) if len(w) else float("nan")
    q0 = y.mean(); zs = (x.mean() - q0) / math.sqrt(q0 * (1 - q0) / max(len(x), 1)) if len(x) else float("nan")
    t = np.array(trades)
    return dict(n=len(w), buy=w.mean() if len(w) else float("nan"), base=p0, edge=(w.mean() - p0) if len(w) else float("nan"), z=z,
                sell=x.mean() if len(x) else float("nan"), sbase=q0, sedge=(x.mean() - q0) if len(x) else float("nan"), zs=zs,
                trades=len(t), avg=t.mean() if len(t) else float("nan"), winp=(t > 0).mean() if len(t) else float("nan"))

print("median ATR %.3f%% of the price" % (100 * float(np.median(ATRPCT))))
TRAIN = (pd.Timestamp("2010-01-01"), SPLIT); TEST = (SPLIT, pd.Timestamp("2030-01-01"))
rows = []
ONLY = os.environ.get("ONLY")
for name, (fn, grid) in GRID.items():
    if ONLY and name not in ONLY.split(","): continue
    tr = [(p, score(fn, p, TRAIN)) for p in grid]
    best_p, best_tr = max(tr, key=lambda t: (t[1]["edge"] if not math.isnan(t[1]["edge"]) else -9))
    te = score(fn, best_p, TEST)
    rows.append((name, best_p, best_tr, te, tr))
    print(name, best_p, "train edge %.3f z %.1f | test edge %.3f z %.1f n %d | sell edge %.3f" % (best_tr["edge"], best_tr["z"], te["edge"], te["z"], te["n"], te["sedge"]), flush=True)
tr = score(ours, {}, TRAIN); te = score(ours, {}, TEST)
rows.append(("Ours (breakout)", {}, tr, te, [({}, tr)]))
print("ours train edge %.3f | test edge %.3f z %.1f n %d" % (tr["edge"], te["edge"], te["z"], te["n"]))

if OUT:
    pct = lambda x: "—" if x is None or (isinstance(x, float) and math.isnan(x)) else f"{x * 100:.1f}%"
    pp = lambda x: "—" if math.isnan(x) else f"{x * 100:+.1f}"
    L = ["# אינדיקטורים מול הטלת מטבע: הבדיקה על היקום של האתר", "",
         f"נתונים: Yahoo, יומי, {len(prep)} ניירות (כל המועמדים באתר ועוד מניות וקרנות גדולות), 2010 עד 27.11.2026.",
         "קריטריון: אחרי BUY, האם המחיר מגיע ל-‎+1 ATR לפני ‎-1 ATR בתוך 20 נרות (כמו בסרטון של TradeIQ). תיקו באותו נר = חצי.",
         "הרף: אותו ציון לקנייה בכל יום, על אותם ניירות ותאריכים. מניות נוטות לעלות, ולכן הרף גבוה מ-50%.",
         "פרמטרים נבחרו רק על 2010-2018. 2019-2026 היא הבדיקה שלא נגעו בה. z מעל 2 = כנראה לא מקרי.", "",
         "| אינדיקטור | פרמטרים | BUY אימון (מול רף) | BUY בדיקה | רף בדיקה | יתרון בבדיקה | z | SELL יתרון בבדיקה | עסקאות | ממוצע לעסקה | עסקאות רווחיות |",
         "|---|---|---|---|---|---|---|---|---|---|---|"]
    for name, p, a, b, _ in sorted(rows, key=lambda r: -(r[3]["edge"] if not math.isnan(r[3]["edge"]) else -9)):
        L.append(f"| {name} | {', '.join(f'{k}={v}' for k, v in p.items()) or 'קבוע'} | {pct(a['buy'])} ({pp(a['edge'])}) | {pct(b['buy'])} | {pct(b['base'])} | {pp(b['edge'])} | {b['z']:.1f} | {pp(b['sedge'])} | {b['trades']} | {pct(b['avg'])} | {pct(b['winp'])} |")
    open(OUT, "w", encoding="utf-8").write("\n".join(L) + "\n")
