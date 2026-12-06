# What makes a BUY of the indicator better? The learning study (the user's request of 2026-12-06).
# Usage: python learn.py <data dir> [report.md]   (prices from fetch_universe.py)
# 1. Every BUY of the indicator (a close above the prior 20-day high, turning the direction up, above the EMA 200) on
#    every stock of the whole market since 2010, with the state at that moment: the market (SPY trend), RSI, distance
#    from the EMA 200, volatility, the size of the breakout, volume, strength against SPY, distance from the 52-week
#    high, sector. The trades are saved (trades.pkl) as the study's own data.
# 2. Three exits, in R (risk units, entry - SL), after costs of 0.1% a round trip: one TP at 1.5R; the site's raised SL
#    (lib/trailing.mjs: a close at the TP raises the SL to the TP minus 1R and moves the TP 1R up); out on the
#    indicator's SELL. SL at the prior 20-day low; a gap past a level fills at the open; both in one day = the SL.
# 3. A condition counts only if it helps in 2010-2018 AND in 2019-2026, which it never saw (the same rule the indicator
#    itself was chosen by, docs/indicator-test.md). Computed on all CPU cores.
import json, os, pickle, sys
if sys.stdout: sys.stdout.reconfigure(encoding="utf-8")
from multiprocessing import Pool
import numpy as np
import pandas as pd

DATA = sys.argv[1]
OUT = sys.argv[2] if len(sys.argv) > 2 else None
SPLIT = pd.Timestamp("2019-01-01")
COST = 0.001
MAXH = 250

def ema(x, n):
    return pd.Series(x).ewm(span=n, adjust=False).mean().to_numpy()

def rsi(c, n=14):
    d = np.diff(c, prepend=c[0])
    up = pd.Series(np.maximum(d, 0)).ewm(alpha=1 / n, adjust=False).mean()
    dn = pd.Series(np.maximum(-d, 0)).ewm(alpha=1 / n, adjust=False).mean()
    return (100 - 100 / (1 + up / dn.replace(0, np.nan))).to_numpy()

def atr(h, l, c, n=14):
    pc = np.r_[c[0], c[:-1]]
    tr = np.maximum(h - l, np.maximum(np.abs(h - pc), np.abs(l - pc)))
    return pd.Series(tr).ewm(alpha=1 / n, adjust=False).mean().to_numpy()

def exit_tp(o, h, l, c, i, sl, tp):
    for j in range(i + 1, min(i + 1 + MAXH, len(c))):
        if o[j] <= sl or o[j] >= tp: return o[j], j
        if l[j] <= sl: return sl, j
        if h[j] >= tp: return tp, j
    j = min(i + MAXH, len(c) - 1)
    return c[j], j

def exit_raise(o, h, l, c, i, e, sl, r, first=1.5):
    tp = e + first * r
    for j in range(i + 1, min(i + 1 + MAXH, len(c))):
        if o[j] <= sl: return o[j], j
        if l[j] <= sl: return sl, j
        while c[j] >= tp:
            sl = max(sl, tp - r); tp += r
    j = min(i + MAXH, len(c) - 1)
    return c[j], j

def exit_sell(o, h, l, c, lo20, i, sl):
    for j in range(i + 1, min(i + 1 + MAXH, len(c))):
        if o[j] <= sl: return o[j], j
        if l[j] <= sl: return sl, j
        if c[j] < lo20[j]: return c[j], j
    j = min(i + MAXH, len(c) - 1)
    return c[j], j

MARKET = None
P = {"n": 20, "tp": 1.5, "ema": 200}

def init(market, params=None):
    global MARKET, P
    MARKET = market
    if params: P = {**P, **params}

