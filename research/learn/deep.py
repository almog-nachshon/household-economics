# The always-on learning loop on the user's PC (the user's request of 2026-12-06: run all the time in the background,
# on older and older data, with all the PC's resources, and stop while they play).
# Usage: python deep.py <data dir>      (pythonw from the Windows task "Household Economics Deep Learning")
# - Lowest CPU priority (idle class, inherited by the worker processes), so anything the user runs comes first.
# - Pause: a file named "pause" in the data dir. The loop waits between steps while it is there.
# - Each round: the price history from 2000 (the user's choice), half the cores (fetch_universe.py full, refreshed once a day), then the indicator's
#   BUYs by decade from the newest back to the oldest, then variants of the rule (Donchian length, first TP, EMA) on
#   every decade. A finding that is real holds in every decade, not only in the one it was found in.
# - Results go to <data>/deep/ (summary.md, results.json), outside the repo. Indicator changes from them go through
#   review in Claude Code and the user's approval, never automatically.
import ctypes, json, os, pickle, subprocess, sys, time, traceback
if sys.stdout: sys.stdout.reconfigure(encoding="utf-8")
from multiprocessing import Pool
import numpy as np
import pandas as pd

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import learn  # noqa: E402

DATA = sys.argv[1] if len(sys.argv) > 1 else os.path.join(os.environ["LOCALAPPDATA"], "Household Economics", "learn")
OUT = os.path.join(DATA, "deep")
PAUSE = os.path.join(DATA, "pause")
DECADES = [2020, 2010, 2000]  # from 2000 only, the user's choice of 2026-12-06: older markets were different
SINCE = pd.Timestamp("1999-01-01")  # a year before 2000 for the EMA 200 and the 52-week high
WORKERS = max(2, (os.cpu_count() or 4) // 2)  # half the cores, so the PC stays responsive (the user's request)
VARIANTS = [{"n": n, "tp": tp, "ema": e} for n in (20, 10, 30, 55) for tp in (1.5, 1.0, 2.0, 3.0) for e in (200, 100, 150)]
EXITS = ("tp15", "raise", "sell")

def log(msg):
    line = f"{time.strftime('%Y-%m-%d %H:%M:%S')} {msg}"
    if sys.stdout: print(line, flush=True)
    with open(os.path.join(OUT, "deep.log"), "a", encoding="utf-8") as f:
        f.write(line + "\n")

def lowest_priority():
    if os.name == "nt":
        IDLE = 0x40
        ctypes.windll.kernel32.SetPriorityClass(ctypes.windll.kernel32.GetCurrentProcess(), IDLE)
    else:
        os.nice(19)

def wait_if_paused():
    said = False
    while os.path.exists(PAUSE):
        if not said:
            log("paused (the pause file is there)")
            said = True
        time.sleep(30)
    if said:
        log("resumed")

def load(state):
    fetched = state.get("fetched", 0)
    if time.time() - fetched > 86400:
        log("fetching the full history of the market")
        subprocess.run([sys.executable, os.path.join(HERE, "fetch_universe.py"), DATA, "full"], check=False,
                       creationflags=0x40 if os.name == "nt" else 0)
        state["fetched"] = time.time()
    universe = json.load(open(os.path.join(DATA, "universe.json")))
    px = {}
    folder = os.path.join(DATA, "px_full")
    for f in os.listdir(folder):
        d = pickle.load(open(os.path.join(folder, f), "rb"))
        d = d[d.index >= SINCE]
        if len(d) >= 300:
            px[f[:-4]] = d
    return universe, px

def trades(px, universe, params):
    market = learn.market_frame(px["^GSPC"])  # the index, back to the 1920s (SPY starts in 1993); "SPY" in the report
    jobs = [(s, d, universe.get(s, {}).get("sector", "")) for s, d in px.items() if s not in ("SPY", "QQQ", "IWM", "^GSPC")]
    with Pool(WORKERS, initializer=learn.init, initargs=(market, params)) as pool:
        rows = [t for part in pool.imap_unordered(learn.trades_of, jobs, chunksize=8) for t in part]
    return pd.DataFrame(rows)

def mean(x):
    x = x.dropna()
    return None if len(x) < 30 else {"n": int(len(x)), "mean": float(x.mean()), "se": float(x.std() / np.sqrt(len(x))),
                                     "win": float((x > 0).mean())}

def by_decade(T):
    out = {}
    for d in DECADES:
        X = T[(T.date.dt.year >= d) & (T.date.dt.year < d + 10)]
        if len(X) < 30:
            continue
        weak = (X.rel63 <= -0.046) | (X.atr_pct <= 0.016)
        out[str(d)] = {
            "n": int(len(X)), "stocks": int(X.sym.nunique()),
            **{k: mean(X[k]) for k in EXITS},
            "strong": mean(X[~weak]["raise"]), "weak": mean(X[weak]["raise"]),
            "rsi70": mean(X[X.rsi >= 70]["raise"]), "rsi_under70": mean(X[X.rsi < 70]["raise"]),
            "spy_up": mean(X[X.spy_up]["raise"]), "spy_down": mean(X[~X.spy_up]["raise"]),
        }
    return out

def fmt(s):
    return "-" if not s else f"{s['mean']:+.2f}R"

def report(results):
    L = ["# הלמידה ברקע · עשור אחרי עשור", "",
         f"עודכן {time.strftime('%Y-%m-%d %H:%M')}. כל איתותי הקנייה של האינדיקטור בכל ההיסטוריה שיש ל-Yahoo, "
         "התוצאה ב-R אחרי עלויות. ממצא אמיתי מחזיק בכל עשור. הטיית שורדים גדלה ככל שהולכים אחורה "
         "(רק חברות שקיימות היום), ולכן להשוות בין תנאים ולא להסתמך על המספר המוחלט.", ""]
    base = results.get("variants", {}).get("n20-tp1.5-ema200")
    if base:
        L += ["## הכלל של היום (20, TP ב-1.5R, EMA 200) לפי עשור", "",
              "| עשור | איתותים | מניות | TP אחד | SL עולה | עד המכירה | ✓ חזקה | ⚠ חלשה | RSI 70+ | RSI מתחת | SPY עולה | SPY יורד |",
              "|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|"]
        for d, r in base.items():
            L.append(f"| {d}s | {r['n']:,} | {r['stocks']:,} | {fmt(r['tp15'])} | {fmt(r['raise'])} | {fmt(r['sell'])} | "
                     f"{fmt(r['strong'])} | {fmt(r['weak'])} | {fmt(r['rsi70'])} | {fmt(r['rsi_under70'])} | "
                     f"{fmt(r['spy_up'])} | {fmt(r['spy_down'])} |")
        L.append("")
    rows = []
    for key, dec in results.get("variants", {}).items():
        vals = [dec[d]["raise"]["mean"] for d in dec if dec[d].get("raise")]
        if len(vals) >= 3:
            rows.append((min(vals), key, dec))
    if rows:
        L += ["## גרסאות של הכלל (יציאה: SL עולה), מהיציבה ביותר", "",
              "הסדר לפי העשור הכי גרוע של כל גרסה: גרסה טובה היא טובה גם בעשור הכי קשה שלה.", "",
              "| גרסה | העשור הכי גרוע | " + " | ".join(f"{d}s" for d in DECADES) + " |",
              "|---|---:|" + "---:|" * len(DECADES)]
        for worst, key, dec in sorted(rows, reverse=True):
            cells = " | ".join(fmt(dec.get(str(d), {}).get("raise")) for d in DECADES)
            mark = " ←היום" if key == "n20-tp1.5-ema200" else ""
            L.append(f"| {key}{mark} | {worst:+.2f}R | {cells} |")
        L.append("")
    open(os.path.join(OUT, "summary.md"), "w", encoding="utf-8").write("\n".join(L) + "\n")

def main():
    os.makedirs(OUT, exist_ok=True)
    lowest_priority()
    state_path = os.path.join(OUT, "results.json")
    results = json.load(open(state_path, encoding="utf-8")) if os.path.exists(state_path) else {}
    results.setdefault("variants", {})
    log(f"start, {WORKERS} of {os.cpu_count()} cores, idle priority, from 2000")
    while True:
        try:
            wait_if_paused()
            universe, px = load(results)
            span = min(d.index[0] for d in px.values()).year
            log(f"{len(px)} symbols, history from {span}")
            for v in VARIANTS:
                wait_if_paused()
                key = f"n{v['n']}-tp{v['tp']}-ema{v['ema']}"
                t0 = time.time()
                T = trades(px, universe, v)
                results["variants"][key] = by_decade(T)
                results["round"] = time.strftime("%Y-%m-%d %H:%M")
                json.dump(results, open(state_path, "w", encoding="utf-8"), ensure_ascii=False, indent=1)
                report(results)
                log(f"{key}: {len(T):,} BUYs in {time.time() - t0:.0f}s")
                time.sleep(60)  # a breather between variants
            log("round done, the next one with tomorrow's prices")
            while time.time() - results["fetched"] < 86400:
                wait_if_paused()
                time.sleep(600)
        except Exception:
            log("error: " + traceback.format_exc().replace("\n", " | "))
            time.sleep(600)

if __name__ == "__main__":
    main()
