// A PNG of a daily chart in the look of the TradingView indicator (research/household-signals.pine), for Telegram:
// candles, the 20-day trail (turquoise in a rise, pink in a fall) with its shading, the EMA 200 in yellow, BUY / SELL
// tags where the direction turned, and the trade plan (Entry, SL, TP1-3) of the latest BUY. Same rule as
// lib/catcher.mjs, drawn as SVG and rasterized with resvg. The tags are in Hebrew, as in the indicator (resvg lays out
// right-to-left text with direction="rtl").
import { existsSync } from "node:fs";
import { Resvg } from "@resvg/resvg-js";
import { atr, ema, TREND, WINDOW } from "./catcher.mjs";

const C = { bg: "#0b1220", grid: "#1b2436", text: "#9fb0c8", up: "#00e5ff", down: "#ff4fa3", trend: "#ffd600", green: "#00c48c", red: "#f23645", blue: "#2962ff", candleUp: "#26a69a", candleDown: "#ef5350" };
const W = 1100;
const H = 620;
const PAD = { l: 12, r: 92, t: 46, b: 28 };
const esc = (s) => String(s).replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");

// Direction, trail and flips per bar over the whole history (the indicator's state), then the last `show` bars drawn.
function series(bars) {
  const trend = ema(bars.map((b) => b.close), TREND);
  const dir = new Array(bars.length).fill(0);
  const trail = new Array(bars.length).fill(null);
  const flips = [];
  let d = 0;
  let plan = null;
  for (let i = WINDOW; i < bars.length; i++) {
    const prior = bars.slice(i - WINDOW, i);
    const hi = Math.max(...prior.map((b) => b.high));
    const lo = Math.min(...prior.map((b) => b.low));
    const was = d;
    const c = bars[i].close;
    d = c > hi ? 1 : c < lo ? -1 : d;
    dir[i] = d;
    trail[i] = d === 1 ? lo : d === -1 ? hi : null;
    if (d === 1 && was !== 1 && c > trend[i]) {
      flips.push({ i, kind: "buy", price: c });
      plan = c > lo ? { i, entry: c, stop: lo, r: c - lo } : null;
    } else if (d === -1 && was !== -1) {
      flips.push({ i, kind: c < trend[i] ? "strongSell" : "sell", price: c });
      plan = plan ? { ...plan, end: i } : null;
    }
  }
  return { trend, dir, trail, flips, plan };
}

