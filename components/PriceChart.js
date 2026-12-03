"use client";
import { useEffect, useRef, useState } from "react";
import { useTheme } from "@/components/Theme";
import { FUTURE, indicatorLayer, INK } from "@/components/indicator-layer";
import styles from "./PriceChart.module.css";

const RANGES = [["5d", "שבוע"], ["1mo", "חודש"], ["3mo", "3 חודשים"], ["1y", "שנה"], ["2y", "שנתיים"], ["5y", "5 שנים"]];
const SINCE = { "5d": "בשבוע האחרון", "1mo": "בחודש האחרון", "3mo": "ב-3 חודשים", "1y": "בשנה האחרונה", "2y": "בשנתיים", "5y": "ב-5 שנים" };
const CUR = { USD: "$", GBP: "£", EUR: "€", ILS: "₪" };
// TradingView's own up and down colors; the moving averages keep the same colors in every chart.
const UP = "#089981";
const DOWN = "#f23645";
const MA20 = "#8b5cf6";
const MA50 = "#2962ff";
const MA200 = "#ff6d00";
const ACTION = { buy: ["לקנות", INK.up, "#0b1220"], sell: ["למכור", INK.strong, "#fff"], wait: ["להמתין", "#fbbf24", "#0b1220"] };
const FLIP = { buy: "קנייה", sell: "מכירה", strongSell: "מכירה חזקה" };
const REFRESH = 5 * 60 * 1000;
const IL = { timeZone: "Asia/Jerusalem" };
const SKIN = {
  light: { bg: "#ffffff", text: "#66757d", grid: "#f0f3f4", border: "#e3ecee" },
  dark: { bg: "#1e222d", text: "#9598a1", grid: "#2a2e39", border: "#2a2e39" },
};

const NONE = [];
const DAILY = new Set(["3mo", "1y", "2y"]);
const stamp = (t, withTime) =>
  new Date(t * 1000).toLocaleString("he-IL", withTime ? { ...IL, day: "numeric", month: "numeric", hour: "2-digit", minute: "2-digit" } : { ...IL, day: "numeric", month: "numeric", year: "2-digit" });