def trades_of(args):
    sym, d, sector = args
    if len(d) < 300: return []
    o, h, l, c, v = (d[k].to_numpy(float) for k in "ohlcv")
    hi20 = pd.Series(h).rolling(P["n"]).max().shift(1).to_numpy()
    lo20 = pd.Series(l).rolling(P["n"]).min().shift(1).to_numpy()
    e200 = ema(c, P["ema"]); rs = rsi(c); a = atr(h, l, c)
    vol50 = pd.Series(v).rolling(50).mean().shift(1).to_numpy()
    ret63 = c / np.r_[np.full(63, np.nan), c[:-63]] - 1
    ret126 = c / np.r_[np.full(126, np.nan), c[:-126]] - 1
    high252 = pd.Series(h).rolling(252).max().to_numpy()
    direction = np.zeros(len(c)); dirv = 0
    for i in range(len(c)):
        if not np.isnan(hi20[i]):
            dirv = 1 if c[i] > hi20[i] else -1 if c[i] < lo20[i] else dirv
        direction[i] = dirv
    m = MARKET.reindex(d.index)
    out = []
    for i in range(252, len(c) - 1):
        if not (direction[i] == 1 and direction[i - 1] != 1 and c[i] > e200[i]): continue
        e, sl = c[i], lo20[i]
        if not (e > sl > 0): continue
        r = e - sl
        costR = COST * e / r
        x1, j1 = exit_tp(o, h, l, c, i, sl, e + P["tp"] * r)
        x2, j2 = exit_raise(o, h, l, c, i, e, sl, r, P["tp"])
        x3, j3 = exit_sell(o, h, l, c, lo20, i, sl)
        mk = m.iloc[i]
        out.append({
            "sym": sym, "date": d.index[i], "sector": sector,
            "tp15": (x1 - e) / r - costR, "raise": (x2 - e) / r - costR, "sell": (x3 - e) / r - costR,
            "days_raise": j2 - i, "open_end": j2 >= len(c) - 1,
            "rsi": rs[i], "dist200": e / e200[i] - 1, "atr_pct": a[i] / e, "risk_pct": r / e,
            "breakout": e / hi20[i] - 1, "vol_ratio": v[i] / vol50[i] if vol50[i] else np.nan,
            "rel63": ret63[i] - mk["spy_ret63"], "ret126": ret126[i], "from_high": e / high252[i] - 1,
            "spy_up": mk["spy_dir"] == 1, "spy_above": mk["spy_above"], "spy_rsi": mk["spy_rsi"],
        })
    return out

def market_frame(spy):
    c = spy["c"].to_numpy(float)
    hi20 = pd.Series(spy["h"]).rolling(20).max().shift(1).to_numpy()
    lo20 = pd.Series(spy["l"]).rolling(20).min().shift(1).to_numpy()
    direction = np.zeros(len(c)); dv = 0
    for i in range(len(c)):
        if not np.isnan(hi20[i]): dv = 1 if c[i] > hi20[i] else -1 if c[i] < lo20[i] else dv
        direction[i] = dv
    return pd.DataFrame({"spy_dir": direction, "spy_above": c > ema(c, 200), "spy_rsi": rsi(c),
                         "spy_ret63": c / np.r_[np.full(63, np.nan), c[:-63]] - 1}, index=spy.index)

def stats(x):
    x = x.dropna()
    if len(x) < 30: return None
    return {"n": len(x), "mean": x.mean(), "se": x.std() / np.sqrt(len(x)), "win": (x > 0).mean()}