export function chartSvg(bars, { symbol, title = "", show = 130 } = {}) {
  const s = series(bars);
  const from = Math.max(0, bars.length - show);
  const view = bars.slice(from);
  const plan = s.plan && s.plan.i >= from ? s.plan : null;
  const levels = plan ? [plan.stop, plan.entry + 3 * plan.r] : [];
  const lows = view.map((b) => b.low).concat(levels, s.trail.slice(from).filter((x) => x != null), s.trend.slice(from));
  const highs = view.map((b) => b.high).concat(levels);
  let lo = Math.min(...lows);
  let hi = Math.max(...highs);
  const span = hi - lo || 1;
  lo -= span * 0.04;
  hi += span * 0.06;
  const pw = W - PAD.l - PAD.r;
  const ph = H - PAD.t - PAD.b;
  const FUTURE = 16; // empty candles on the right, where the plan of a fresh BUY extends
  const step = pw / (view.length + FUTURE);
  const x = (i) => PAD.l + (i - from + 0.5) * step;
  const y = (p) => PAD.t + ((hi - p) / (hi - lo)) * ph;
  const f = (n) => n.toFixed(1);
  const price = (p) => (p >= 100 ? p.toFixed(2) : p >= 1 ? p.toFixed(2) : p.toFixed(4));
  const out = [];
  out.push(`<rect width="${W}" height="${H}" fill="${C.bg}"/>`);
  for (let k = 0; k <= 5; k++) {
    const p = lo + ((hi - lo) * k) / 5;
    out.push(`<line x1="${PAD.l}" x2="${W - PAD.r}" y1="${f(y(p))}" y2="${f(y(p))}" stroke="${C.grid}"/>`);
    out.push(`<text x="${W - PAD.r + 6}" y="${f(y(p) + 4)}" fill="${C.text}" font-size="12">${price(p)}</text>`);
  }
  // shading between the close and the trail, and the trail itself, broken where the direction turns
  for (let i = Math.max(from, WINDOW + 1); i < bars.length; i++) {
    if (s.trail[i] == null || s.dir[i] !== s.dir[i - 1] || s.trail[i - 1] == null) continue;
    const col = s.dir[i] === 1 ? C.up : C.down;
    out.push(`<polygon points="${f(x(i - 1))},${f(y(bars[i - 1].close))} ${f(x(i))},${f(y(bars[i].close))} ${f(x(i))},${f(y(s.trail[i]))} ${f(x(i - 1))},${f(y(s.trail[i - 1]))}" fill="${col}" fill-opacity="0.14"/>`);
    out.push(`<line x1="${f(x(i - 1))}" y1="${f(y(s.trail[i - 1]))}" x2="${f(x(i))}" y2="${f(y(s.trail[i]))}" stroke="${col}" stroke-width="2"/>`);
  }
  // the trade plan of the latest BUY in view
  if (plan) {
    const x0 = x(plan.i) - step / 2;
    const x1 = plan.end ? x(plan.end) : x(bars.length - 1 + FUTURE - 1);
    out.push(`<rect x="${f(x0)}" y="${f(y(plan.entry + 3 * plan.r))}" width="${f(x1 - x0)}" height="${f(y(plan.entry) - y(plan.entry + 3 * plan.r))}" fill="${C.green}" fill-opacity="0.13"/>`);
    out.push(`<rect x="${f(x0)}" y="${f(y(plan.entry))}" width="${f(x1 - x0)}" height="${f(y(plan.stop) - y(plan.entry))}" fill="${C.red}" fill-opacity="0.16"/>`);
    const tags = [[plan.entry + 3 * plan.r, C.up, "TP3"], [plan.entry + 2 * plan.r, C.green, "TP2"], [plan.entry + plan.r, C.green, "TP1"], [plan.entry, C.blue, "כניסה"], [plan.stop, C.red, "SL"]];
    for (const [p, col, tag] of tags) {
      out.push(`<line x1="${f(x0)}" x2="${f(x1)}" y1="${f(y(p))}" y2="${f(y(p))}" stroke="${col}" stroke-dasharray="5 4" stroke-opacity="0.9"/>`);
      out.push(`<rect x="${f(Math.min(x1, W - PAD.r) - 96)}" y="${f(y(p) - 9)}" width="92" height="18" rx="4" fill="${col}"/>`);
      out.push(`<text x="${f(Math.min(x1, W - PAD.r) - 50)}" y="${f(y(p) + 4)}" fill="#ffffff" font-size="12" font-weight="bold" text-anchor="middle" direction="rtl">${tag} ${price(p)}</text>`);
    }
  }
  // candles
  const bw = Math.max(1.5, step * 0.62);
  view.forEach((b, k) => {
    const i = from + k;
    const col = b.close >= b.open ? C.candleUp : C.candleDown;
    out.push(`<line x1="${f(x(i))}" x2="${f(x(i))}" y1="${f(y(b.high))}" y2="${f(y(b.low))}" stroke="${col}"/>`);
    const top = y(Math.max(b.open, b.close));
    out.push(`<rect x="${f(x(i) - bw / 2)}" y="${f(top)}" width="${f(bw)}" height="${f(Math.max(1, y(Math.min(b.open, b.close)) - top))}" fill="${col}"/>`);
  });
  // EMA 200
  const pts = [];
  for (let i = from; i < bars.length; i++) pts.push(`${f(x(i))},${f(y(s.trend[i]))}`);
  out.push(`<polyline points="${pts.join(" ")}" fill="none" stroke="${C.trend}" stroke-width="2"/>`);
  // BUY / SELL tags
  for (const fl of s.flips.filter((q) => q.i >= from)) {
    const buy = fl.kind === "buy";
    const col = buy ? C.up : fl.kind === "strongSell" ? "#ff1744" : C.down;
    const text = `${buy ? "▲ קנייה" : fl.kind === "strongSell" ? "▼ מכירה חזקה" : "▼ מכירה"} ${price(fl.price)}`;
    const w = 12 + text.length * 7.4;
    const yy = buy ? y(bars[fl.i].low) + 14 : y(bars[fl.i].high) - 32;
    out.push(`<rect x="${f(x(fl.i) - w / 2)}" y="${f(yy)}" width="${f(w)}" height="18" rx="4" fill="${col}"/>`);
    out.push(`<text x="${f(x(fl.i))}" y="${f(yy + 13)}" fill="${buy ? "#0b1220" : "#ffffff"}" font-size="12" font-weight="bold" text-anchor="middle" direction="rtl">${esc(text)}</text>`);
  }
  // last price and title
  const last = bars.at(-1);
  out.push(`<rect x="${W - PAD.r + 2}" y="${f(y(last.close) - 9)}" width="${PAD.r - 6}" height="18" rx="3" fill="${s.dir.at(-1) === 1 ? C.up : C.down}"/>`);
  out.push(`<text x="${W - PAD.r + 8}" y="${f(y(last.close) + 4)}" fill="#0b1220" font-size="12" font-weight="bold">${price(last.close)}</text>`);
  out.push(`<text x="${PAD.l + 4}" y="28" fill="#ffffff" font-size="20" font-weight="bold">${esc(symbol)}</text>`);
  out.push(`<text x="${PAD.l + 14 + esc(symbol).length * 13}" y="28" fill="${C.text}" font-size="15">${esc(title)}</text>`);
  const he = (d) => d.split("-").reverse().join("/");
  out.push(`<text x="${W - PAD.r - 4}" y="28" fill="${C.text}" font-size="13" text-anchor="end" direction="rtl">נרות יומיים · פריצת 20 ימים · קו צהוב = ממוצע ${TREND} · ${esc(he(last.t))}</text>`);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" font-family="DejaVu Sans, Arial, sans-serif">${out.join("")}</svg>`;
}