// The price chart in the details panel, drawn with TradingView's open-source Lightweight Charts (loaded only when a
// panel opens): candles or a line, volume, the 50 and 200 day averages on the daily ranges, a crosshair, and zoom and
// pan with the wheel or a finger. Data from /api/chart, in Israel time. Over the chart, like TradingView: open, high,
// low, close and the move under the pointer, and otherwise the move over the whole range. On the daily ranges the
// household's TradingView indicator is drawn by default (components/indicator-layer.js) with its status table; the
// button swaps it for the plain 20, 50 and 200 day averages. The open range is fetched again every 5 minutes.
export default function PriceChart({ symbol }) {
  const [range, setRange] = useState("1y");
  const [kind, setKind] = useState("candles");
  const [indicator, setIndicator] = useState(true);
  const [data, setData] = useState({});
  const [hover, setHover] = useState(null);
  const box = useRef(null);
  const zoom = useRef(null); // the zoom of the chart being rebuilt with fresh data
  const theme = useTheme();
  const d = data[symbol]?.[range];
  useEffect(() => {
    const id = setInterval(() => document.visibilityState === "visible" && setData((all) => ({ ...all, [symbol]: { ...all[symbol], [range]: { ...all[symbol]?.[range], stale: true } } })), REFRESH);
    return () => clearInterval(id);
  }, [symbol, range]);
  useEffect(() => {
    if (d && !d.stale) return;
    let gone = false;
    const save = (value) => !gone && setData((previous) => ({
      ...previous, [symbol]: { ...previous[symbol], [range]: value },
    }));
    fetch(`/api/chart?symbol=${encodeURIComponent(symbol)}&range=${range}`)
      .then((r) => r.json())
      .then((fresh) => save(fresh.error && d?.candles ? { ...d, stale: false } : fresh))
      .catch(() => save(d?.candles ? { ...d, stale: false } : { error: "network" }));
    return () => {
      gone = true;
    };
  }, [symbol, range, d]);

  const bars = d?.candles ?? NONE;
  const ind = indicator ? d?.indicator : null;
  const intraday = range === "5d" || range === "1mo";

  useEffect(() => {
    if (bars.length < 2 || !box.current) return;
    let chart;
    let gone = false;
    import("lightweight-charts").then(({ createChart, CrosshairMode }) => {
      if (gone || !box.current) return;
      chart = createChart(box.current, {
        autoSize: true,
        layout: { background: { color: SKIN[theme].bg }, textColor: SKIN[theme].text, fontSize: 11, fontFamily: "Inter, system-ui, sans-serif" },
        grid: { vertLines: { color: SKIN[theme].grid }, horzLines: { color: SKIN[theme].grid } },
        crosshair: { mode: CrosshairMode.Normal },
        rightPriceScale: { borderColor: SKIN[theme].border, scaleMargins: { top: 0.06, bottom: 0.22 } },
        timeScale: {
          borderColor: SKIN[theme].border,
          timeVisible: intraday,
          secondsVisible: false,
          tickMarkFormatter: (t, type) => new Date(t * 1000).toLocaleString("he-IL", type >= 3 ? { ...IL, hour: "2-digit", minute: "2-digit" } : type === 0 ? { ...IL, year: "numeric" } : type === 1 ? { ...IL, month: "short" } : { ...IL, day: "numeric", month: "numeric" }),
        },
        localization: { locale: "en-US", timeFormatter: (t) => stamp(t, intraday) },
      });
      const main = kind === "candles"
        ? chart.addCandlestickSeries({ upColor: UP, downColor: DOWN, wickUpColor: UP, wickDownColor: DOWN, borderVisible: false })
        : chart.addLineSeries({ color: bars[bars.length - 1].close >= (d.prev ?? bars[0].open) ? UP : DOWN, lineWidth: 2 });
      main.setData(kind === "candles" ? bars : bars.map((b) => ({ time: b.time, value: b.close })));
      if (ind) {
        main.attachPrimitive(indicatorLayer(bars, ind));
        chart.addLineSeries({ color: INK.trend, lineWidth: 2, priceLineVisible: false, crosshairMarkerVisible: false })
          .setData(bars.map((b, i) => ({ time: b.time, value: ind.trend[i] })));
      }
      const vol = chart.addHistogramSeries({ priceFormat: { type: "volume" }, priceScaleId: "vol", lastValueVisible: false, priceLineVisible: false });
      chart.priceScale("vol").applyOptions({ scaleMargins: { top: 0.84, bottom: 0 } });
      vol.setData(bars.map((b) => b.volume == null ? { time: b.time } : { time: b.time, value: b.volume, color: b.close >= b.open ? `${UP}55` : `${DOWN}55` }));
      for (const [line, color] of ind ? [] : [[d.ma20, MA20], [d.ma50, MA50], [d.ma200, MA200]]) {
        if (line?.length) chart.addLineSeries({ color, lineWidth: 1, lastValueVisible: false, priceLineVisible: false, crosshairMarkerVisible: false }).setData(line);
      }
      const key = `${symbol}:${range}`;
      if (zoom.current?.key === key) chart.timeScale().setVisibleLogicalRange(zoom.current.range);
      else chart.timeScale().setVisibleLogicalRange({ from: -0.5, to: bars.length - 0.5 + (ind ? FUTURE : 1) });
      chart.timeScale().subscribeVisibleLogicalRangeChange((r) => { if (r) zoom.current = { key, range: r }; });
      chart.subscribeCrosshairMove((p) => {
        const b = p.time ? bars.find((x) => x.time === p.time) : null;
        setHover(b ?? null);
      });
    });
    return () => {
      gone = true;
      if (chart) chart.remove();
      setHover(null);
    };
  }, [bars, kind, intraday, theme, ind]);

  const tabs = (
    <div className="pc-bar">
      <div className="pc-tabs" role="tablist">
        {RANGES.map(([k, label]) => (
          <button key={k} type="button" role="tab" aria-selected={range === k} className={range === k ? "on" : ""} onClick={() => setRange(k)}>
            {label}
          </button>
        ))}
      </div>
      <div className="pc-tabs">
        <button type="button" className={kind === "candles" ? "on" : ""} onClick={() => setKind("candles")}>נרות</button>
        <button type="button" className={kind === "line" ? "on" : ""} onClick={() => setKind("line")}>קו</button>
        <button type="button" className={indicator ? "on" : ""} aria-pressed={indicator} onClick={() => setIndicator(!indicator)}>האינדיקטור</button>
      </div>
    </div>
  );
  if (!d) return <div className="pc">{tabs}<div className="pc-empty">טוען גרף…</div></div>;
  if (d.error || bars.length < 2) return <div className="pc">{tabs}<div className="pc-empty">אין נתוני גרף כרגע</div></div>;

  const cur = CUR[d.currency] ?? "";
  const fmt = (c) => `${cur}${c.toLocaleString("en-US", { minimumFractionDigits: c >= 1000 ? 0 : 2, maximumFractionDigits: c >= 1000 ? 0 : 2 })}`;
  const last = bars[bars.length - 1];
  const base = d.prev ?? bars[0].open;
  const move = (r) => <span className={r >= 0 ? "pos" : "neg"}>{r >= 0 ? "▲" : "▼"} {Math.abs(r * 100).toFixed(2)}%</span>;
  return (
    <div className="pc">
      {tabs}
      {hover ? (
        <div className="pc-head pc-ohlc" dir="ltr">
          <span>O <b>{fmt(hover.open)}</b></span>
          <span>H <b>{fmt(hover.high)}</b></span>
          <span>L <b>{fmt(hover.low)}</b></span>
          <span>C <b>{fmt(hover.close)}</b></span>
          {move(hover.close / hover.open - 1)}
          <span className="label">{stamp(hover.time, intraday)}</span>
        </div>
      ) : (
        <div className="pc-head">
          <b dir="ltr">{fmt(last.close)}</b> {move(last.close / base - 1)} <span className="label">{SINCE[range]}</span>
          {!ind && d.ma50?.length > 0 && <span className="pc-ma"><i style={{ background: MA20 }} /> ממוצע 20 <i style={{ background: MA50 }} /> ממוצע 50 <i style={{ background: MA200 }} /> ממוצע 200</span>}
        </div>
      )}
      <div className="pc-chart" dir="ltr" ref={box} />
      {indicator && (d.indicator ? <Status now={d.indicator.now} fmt={fmt} /> : <p className={`label ${styles.note}`}>{DAILY.has(range) ? "אין מספיק היסטוריה לאינדיקטור (צריך 220 ימי מסחר)." : "האינדיקטור מוצג בטווחים היומיים: 3 חודשים, שנה ושנתיים."}</p>)}
    </div>
  );
}

