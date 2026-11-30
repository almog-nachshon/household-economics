// The whole-market list for the stock catcher: every US-listed stock from Nasdaq's public screener (NYSE, Nasdaq and
// AMEX in one call), kept when the company is worth at least MIN_CAP. Liquidity is checked later on the candles. The
// sector names are in Hebrew for the page and Telegram. On failure the catcher scans its themes only.
const URL = "https://api.nasdaq.com/api/screener/stocks?tableonly=true&download=true";
export const MIN_CAP = 2e9;

const SECTORS = {
  Technology: "טכנולוגיה", "Health Care": "בריאות", Finance: "פיננסים", "Consumer Discretionary": "צריכה",
  Industrials: "תעשייה", Energy: "אנרגיה", Utilities: "תשתיות", "Real Estate": "נדל״ן", "Basic Materials": "חומרי גלם",
  "Consumer Staples": "מוצרי יסוד", Telecommunications: "תקשורת", Miscellaneous: "שונות",
};
const num = (x) => Number(String(x ?? "").replace(/[$,]/g, "")) || 0;
const cleanName = (s) => String(s ?? "").replace(/\s+(Common Stock|Class [A-C] (Common|Ordinary) (Stock|Shares)|Ordinary Shares|American Depositary Shares|Common Shares|Depositary Shares).*$/i, "").trim();

export async function marketUniverse(minCap = MIN_CAP) {
  const res = await fetch(URL, { headers: { "User-Agent": "Mozilla/5.0", Accept: "application/json" }, signal: AbortSignal.timeout(30000), cache: "no-store" });
  if (!res.ok) throw new Error(`Nasdaq list HTTP ${res.status}`);
  const rows = (await res.json()).data?.rows ?? [];
  if (rows.length < 1000) throw new Error(`Nasdaq list has only ${rows.length} rows`);
  return new Map(rows
    .filter((r) => num(r.marketCap) >= minCap && /^[A-Z]{1,5}$/.test(r.symbol ?? ""))
    .map((r) => [r.symbol, { name: cleanName(r.name) || r.symbol, sector: SECTORS[r.sector] ?? "" }]));
}
