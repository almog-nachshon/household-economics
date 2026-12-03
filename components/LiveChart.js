"use client";
import { useEffect, useRef, useState } from "react";
import { useTheme } from "@/components/Theme";
import PriceChart from "@/components/PriceChart";

// The details panel's chart: first the site's own, with the household's TradingView indicator drawn on it (/api/chart),
// and one tab away the live TradingView chart (their free Advanced Chart widget). The widget streams its own prices; it cannot load the
// private Pine indicator, so it shows the same 20/50/200 averages in the same colors and volume.
const MA = (length, color) => ({ id: "MASimple@tv-basicstudies", inputs: { length }, styles: { plot: { color } } });

function TradingViewWidget({ tvSymbol }) {
  const box = useRef(null);
  const theme = useTheme();
  useEffect(() => {
    const host = box.current;
    if (!host) return;
    host.innerHTML = '<div class="tradingview-widget-container__widget" style="height:100%;width:100%"></div>';
    const script = document.createElement("script");
    script.src = "https://s3.tradingview.com/external-embedding/embed-widget-advanced-chart.js";
    script.async = true;
    script.type = "text/javascript";
    script.innerHTML = JSON.stringify({
      symbol: tvSymbol,
      interval: "D",
      timezone: "Asia/Jerusalem",
      theme,
      style: "1",
      locale: "he_IL",
      autosize: true,
      allow_symbol_change: false,
      hide_side_toolbar: false,
      withdateranges: true,
      save_image: false,
      studies: [MA(20, "#8b5cf6"), MA(50, "#2962ff"), MA(200, "#ff6d00")],
      support_host: "https://www.tradingview.com",
    });
    host.appendChild(script);
    return () => {
      host.innerHTML = "";
    };
  }, [tvSymbol, theme]);
  return <div ref={box} className="tradingview-widget-container" style={{ height: "min(75vh, 640px)", width: "100%" }} />;
}

export default function LiveChart({ symbol, tvSymbol }) {
  const [view, setView] = useState("site");
  const tab = (key, text) => (
    <button
      type="button"
      onClick={() => setView(key)}
      aria-pressed={view === key}
      style={{
        border: 0, borderRadius: 999, padding: "6px 14px", fontWeight: 600, cursor: "pointer", font: "inherit",
        background: view === key ? "var(--accent)" : "var(--accent-soft)", color: view === key ? "#fff" : "var(--accent)",
      }}
    >
      {text}
    </button>
  );
  return (
    <div className="live-chart">
      <div style={{ display: "flex", gap: 6, marginBottom: 6 }}>
        {tab("site", "🔔 האינדיקטור שלי")}
        {tab("live", "📈 גרף חי (TradingView)")}
      </div>
      {view === "live" ? <TradingViewWidget tvSymbol={tvSymbol} /> : <PriceChart symbol={symbol} />}
    </div>
  );
}
