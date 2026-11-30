import { db } from "@/lib/db";
import { THEMES } from "@/lib/catcher-themes.mjs";
import { telegramEnabled } from "@/lib/telegram";

export const metadata = { title: "לוכד המניות" };
export const dynamic = "force-dynamic";

// The stock catcher: what the daily scan after the US close found (lib/catcher-run.js), by the TradingView indicator's
// rule. BUY = a fresh 20-day breakout above the EMA 200, with its plan and a suggested size; near = one ATR or less
// from that breakout; SELL = a held stock that closed under its 20-day low. Rising themes first.
const n = (x, d = 2) => (x == null ? "—" : Number(x).toLocaleString("en-US", { maximumFractionDigits: d, minimumFractionDigits: d }));
const pct = (x) => (x == null ? "—" : `${x > 0 ? "+" : ""}${x.toFixed(1)}%`);
const tv = (s) => `https://www.tradingview.com/chart/?symbol=${encodeURIComponent(s)}`;
const themeName = (k) => THEMES.find((t) => t.key === k)?.name ?? "";
const parse = (row) => ({ ...row, d: JSON.parse(row.data) });

function Where({ s }) {
  return (
    <>
      {themeName(s.theme) && <span className="tag">{themeName(s.theme)}</span>}
      {s.d.held && <span className="tag tag-card">מוחזקת</span>}
      {s.d.candidate && !s.d.held && <span className="tag">מועמדת באתר</span>}
    </>
  );
}

