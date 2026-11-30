const YAHOO = "https://query1.finance.yahoo.com";
const DIRECTORY = "https://www.nasdaqtrader.com/dynamic/SymDir";
export const MARKET_SOURCES = {
  directory: "https://www.nasdaqtrader.com/Trader.aspx?id=SymbolDirDefs",
  prices: (symbol) => `https://finance.yahoo.com/quote/${encodeURIComponent(symbol)}/history/`,
  statements: (symbol) => `https://finance.yahoo.com/quote/${encodeURIComponent(symbol)}/financials/`,
};

const EXCHANGES = { A: "XASE", N: "XNYS", P: "ARCX", Z: "BATS", V: "IEXG" };
const NON_STOCK = /\b(warrants?|rights?|units?|notes?|bonds?|debentures?|preferred|preference|exchange.traded fund)\b/i;
const validDate = (value) => typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value);
const finite = Number.isFinite;
const NEW_YORK = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit" });

export class MarketDataError extends Error {
  constructor(source, status, wait = 0) {
    super(status ? `${source} HTTP ${status}` : `${source}: response unavailable`);
    this.status = status;
    this.wait = wait;
  }
}

async function download(url, source) {
  let response;
  try {
    response = await fetch(url, { headers: { "User-Agent": "Mozilla/5.0", Accept: "*/*" }, signal: AbortSignal.timeout(8000) });
  } catch {
    throw new MarketDataError(source);
  }
  if (!response.ok) {
    const retry = response.headers.get("retry-after");
    const wait = retry ? (/^\d+$/.test(retry) ? Number(retry) * 1000 : Date.parse(retry) - Date.now()) : 0;
    throw new MarketDataError(source, response.status, Number.isFinite(wait) ? Math.max(0, wait) : 0);
  }
  return response;
}

function directoryRows(input) {
  const [header, ...rows] = input.trim().split(/\r?\n/);
  const keys = header.split("|");
  if (!keys.includes("Security Name") || !keys.includes("Test Issue") || !keys.includes("ETF")
    || !rows.at(-1)?.startsWith("File Creation Time:")) throw new Error("Nasdaq Trader returned an incomplete symbol directory");
  return rows.slice(0, -1).map((line) => Object.fromEntries(line.split("|").map((value, index) => [keys[index], value.trim()])));
}

export function parseDirectories(nasdaq, other) {
  const all = [...directoryRows(nasdaq), ...directoryRows(other)];
  const listings = new Map();
  for (const row of all) {
    const name = row["Security Name"];
    const exchange = row.Symbol ? "XNAS" : EXCHANGES[row.Exchange];
    const symbol = row.Symbol ?? row["ACT Symbol"];
    if (!exchange || row["Test Issue"] !== "N" || row.ETF !== "N" || row.ETP === "Y" || !name
      || NON_STOCK.test(name.split(" - ").slice(1).join(" - ")) || !/^[A-Z][A-Z0-9]*(?:[.-][A-Z0-9]+)?$/.test(symbol)) continue;
    const id = `${exchange}:${symbol}`;
    listings.set(id, { id, symbol, name, exchange });
  }
  return [...listings.values()];
}

export async function fetchDirectory() {
  const files = await Promise.all(["nasdaqlisted", "otherlisted"].map(async (file) =>
    (await download(`${DIRECTORY}/${file}.txt`, "Nasdaq Trader")).text()));
  const listings = parseDirectories(...files);
  if (listings.length < 2000 || new Set(listings.map(({ exchange }) => exchange)).size < 3) {
    throw new Error("Nasdaq Trader universe did not pass coverage checks");
  }
  return listings;
}

export const nowMarketDate = (date = new Date()) => NEW_YORK.format(date);
export const yahooSymbol = (symbol) => symbol.replaceAll(".", "-");

export function parseChart(result, now = new Date()) {
  const { meta, indicators, timestamp } = result ?? {};
  const quote = indicators?.quote?.[0];
  if (!meta || !quote || !Array.isArray(timestamp)) return null;
  const adj = indicators.adjclose?.[0]?.adjclose;
  const today = nowMarketDate(now);
  const regular = meta.currentTradingPeriod?.regular;
  const verifiedEnd = finite(regular?.start) && finite(regular?.end) && regular.end > regular.start
    && nowMarketDate(new Date(regular.start * 1000)) === today;
  const allowToday = verifiedEnd && now.getTime() >= (regular.end + 15 * 60) * 1000;
  const bars = timestamp.flatMap((stamp, index) => {
    if (!finite(stamp) || stamp * 1000 > now.getTime()) return [];
    const t = nowMarketDate(new Date(stamp * 1000));
    const [open, high, low, close, volume] = ["open", "high", "low", "close", "volume"].map((key) => quote[key]?.[index]);
    if (t > today || (t === today && !allowToday) || ![open, high, low, close].every((x) => finite(x) && x > 0)
      || high < Math.max(open, close) || low > Math.min(open, close)) return [];
    return [{ t, open, high, low, close, volume: finite(volume) && volume >= 0 ? volume : null,
      adj: finite(adj?.[index]) && adj[index] > 0 ? adj[index] : null }];
  });
  return { bars: [...new Map(bars.map((bar) => [bar.t, bar])).values()].sort((a, b) => a.t.localeCompare(b.t)),
    type: meta.instrumentType, currency: meta.currency, symbol: meta.symbol };
}

export async function fetchMarketChart(symbol, now = new Date(), range = "1y") {
  const ticker = yahooSymbol(symbol);
  const response = await download(`${YAHOO}/v8/finance/chart/${encodeURIComponent(ticker)}?range=${range}&interval=1d`, "Yahoo prices");
  const result = parseChart((await response.json()).chart?.result?.[0], now);
  return result?.symbol?.toUpperCase() === ticker ? result : null;
}

const SERIES = {
  revenue: "quarterlyTotalRevenue", eps: "quarterlyDilutedEPS", grossProfit: "quarterlyGrossProfit",
  operatingIncome: "quarterlyOperatingIncome", netIncome: "quarterlyNetIncome", freeCashFlow: "quarterlyFreeCashFlow",
  debt: "quarterlyTotalDebt", cash: "quarterlyCashCashEquivalentsAndShortTermInvestments",
};

export function parseStatements(results, marketDate) {
  const byType = new Map((results ?? []).map((series) => [series.meta?.type?.[0], series]));
  return Object.fromEntries(Object.entries(SERIES).map(([field, type]) => {
    const points = byType.get(type)?.[type] ?? [];
    const valid = points.filter((point) => validDate(point.asOfDate) && point.asOfDate <= marketDate
      && point.periodType === "3M" && point.currencyCode === "USD" && finite(point.reportedValue?.raw));
    return [field, Object.fromEntries(valid.map((point) => [point.asOfDate, point.reportedValue.raw]))];
  }));
}

export async function fetchStatements(symbol, marketDate, now = new Date()) {
  const ticker = yahooSymbol(symbol);
  const period2 = Math.floor(now.getTime() / 1000);
  const params = new URLSearchParams({ symbol: ticker, type: Object.values(SERIES).join(","), period1: period2 - 3 * 365 * 86400, period2 });
  const response = await download(`${YAHOO}/ws/fundamentals-timeseries/v1/finance/timeseries/${encodeURIComponent(ticker)}?${params}`, "Yahoo financials");
  const { timeseries } = await response.json();
  if (!Array.isArray(timeseries?.result) || timeseries.error) throw new Error("Yahoo financials returned an invalid response");
  return parseStatements(timeseries.result.filter((series) => series.meta?.symbol?.includes(ticker)), marketDate);
}