// The indicator's status table, as on TradingView: what to do now and why, the entry, the exit line, the TP and the colors.
function Status({ now, fmt }) {
  const [text, bg, ink] = ACTION[now.action];
  const pct = (x) => `${x >= 0 ? "+" : ""}${(100 * x).toFixed(1)}%`;
  const strong = now.flip?.kind === "strongSell";
  const why = now.action === "buy" ? "פריצה טרייה מעל הקו הצהוב" : now.action === "sell" ? (strong ? "מכירה חזקה: גם מתחת לקו הצהוב" : "סגירה מתחת לשפל 20 הנרות")
    : now.plan ? "בעסקה: מחזיקים מעל קו היציאה" : now.dir === 1 ? "בעלייה, בלי איתות קנייה: מחכים לקנייה הבאה" : "בירידה: מחכים לקנייה הבאה";
  const rows = [
    ["איתות אחרון", now.flip ? <>{FLIP[now.flip.kind]} <bdi>{fmt(now.flip.price)}</bdi> · {stamp(now.flip.time, false)}</> : "—"],
    now.plan && ["רווח מאז האיתות", <bdi key="p" className={now.close >= now.plan.entry ? "pos" : "neg"}>{pct(now.close / now.plan.entry - 1)}</bdi>],
    now.dir === 1 ? ["יציאה בסגירה מתחת ל", <><bdi>{fmt(now.low)}</bdi> (<bdi>{pct(now.low / now.close - 1)}</bdi>)</>] : ["קנייה בסגירה מעל", <><bdi>{fmt(Math.max(now.high, now.trend))}</bdi> (<bdi>{pct(Math.max(now.high, now.trend) / now.close - 1)}</bdi>)</>],
    now.plan && ["יעד (TP 1.5R)", <><bdi>{fmt(now.plan.tp)}</bdi> (<bdi>{pct(now.plan.tp / now.close - 1)}</bdi>)</>],
    ["הקו הצהוב (EMA 200)", <><bdi>{fmt(now.trend)}</bdi> · המחיר {now.aboveTrend ? "מעל" : "מתחת"}</>],
  ].filter(Boolean);
  return (
    <section className={styles.status} aria-label="מצב האינדיקטור">
      <div className={styles.action} style={{ background: bg, color: ink }}>{text}</div>
      <div className={styles.why}><b>{why}</b>{now.live && now.action !== "wait" ? <span className="label"> · נר פתוח, האישור בסגירה</span> : null}</div>
      <dl className={styles.rows}>{rows.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
      <p className={`label ${styles.note}`}>
        <i style={{ background: INK.up }} /> קו יציאה בעלייה <i style={{ background: INK.down }} /> קו פריצה בירידה <i style={{ background: INK.trend }} /> ממוצע ארוך <i style={{ background: INK.green }} /> אזור רווח <i style={{ background: INK.red }} /> אזור סיכון.
        {" "}אותו כלל כמו האינדיקטור שלך ב-TradingView. בבדיקה היומית: קנייה 56% מול 54% בכל יום.
      </p>
    </section>
  );
}