export default async function CatcherPage() {
  const run = await db.catcherRun.findFirst({ orderBy: { at: "desc" } });
  const today = run ? (await db.catcherSignal.findMany({ where: { date: run.date } })).map(parse) : [];
  const earlier = run ? (await db.catcherSignal.findMany({ where: { kind: "buy", date: { lt: run.date } }, orderBy: { date: "desc" }, take: 30 })).map(parse) : [];
  const research = Object.fromEntries((await db.research.findMany({ select: { symbol: true, verdict: true } })).map((r) => [r.symbol, r.verdict]));
  const themes = run ? JSON.parse(run.themes) : [];
  const rank = new Map(themes.map((t, i) => [t.key, i]));
  const byTheme = (a, b) => (rank.get(a.theme) ?? 99) - (rank.get(b.theme) ?? 99);
  const buys = today.filter((s) => s.kind === "buy").sort(byTheme);
  const sells = today.filter((s) => s.kind === "sell" || s.kind === "strongSell");
  const near = today.filter((s) => s.kind === "near").sort((a, b) => a.d.distance - b.d.distance);
  const verdict = { buy: "🟢 לקנות", wait: "🟡 לחכות", sell: "🔴 למכור" };
  const watch = run ? JSON.parse(run.watch ?? "[]") : [];
  const liveDay = (await db.catcherSignal.findFirst({ where: { kind: "live" }, orderBy: { date: "desc" } }))?.date;
  const live = liveDay ? (await db.catcherSignal.findMany({ where: { kind: "live", date: liveDay }, orderBy: { createdAt: "desc" } })).map(parse) : [];
  const timeIl = (iso) => new Date(iso).toLocaleTimeString("he-IL", { timeZone: "Asia/Jerusalem", hour: "2-digit", minute: "2-digit" });

  return (
    <div style={{ display: "grid", gap: 12 }}>
      <h1>לוכד המניות</h1>
      <p className="label">
        סריקה יומית אחרי סגירת וול סטריט, לפי הכלל של האינדיקטור ב-TradingView: קנייה = סגירה מעל שיא 20 הימים מעל הקו הצהוב (EMA 200).
        זה כלי תזמון עם יתרון קטן (כ-2 נקודות מעל קנייה סתמית, בנרות יומיים), לא המלצה. לפני קנייה: לבדוק את הגרף ואת סטטוס המחקר.
        {run ? ` סריקה אחרונה: ${run.date} (${run.scanned} ניירות).` : " עוד לא הייתה סריקה."}
        {telegramEnabled() ? " התראות טלגרם: פעילות." : " התראות טלגרם: כבויות (חסר TELEGRAM_BOT_TOKEN ו-TELEGRAM_CHAT_ID)."}
      </p>

      <section className="card">
        <h2>🔴 בלייב{liveDay ? ` · ${liveDay}` : ""} ({live.length})</h2>
        {live.length ? (
          <div className="table-scroll">
            <table>
              <thead><tr><th>שעה</th><th>נייר</th><th>מחיר בפריצה</th><th>פרץ את</th><th>SL</th><th>TP1 / TP2 / TP3</th><th>כמות מוצעת</th><th>מחקר</th></tr></thead>
              <tbody>
                {live.map((s) => (
                  <tr key={s.symbol}>
                    <td>{timeIl(s.d.at)}</td>
                    <td><a href={tv(s.symbol)} target="_blank" rel="noreferrer"><b>{s.symbol}</b></a> <Where s={s} /></td>
                    <td>{n(s.d.price)}</td>
                    <td>{n(s.d.trigger)}</td>
                    <td className="neg">{n(s.d.plan?.stop)}</td>
                    <td className="pos">{n(s.d.plan?.tp1)} / {n(s.d.plan?.tp2)} / {n(s.d.plan?.tp3)}</td>
                    <td>{s.d.size?.shares ? `${s.d.size.shares} מניות ≈ $${n(s.d.size.amount, 0)}` : "—"}</td>
                    <td>{verdict[research[s.symbol]] ?? "אין מחקר"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : <p className="label">עוד לא נתפסה פריצה. במעקב בזמן המסחר: {watch.length} מניות (בדיקה כל 5 דקות, 16:30-23:00).</p>}
        <p className="label">מחיר שחצה בזמן המסחר את שיא 20 הימים מעל הקו הצהוב, כמו ה-BUY באינדיקטור על נר פתוח. הפריצה יכולה להיעלם עד הסגירה, והאישור הוא בסריקה של 23:40 (״קנייה היום״).</p>
      </section>

      <section className="card">
        <h2>▲ קנייה היום ({buys.length})</h2>
        {buys.length ? (
          <div className="table-scroll">
            <table>
              <thead><tr><th>נייר</th><th>מחיר</th><th>SL</th><th>TP1 / TP2 / TP3</th><th>סיכון</th><th>כמות מוצעת</th><th>מחקר</th></tr></thead>
              <tbody>
                {buys.map((s) => (
                  <tr key={s.symbol}>
                    <td><a href={tv(s.symbol)} target="_blank" rel="noreferrer"><b>{s.symbol}</b></a> <Where s={s} /></td>
                    <td>{n(s.d.close)}</td>
                    <td className="neg">{n(s.d.plan?.stop)}</td>
                    <td className="pos">{n(s.d.plan?.tp1)} / {n(s.d.plan?.tp2)} / {n(s.d.plan?.tp3)}</td>
                    <td>{s.d.plan ? `${s.d.plan.riskPct.toFixed(1)}%` : "—"}</td>
                    <td>{s.d.size?.shares ? `${s.d.size.shares} מניות ≈ $${n(s.d.size.amount, 0)}` : "—"}</td>
                    <td>{verdict[research[s.symbol]] ?? "אין מחקר"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : <p className="label">אין קנייה בנר האחרון.</p>}
        <p className="label">הכמות מסכנת 1% מהחשבון עד ה-SL, לא יותר מהמזומן בדולרים ולא יותר מ-20% מהחשבון במניה אחת. נכנסים רק ביום האיתות: כניסה באמצע עלייה נבדקה ואין לה יתרון.</p>
      </section>

      {sells.length > 0 && (
        <section className="card">
          <h2>▼ מכירה במניות שלי ({sells.length})</h2>
          <table>
            <thead><tr><th>נייר</th><th>מחיר</th><th>סוג</th></tr></thead>
            <tbody>
              {sells.map((s) => (
                <tr key={s.symbol}><td><a href={tv(s.symbol)} target="_blank" rel="noreferrer"><b>{s.symbol}</b></a> <Where s={s} /></td><td>{n(s.d.close)}</td><td className="neg">{s.kind === "strongSell" ? "מכירה חזקה (גם מתחת לקו הצהוב)" : "סגירה מתחת לשפל 20 הימים"}</td></tr>
              ))}
            </tbody>
          </table>
        </section>
      )}

      <section className="card">
        <h2>קרוב לקנייה ({near.length})</h2>
        {near.length ? (
          <div className="table-scroll">
            <table>
              <thead><tr><th>נייר</th><th>מחיר</th><th>קנייה אם ייסגר מעל</th><th>מרחק</th><th>3 חודשים</th><th>מחקר</th></tr></thead>
              <tbody>
                {near.map((s) => (
                  <tr key={s.symbol}>
                    <td><a href={tv(s.symbol)} target="_blank" rel="noreferrer"><b>{s.symbol}</b></a> <Where s={s} /></td>
                    <td>{n(s.d.close)}</td>
                    <td className="pos">{n(s.d.trigger)}</td>
                    <td>{pct(s.d.distance)}</td>
                    <td className={s.d.ret63 >= 0 ? "pos" : "neg"}>{pct(s.d.ret63)}</td>
                    <td>{verdict[research[s.symbol]] ?? "אין מחקר"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : <p className="label">אין כרגע.</p>}
        <p className="label">מעל הקו הצהוב ופחות מ-ATR אחד מתחת לשיא 20 הימים. זו רשימת מעקב, לא איתות: ״קרוב״ לא נבדק בבדיקה.</p>
      </section>

      <section className="card">
        <h2>תחומים: מה עולה</h2>
        <table>
          <thead><tr><th>תחום</th><th>3 חודשים (חציון)</th><th>מול SPY</th><th>במגמת עלייה</th><th>מצב</th></tr></thead>
          <tbody>
            {themes.map((t) => (
              <tr key={t.key}>
                <td>{t.name} <span className="tag">{t.etf}</span></td>
                <td className={t.median >= 0 ? "pos" : "neg"}>{pct(t.median)}</td>
                <td className={t.relative >= 0 ? "pos" : "neg"}>{pct(t.relative)}</td>
                <td>{t.breadth == null ? "—" : `${Math.round(t.breadth * 100)}% (${t.count})`}</td>
                <td>{t.rising ? "▲ עולה" : "—"}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="label">עולה = החציון של המניות בתחום עבר את SPY ב-3 החודשים האחרונים, וחצי מהן לפחות במגמת עלייה. הרשימות ב-lib/catcher-themes.mjs.</p>
      </section>

      {earlier.length > 0 && (
        <section className="card">
          <h2>קניות קודמות</h2>
          <table>
            <thead><tr><th>תאריך</th><th>נייר</th><th>מחיר</th><th>SL</th><th>TP1</th></tr></thead>
            <tbody>
              {earlier.map((s) => (
                <tr key={`${s.date}${s.symbol}`}><td>{s.date}</td><td><a href={tv(s.symbol)} target="_blank" rel="noreferrer">{s.symbol}</a> <Where s={s} /></td><td>{n(s.d.close)}</td><td className="neg">{n(s.d.plan?.stop)}</td><td className="pos">{n(s.d.plan?.tp1)}</td></tr>
              ))}
            </tbody>
          </table>
        </section>
      )}
      <p><a href="/invest">חזרה להשקעות</a></p>
    </div>
  );
}