// resvg does not find the system fonts in the slim Linux image, so the DejaVu files (Dockerfile) are passed by path;
// elsewhere (Windows, macOS) the system fonts are used.
const FONT_FILES = ["/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf", "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf"].filter((f) => existsSync(f));

export function chartPng(bars, opts) {
  const font = FONT_FILES.length ? { loadSystemFonts: false, fontFiles: FONT_FILES, defaultFontFamily: "DejaVu Sans" } : { loadSystemFonts: true, defaultFontFamily: "DejaVu Sans" };
  return new Resvg(chartSvg(bars, opts), { fitTo: { mode: "width", value: W }, font }).render().asPng();
}

// Two years of daily candles from Yahoo including today's live candle (for a live breakout); completed bars come
// from lib/market-opportunity-data.mjs in the nightly scan.
export async function barsWithToday(symbol) {
  const res = await fetch(`https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol.replaceAll(".", "-"))}?range=2y&interval=1d`, {
    headers: { "User-Agent": "Mozilla/5.0" }, signal: AbortSignal.timeout(10000),
  });
  if (!res.ok) return null;
  const r = (await res.json()).chart?.result?.[0];
  const q = r?.indicators?.quote?.[0];
  if (!q || !r.timestamp) return null;
  const day = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" });
  return r.timestamp.map((t, i) => ({ t: day.format(new Date(t * 1000)), open: q.open[i], high: q.high[i], low: q.low[i], close: q.close[i] }))
    .filter((b) => [b.open, b.high, b.low, b.close].every((v) => Number.isFinite(v) && v > 0));
}