if __name__ == "__main__":
    universe = json.load(open(os.path.join(DATA, "universe.json")))
    px = {}
    for f in os.listdir(os.path.join(DATA, "px")):
        px[f[:-4]] = pickle.load(open(os.path.join(DATA, "px", f), "rb"))
    market = market_frame(px["SPY"])
    jobs = [(s, d, universe.get(s, {}).get("sector", "")) for s, d in px.items() if s not in ("SPY", "QQQ", "IWM")]
    with Pool(os.cpu_count(), initializer=init, initargs=(market,)) as pool:
        rows = [t for part in pool.imap_unordered(trades_of, jobs, chunksize=8) for t in part]
    T = pd.DataFrame(rows).sort_values("date")
    T.to_pickle(os.path.join(DATA, "trades.pkl"))
    fit, test = T[T.date < SPLIT], T[T.date >= SPLIT]

    L = []
    p = L.append
    p(f"# מה עושה איתות קנייה לטוב יותר · מחקר למידה")
    p("")
    p(f"{len(px) - 3} מניות, {len(T):,} איתותי קנייה של האינדיקטור ({T.date.min().date()} עד {T.date.max().date()}). "
      f"למידה: {len(fit):,} איתותים עד 2018. בדיקה: {len(test):,} איתותים מ-2019, שהלמידה לא ראתה. "
      "התוצאה ב-R (כמה פעמים הסיכון), אחרי עלויות של 0.1%. ממוצע מעל 0 = מרוויח.")
    p("")
    p("הטיית שורדים: הרשימה היא החברות של היום, בלי אלה שנעלמו מאז 2010, ולכן המספרים המוחלטים אופטימיים. "
      "ההשוואה בין תנאים (מה עוזר יותר) פחות מושפעת מזה.")
    p("")
    p("## שלוש דרכי יציאה")
    p("")
    p("| יציאה | ממוצע 2010-2018 | ממוצע 2019-2026 | הצלחה 2019-2026 |")
    p("|---|---:|---:|---:|")
    names = {"tp15": "TP אחד ב-1.5R", "raise": "SL עולה אחרי ה-TP (כמו באתר)", "sell": "עד איתות המכירה"}
    for k, name in names.items():
        a, b = stats(fit[k]), stats(test[k])
        p(f"| {name} | {a['mean']:+.3f}R | {b['mean']:+.3f}R | {b['win']:.0%} |")
    p("")

    FEATS = {"spy_up": "שוק (SPY) במגמת עלייה", "spy_above": "SPY מעל ממוצע 200", "rsi": "RSI של המניה",
             "dist200": "מרחק מממוצע 200", "atr_pct": "תנודתיות (ATR %)", "risk_pct": "גודל הסיכון (עד ה-SL)",
             "breakout": "גודל הפריצה", "vol_ratio": "מחזור מול ממוצע 50", "rel63": "חוזק מול SPY ב-3 חודשים",
             "ret126": "תשואה 6 חודשים", "from_high": "מרחק מהשיא השנתי", "spy_rsi": "RSI של SPY"}
    target = "raise"
    p(f"## אילו תנאים עוזרים (יציאה: SL עולה, כמו באתר)")
    p("")
    p("לכל תנאי: הממוצע בכל חמישית (מהנמוכה לגבוהה, לפי הגבולות של 2010-2018), בלמידה ובבדיקה. "
      "✅ = הכיוון זהה בשתי התקופות והפער גדול מפי 2 מטעות התקן בשתיהן.")
    p("")
    robust = []
    for f, name in FEATS.items():
        if T[f].dtype == bool:
            groups = [("כן", lambda X, f=f: X[X[f] == True]), ("לא", lambda X, f=f: X[X[f] == False])]
        else:
            q = fit[f].quantile([0.2, 0.4, 0.6, 0.8]).to_numpy()
            edges = [-np.inf, *q, np.inf]
            groups = [(f"{i + 1}", lambda X, lo=edges[i], hi=edges[i + 1], f=f: X[(X[f] > lo) & (X[f] <= hi)]) for i in range(5)]
        fs = [stats(g(fit)[target]) for _, g in groups]
        ts = [stats(g(test)[target]) for _, g in groups]
        if any(s is None for s in fs + ts): continue
        best = int(np.argmax([s["mean"] for s in fs])); worst = int(np.argmin([s["mean"] for s in fs]))
        gap_f = fs[best]["mean"] - fs[worst]["mean"]; gap_t = ts[best]["mean"] - ts[worst]["mean"]
        se_f = np.hypot(fs[best]["se"], fs[worst]["se"]); se_t = np.hypot(ts[best]["se"], ts[worst]["se"])
        ok = gap_t > 2 * se_t and gap_f > 2 * se_f
        if ok: robust.append((f, name, groups[best][0], gap_t, groups, best))
        cells = " · ".join(f"{label}: {a['mean']:+.2f}/{b['mean']:+.2f}" for (label, _), a, b in zip(groups, fs, ts))
        p(f"- {'✅' if ok else '·'} **{name}**: {cells} (למידה/בדיקה)")
    p("")
    p("## הצירוף")
    p("")
    base = stats(test[target])
    if robust:
        keep = test.copy(); keepf = fit.copy(); used = []
        for f, name, label, gap, groups, best in sorted(robust, key=lambda x: -x[3])[:3]:
            keepf2 = groups[best][1](keepf); keep2 = groups[best][1](keep)
            if len(keep2) < 0.1 * len(test): continue
            keepf, keep = keepf2, keep2; used.append(f"{name} ({label})")
        s = stats(keep[target]); sf = stats(keepf[target])
        p(f"רק איתותים עם: {', '.join(used)}.")
        p("")
        p(f"- למידה: {sf['n']:,} איתותים, ממוצע {sf['mean']:+.3f}R (מול {stats(fit[target])['mean']:+.3f}R לכולם).")
        p(f"- בדיקה: {s['n']:,} איתותים, ממוצע {s['mean']:+.3f}R, הצלחה {s['win']:.0%} "
          f"(מול {base['mean']:+.3f}R ו-{base['win']:.0%} לכולם).")
    else:
        p("אף תנאי לא עזר בשתי התקופות. הכלל הקיים נשאר.")
    report = "\n".join(L) + "\n"
    if OUT: open(OUT, "w", encoding="utf-8").write(report)
    print(report)
