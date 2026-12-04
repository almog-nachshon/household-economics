"use client";

import { useEffect, useState } from "react";
import styles from "./IntradayResearch.module.css";

const shown = (n, digits = 2) => Number.isFinite(n) ? n.toLocaleString("en-US", { maximumFractionDigits: digits }) : "—";
const percentage = (n) => Number.isFinite(n) ? `${n > 0 ? "+" : ""}${shown(n)}%` : "—";
const when = (t) => t ? new Intl.DateTimeFormat("he-IL", {
  timeZone: "Asia/Jerusalem", dateStyle: "short", timeStyle: "short",
}).format(new Date(t)) : "—";
const phase = { pre: "טרום מסחר", regular: "מסחר רגיל", post: "מסחר מאוחר" };

export default function IntradayResearch() {
  const [data, setData] = useState(null);
  const [selected, setSelected] = useState("");
  const [error, setError] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      try {
        const query = selected ? `?run=${encodeURIComponent(selected)}` : "";
        const response = await fetch(`/api/intraday-research${query}`, { signal: controller.signal });
        if (!response.ok) throw new Error("Update unavailable");
        const result = await response.json();
        if (!controller.signal.aborted) { setData(result); setError(false); }
      } catch {
        if (!controller.signal.aborted) setError(true);
      }
    }
    load();
    const timer = selected ? null : setInterval(load, 60_000);
    return () => { controller.abort(); if (timer) clearInterval(timer); };
  }, [selected]);
  const report = data?.report;
  return <section className="card" id="intraday-research" aria-labelledby="intraday-research-title">
    <h2 id="intraday-research-title">מעקב מחקר כל 10 דקות</h2>
    <div className={styles.actions}>
      <a href="/api/intraday-research?download=baseline">הורדת מחקר היסוד מ־4 בדצמבר 2026</a>
      {report && <a href={`/api/intraday-research?download=snapshot&run=${encodeURIComponent(report.id)}`}>הורדת העדכון המוצג</a>}
      {!!data?.history.length && <label>עדכון <select value={selected} onChange={(event) => setSelected(event.target.value)}>
        <option value="">האחרון</option>
        {data.history.map((id) => <option key={id} value={id}>{when(id)}</option>)}
      </select></label>}
    </div>
    {error && <p role="status">טעינת העדכון נכשלה. זמן התצפית של העדכון הקודם מופיע למטה.</p>}
    {!report && !error && <p className="label">{data ? "העדכון הראשון יופיע בחלון המסחר." : "טוען עדכון…"}</p>}
    {report && <>
      <p className="label">עודכן <bdi>{when(report.asOf)}</bdi> שעון ישראל · {phase[report.phase]} בניו יורק · {report.quoted} מתוך {report.rows.length} ניירות עם מחיר מהספק</p>
      <div className={styles.scroll}>
        <table>
          <thead><tr><th scope="col">נייר</th><th scope="col">מחיר וסשן</th><th scope="col">שינוי מסגירה</th><th scope="col">SMA50</th><th scope="col">SMA200</th><th scope="col">RSI14</th><th scope="col">סגירה לחישוב</th></tr></thead>
          <tbody>{report.rows.map((r) => <tr key={r.symbol}>
            <th scope="row"><bdi>{r.symbol}</bdi>{r.held && " · מוחזק"}</th>
            <td>{r.quote ? <><bdi>{shown(r.quote.price, 3)} {r.quote.currency}</bdi><small>{phase[r.quote.phase]} · <bdi>{when(r.quote.at)}</bdi></small>
              {Number.isFinite(r.quote.afterHoursChange) && <small>מאז הנעילה <bdi>{percentage(r.quote.afterHoursChange)}</bdi></small>}</> : "מחיר חסר"}</td>
            <td><bdi>{percentage(r.change)}</bdi></td>
            <td><bdi>{shown(r.daily?.sma50)}</bdi></td><td><bdi>{shown(r.daily?.sma200)}</bdi></td><td><bdi>{shown(r.daily?.rsi, 1)}</bdi></td>
            <td><bdi>{r.daily?.at ?? "—"}</bdi></td>
          </tr>)}</tbody>
        </table>
      </div>
      <p className="label">לכל נייר מוצגים זמן המחיר בפועל ותאריך הסגירה שממנה חושבו המדדים. מחירי המקור עשויים להתפרסם באיחור.</p>
      {report.rows.map((r) => <details className={styles.detail} key={r.symbol}>
        <summary><bdi>{r.symbol}</bdi>{r.held && " · מוחזק"}{r.news.length > 0 && ` · ${r.news.length} כותרות`}</summary>
        {r.synthesis && <p><b>מסקנה מוצלבת</b> · <bdi>{when(r.synthesis.reviewedAt)}</bdi> · {r.synthesis.summary}</p>}
        {r.research && <p>מחקר יסוד · <bdi>{when(r.research.asOf)}</bdi> · {r.research.summary}</p>}
        {r.fundamentals?.period && <p>רבעון <bdi>{r.fundamentals.period}</bdi> · הכנסות <bdi>{shown(r.fundamentals.revenue)} USD</bdi> · שינוי שנתי <bdi>{percentage(r.fundamentals.revenueGrowth)}</bdi> · רווח למניה <bdi>{shown(r.fundamentals.eps)}</bdi> · תזרים חופשי <bdi>{shown(r.fundamentals.freeCashFlow)} USD</bdi></p>}
        {r.valuation?.url && <p>מכפיל חזוי <bdi>{shown(r.valuation.forwardPE)}</bdi> · שווי פעילות למכירות <bdi>{shown(r.valuation.evSales)}</bdi> · <a href={r.valuation.url} target="_blank" rel="noreferrer">Stock Analysis</a> · <bdi>{when(r.valuation.checkedAt)}</bdi></p>}
        {r.news.length > 0 && <ul>{r.news.map((n) => <li key={n.url}><a href={n.url} target="_blank" rel="noreferrer"><bdi>{n.title}</bdi></a> · <bdi>{n.publisher} · {when(n.at)}</bdi></li>)}</ul>}
        <p className="label">{r.errors.includes("news") ? "מקור הכותרות לא זמין בהרצה זו" : "כותרות נבדקו"} · <bdi>{when(r.newsCheckedAt)}</bdi></p>
        <a href={r.source} target="_blank" rel="noreferrer">מחיר ודוחות ב־Yahoo Finance</a>
      </details>)}
    </>}
  </section>;
}
