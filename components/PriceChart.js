"use client";
import { useEffect, useRef, useState } from "react";
import { useTheme } from "@/components/Theme";
import styles from "./PriceChart.module.css";

const RANGES = [["5d", "שבוע"], ["1mo", "חודש"], ["3mo", "3 חודשים"], ["1y", "שנה"], ["5y", "5 שנים"]];
const SINCE = { "5d": "בשבוע האחרון", "1mo": "בחודש האחרון", "3mo": "ב-3 חודשים", "1y": "בשנה האחרונה", "5y": "ב-5 שנים" };
const CUR = { USD: "$", GBP: "£", EUR: "€", ILS: "₪" };
// TradingView's own up and down colors; the moving averages keep the same colors in every chart.
const UP = "#089981";
const DOWN = "#f23645";
const MA20 = "#8b5cf6";
const MA50 = "#2962ff";
const MA200 = "#ff6d00";
const SIGNALS = {
  long: { text: "LONG", label: "קנייה למעקב", color: UP, position: "belowBar", shape: "arrowUp" },
  exit: { text: "EXIT", label: "יציאה לפי הכללים", color: "#c88721", position: "aboveBar", shape: "circle" },
  short: { text: "SHORT", label: "שורט למעקב", color: DOWN, position: "aboveBar", shape: "arrowDown" },
};
const RULES = {
  breakout: "סגירה מעל שיא 20 הסשנים הקודמים, במגמת עלייה ובמחזור מוגבר",
  breakdown: "סגירה מתחת לשפל 20 הסשנים הקודמים, במגמת ירידה ובמחזור מוגבר",
  trailing: "סגירה מתחת לרמת היציאה הנגררת",
  average: "סגירה מתחת לממוצע 50 יום",
  failedBreakout: "סגירה מתחת לרמת הפריצה המקורית",
};
const IL = { timeZone: "Asia/Jerusalem" };
const SKIN = {
  light: { bg: "#ffffff", text: "#66757d", grid: "#f0f3f4", border: "#e3ecee" },
  dark: { bg: "#1e222d", text: "#9598a1", grid: "#2a2e39", border: "#2a2e39" },
};

const stamp = (t, withTime) =>
  new Date(t * 1000).toLocaleString("he-IL", withTime ? { ...IL, day: "numeric", month: "numeric", hour: "2-digit", minute: "2-digit" } : { ...IL, day: "numeric", month: "numeric", year: "2-digit" });

