# Daily prices of the whole US market the stock catcher scans (Nasdaq's screener, market cap >= $2B, the same list as
# lib/catcher-universe.js) plus SPY/QQQ and the site's candidates, 2010 to today, for the learning study (learn.py).
# Usage: python fetch_universe.py <data dir>. Each symbol is cached as its own file, so a rerun only fetches what is
# missing or older than a day. Public prices only, no account data.
# Note: today's list has survivorship bias (companies that died or shrank since 2010 are missing); learn.py reports it.
import json, os, pickle, re, subprocess, sys, time
from concurrent.futures import ThreadPoolExecutor
import pandas as pd

OUT = sys.argv[1]
FULL = len(sys.argv) > 2 and sys.argv[2] == "full"  # the whole history Yahoo has (deep.py), not only from 2010
CACHE = os.path.join(OUT, "px_full" if FULL else "px")
os.makedirs(CACHE, exist_ok=True)
ROOT = os.path.join(os.path.dirname(__file__), "..", "..")

def curl(u):
    return subprocess.run(["curl", "-s", "-m", "40", "-A", "Mozilla/5.0", u], capture_output=True, text=True).stdout

num = lambda s: float(re.sub(r"[^0-9.]", "", s or "") or 0)
rows = json.loads(curl("https://api.nasdaq.com/api/screener/stocks?tableonly=true&download=true"))["data"]["rows"]
universe = {r["symbol"]: {"sector": r.get("sector") or "", "industry": r.get("industry") or ""}
            for r in rows if num(r.get("marketCap")) >= 2e9 and re.fullmatch(r"[A-Z]{1,5}", r.get("symbol") or "")}
src = open(os.path.join(ROOT, "lib", "investment-candidates.mjs"), encoding="utf-8").read()
for s in re.findall(r'\["([A-Z0-9.^-]+)", "', src):
    universe.setdefault(s, {"sector": "", "industry": ""})
for s in ["SPY", "QQQ", "IWM"] + (["^GSPC"] if FULL else []):  # the S&P 500 index: the market before SPY (1993)
    universe.setdefault(s, {"sector": "index", "industry": ""})

def get(s):
    path = os.path.join(CACHE, f"{s}.pkl")
    if os.path.exists(path) and time.time() - os.path.getmtime(path) < 86400:
        return s, True
    u = f"https://query1.finance.yahoo.com/v8/finance/chart/{s.replace('.', '-').replace('^', '%5E')}?period1={0 if FULL else 1262304000}&period2=1830297600&interval=1d"
    for attempt in range(3):
        try:
            r = json.loads(curl(u))["chart"]["result"][0]
            q = r["indicators"]["quote"][0]
            d = pd.DataFrame({"o": q["open"], "h": q["high"], "l": q["low"], "c": q["close"], "v": q["volume"]},
                             index=pd.to_datetime(r["timestamp"], unit="s").normalize())
            d = d.dropna(subset=["o", "h", "l", "c"])
            d = d[(d.c > 0) & (d.o > 0) & (d.h >= d.l)]
            d = d[~d.index.duplicated(keep="last")]
            pickle.dump(d, open(path, "wb"))
            return s, True
        except Exception:
            time.sleep(2 + attempt * 3)
    return s, False

with ThreadPoolExecutor(8) as ex:
    done = list(ex.map(get, sorted(universe)))
ok = [s for s, good in done if good]
json.dump(universe, open(os.path.join(OUT, "universe.json"), "w"))
print("universe", len(universe), "fetched", len(ok), "failed", len(done) - len(ok))
