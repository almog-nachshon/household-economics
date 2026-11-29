# Downloads public daily prices for the indicator test. Usage: python fetch.py <data dir>
# Pool: every candidate on the site (lib/investment-candidates.mjs) plus large liquid US stocks and funds, so a rule
# is judged on many kinds of charts, not only on the user's themes. Prices only, no account data.
import json, os, pickle, re, subprocess, sys
from concurrent.futures import ThreadPoolExecutor
import pandas as pd

OUT = sys.argv[1]
os.makedirs(OUT, exist_ok=True)
ROOT = os.path.join(os.path.dirname(__file__), "..", "..")
src = open(os.path.join(ROOT, "lib", "investment-candidates.mjs"), encoding="utf-8").read()
site = sorted({s for s in re.findall(r'\["([A-Z0-9.=^-]+)", "', src) if "=" not in s})
BROAD = ("SPY QQQ IWM DIA VTI EFA EEM XLK XLF XLE XLV XLI XLY XLP XLU XLB GLD SLV TLT "
         "AAPL MSFT AMZN META GOOGL NVDA AVGO TSLA BRK-B JPM V MA UNH XOM CVX LLY JNJ PG HD COST "
         "WMT KO PEP MRK ABBV ORCL CRM ADBE NFLX INTC QCOM TXN AMAT LRCX KLAC CAT DE BA GE HON UPS "
         "NKE SBUX MCD DIS T VZ PFE BMY GS MS BAC C WFC AXP BLK SCHW").split()
SYMS = sorted(set(site) | set(BROAD))

def curl(u):
    return subprocess.run(["curl", "-s", "-m", "40", "-A", "Mozilla/5.0", u], capture_output=True, text=True).stdout

def get(s):
    u = f"https://query1.finance.yahoo.com/v8/finance/chart/{s}?period1=1262304000&period2=1798761600&interval=1d"
    try:
        r = json.loads(curl(u))["chart"]["result"][0]
        q = r["indicators"]["quote"][0]
        d = pd.DataFrame({"o": q["open"], "h": q["high"], "l": q["low"], "c": q["close"], "v": q["volume"]},
                         index=pd.to_datetime(r["timestamp"], unit="s").normalize())
        d = d.dropna(subset=["o", "h", "l", "c"])
        d = d[(d.c > 0) & (d.o > 0) & (d.h >= d.l)]
        return s, d[~d.index.duplicated(keep="last")]
    except Exception:
        return s, None

with ThreadPoolExecutor(8) as ex:
    px = {s: d for s, d in ex.map(get, SYMS) if d is not None and len(d) > 400}
pickle.dump({"px": px, "site": site}, open(os.path.join(OUT, "prices.pkl"), "wb"))
print("symbols", len(px), "of", len(SYMS), "site", len([s for s in site if s in px]),
      "from", min(d.index[0] for d in px.values()).date(), "to", max(d.index[-1] for d in px.values()).date())