// The price chart in the details panel, drawn with TradingView's open-source Lightweight Charts (loaded only when a
// panel opens): candles or a line, volume, the 50 and 200 day averages on the daily ranges, a crosshair, and zoom and
// pan with the wheel or a finger. Data from /api/chart, in Israel time. Over the chart, like TradingView: open, high,
// low, close and the move under the pointer, and otherwise the move over the whole range.
export default function PriceChart({ symbol }) {
  const [range, setRange] = useState("3mo");
  const [kind, setKind] = useState("candles");
  const [showSignals, setShowSignals] = useState(true);
  const [data, setData] = useState({});
  const [hover, setHover] = useState(null);
  const box = useRef(null);
  const theme = useTheme();
  const d = data[symbol]?.[range];
  useEffect(() => {
    if (d) return;
    let gone = false;
    const save = (value) => !gone && setData((previous) => ({
      ...previous, [symbol]: { ...previous[symbol], [range]: value },
    }));
    fetch(`/api/chart?symbol=${encodeURIComponent(symbol)}&range=${range}`)
      .then((r) => r.json())
      .then(save)
      .catch(() => save({ error: "network" }));
    return () => {
      gone = true;
    };
  }, [symbol, range, d]);

  const bars = d?.candles ?? [];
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
      if (showSignals && d.strategy?.signals.length) main.setMarkers(d.strategy.signals.map(({ time, type }) => {
        const { position, shape, color, text } = SIGNALS[type];
        return { time, position, shape, color, text };
      }));
      if (showSignals && d.strategy?.setup) {
        const { upper, lower, exitLevel, target } = d.strategy.setup;
        for (const [price, color, title] of [[upper, DOWN, "Resistance"], [lower, UP, "Support"],
          [exitLevel, SIGNALS.exit.color, "EXIT"], [target, UP, "2R"]]) {
          if (price > 0) main.createPriceLine({ price, color, lineWidth: 1, lineStyle: 2, title });
        }
      }
      const vol = chart.addHistogramSeries({ priceFormat: { type: "volume" }, priceScaleId: "vol", lastValueVisible: false, priceLineVisible: false });
      chart.priceScale("vol").applyOptions({ scaleMargins: { top: 0.84, bottom: 0 } });
      vol.setData(bars.map((b) => b.volume == null ? { time: b.time } : { time: b.time, value: b.volume, color: b.close >= b.open ? `${UP}55` : `${DOWN}55` }));
      for (const [line, color] of [[d.ma20, MA20], [d.ma50, MA50], [d.ma200, MA200]]) {
        if (line?.length) chart.addLineSeries({ color, lineWidth: 1, lastValueVisible: false, priceLineVisible: false, crosshairMarkerVisible: false }).setData(line);
      }
      chart.timeScale().fitContent();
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
  }, [bars, kind, intraday, d, theme, showSignals]);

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
        <button type="button" className={showSignals ? "on" : ""} aria-pressed={showSignals} onClick={() => setShowSignals(!showSignals)}>איתותים</button>
      </div>
    </div>
  );
  if (!d) return <div className="pc">{tabs}<div className="pc-empty">טוען גרף…</div></div>;
  if (d.error || bars.length < 2) return <div className="pc">{tabs}<div className="pc-empty">אין נתוני גרף כרגע</div></div>;

  const cur = CUR[d.currency] ?? "";
  const fmt = (c) => `${cur}${c.toLocaleString("en-US", { minimumFractionDigits: c >= 1000 ? 0 : 2, maximumFractionDigits: c >= 1000 ? 0 : 2 })}`;
  const last = bars[bars.length - 1];
  const setup = d.strategy?.setup;
  const active = hover ? d.strategy?.signals.find((signal) => signal.time === hover.time) : setup?.lastEvent;
  const measure = (value, format = fmt) => value == null ? "—" : format(value);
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
          {d.ma50?.length > 0 && <span className="pc-ma"><i style={{ background: MA20 }} /> ממוצע 20 <i style={{ background: MA50 }} /> ממוצע 50 <i style={{ background: MA200 }} /> ממוצע 200</span>}
        </div>
      )}
      <div className="pc-chart" dir="ltr" ref={box} />
      {showSignals && <section className={styles.signals} aria-label="איתותים טכניים">
        {setup ? <>
          <div className={styles.scale}>
            <strong>{setup.long ? "תבנית LONG למעקב" : setup.shortWatch ? "תבנית SHORT למעקב" : "ממתין לתבנית חדשה"}</strong>
            <span className="label">לפי סגירה ב־{stamp(setup.time, false)}</span>
            <span>מגמה יומית {setup.up ? "עולה" : setup.down ? "יורדת" : "מעורבת"}</span>
          </div>
          <div className={styles.scale}>
            <span>תמיכה <bdi>{fmt(setup.lower)}</bdi></span><span>התנגדות <bdi>{fmt(setup.upper)}</bdi></span>
            <span>ATR <bdi>{measure(setup.atr)}</bdi></span><span>RSI <bdi>{measure(setup.rsi, (n) => n.toFixed(1))}</bdi></span>
            <span>מחזור יחסי <bdi>{measure(setup.volumeRatio, (n) => `${n.toFixed(2)}×`)}</bdi></span>
          </div>
          {setup.long && <div className={styles.scale}>
            <span>מחיר האיתות <bdi>{measure(setup.entry)}</bdi></span>
            <span>פסילה בסגירה <bdi>{measure(setup.exitLevel)}</bdi></span>
            <span>יעד ייחוס 2R <bdi>{measure(setup.target)}</bdi></span>
          </div>}
          {active && <p className="label">{SIGNALS[active.type].label} · {stamp(active.time, false)} · <bdi>{fmt(active.close)}</bdi> · {RULES[active.rule]}</p>}
          <details>
            <summary>איך מחושבים האיתותים</summary>
            <p>LONG מתקבל בסגירה מעל שיא 20 הימים הקודמים, מעל ממוצעי 50 ו־200 יום בסדר עולה ובמחזור של לפחות פי 1.25 מהממוצע. SHORT למעקב מתקבל בתנאים ההפוכים.</p>
            <p>EXIT מופיע בסגירה מתחת לרמת הפריצה, לממוצע 50 או לרמה הנגררת לפי שלוש יחידות ATR. יעד 2R משקף פי שניים מהמרחק בין מחיר האיתות לרמת הפסילה בעת האיתות.</p>
          </details>
        </> : <p className="label">{d.strategy ? "נדרשים 200 נרות יומיים סגורים לחישוב האיתותים." : "איתותים יומיים זמינים בטווח 3 חודשים או שנה."}</p>}
      </section>}
    </div>
  );
}
