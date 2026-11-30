# Intraday prices for the indicator test, the same symbols as fetch.py. Usage: python fetch_intraday.py <data dir> <interval> <range>
# Yahoo keeps 1h candles for about 730 days and 15m / 5m for 60 days. Regular session only. Prices only.
import json, os, pickle, re, subprocess, sys
from concurrent.futures import ThreadPoolExecutor
import pandas as pd

OUT, INTERVAL, RANGE = sys.argv[1], sys.argv[2], sys.argv[3]
base = pickle.load(open(os.path.join(OUT, "prices.pkl"), "rb"))
SYMS = sorted(base["px"])

def curl(u):
    return subprocess.run(["curl", "-s", "-m", "60", "-A", "Mozilla/5.0", u], capture_output=True, text=True).stdout

def get(s):
    u = f"https://query1.finance.yahoo.com/v8/finance/chart/{s}?interval={INTERVAL}&range={RANGE}&includePrePost=false"
    try:
        r = json.loads(curl(u))["chart"]["result"][0]
        q = r["indicators"]["quote"][0]
        d = pd.DataFrame({"o": q["open"], "h": q["high"], "l": q["low"], "c": q["close"], "v": q["volume"]},
                         index=pd.to_datetime(r["timestamp"], unit="s"))
        d = d.dropna(subset=["o", "h", "l", "c"])
        d = d[(d.c > 0) & (d.o > 0) & (d.h >= d.l)]
        return s, d[~d.index.duplicated(keep="last")]
    except Exception:
        return s, None

with ThreadPoolExecutor(6) as ex:
    px = {s: d for s, d in ex.map(get, SYMS) if d is not None and len(d) > 400}
pickle.dump({"px": px, "site": base["site"]}, open(os.path.join(OUT, f"prices_{INTERVAL}.pkl"), "wb"))
print(INTERVAL, "symbols", len(px), "from", min(d.index[0] for d in px.values()), "to", max(d.index[-1] for d in px.values()),
      "median candles", int(pd.Series([len(d) for d in px.values()]).median()))
