import { researchVerdicts } from "@/lib/research";
import { Suspense } from "react";
import { db } from "@/lib/db";
import { THEMES } from "@/lib/catcher-themes.mjs";
import { telegramEnabled } from "@/lib/telegram";
import { orderPlan, tpOf } from "@/lib/catcher.mjs";
import { accountUsd, lastPrice } from "@/lib/catcher-live";
import { brokerState } from "@/lib/ibkr";
import OrderPlan from "@/components/OrderPlan";
import MorningBrief from "@/components/MorningBrief";
import SignalJournal from "@/components/SignalJournal";

export const metadata = { title: "לוכד המניות" };
export const dynamic = "force-dynamic";

// The stock catcher: what the daily scan after the US close found (lib/catcher-run.js) across the US market, by the
// TradingView indicator's rule. BUY = a fresh 20-day breakout above the EMA 200, with its plan and a suggested size;
// near = one ATR or less from that breakout; SELL = a held stock that closed under its 20-day low. In the scan's
// order of importance: holdings and candidates, rising themes, other themes, then the wider market by 3-month strength.
const n = (x, d = 2) => (x == null ? "—" : Number(x).toLocaleString("en-US", { maximumFractionDigits: d, minimumFractionDigits: d }));
const pct = (x) => (x == null ? "—" : `${x > 0 ? "+" : ""}${x.toFixed(1)}%`);
const tv = (s) => `https://www.tradingview.com/chart/?symbol=${encodeURIComponent(s)}`;
const themeName = (k) => THEMES.find((t) => t.key === k)?.name ?? "";
const NEAR_SHOWN = 40;
const parse = (row) => ({ ...row, d: JSON.parse(row.data) });

function Where({ s }) {
  return (
    <>
      {themeName(s.theme) ? <span className="tag">{themeName(s.theme)}</span> : <span className="tag">שוק רחב{s.d.sector ? ` · ${s.d.sector}` : ""}</span>}
      {s.d.held && <span className="tag tag-card">מוחזקת</span>}
      {s.d.candidate && !s.d.held && <span className="tag">מועמדת באתר</span>}
    </>
  );
}

export default async function CatcherPage() {
  const run = await db.catcherRun.findFirst({ orderBy: { at: "desc" } });
  const today = run ? (await db.catcherSignal.findMany({ where: { date: run.date } })).map(parse) : [];
  const earlier = run ? (await db.catcherSignal.findMany({ where: { kind: "buy", date: { lt: run.date } }, orderBy: { date: "desc" }, take: 60 })).map(parse).filter((s) => !s.d.weak).slice(0, 30) : [];
  const research = await researchVerdicts(); // Claude and ChatGPT combined
  const themes = run ? JSON.parse(run.themes) : [];
  const rank = new Map(themes.map((t, i) => [t.key, i]));
  const byTheme = (a, b) => (rank.get(a.theme) ?? 99) - (rank.get(b.theme) ?? 99);
  const weakCount = today.filter((s) => s.kind === "buy" && s.d.weak).length; // only strong BUYs are listed
  const buys = today.filter((s) => s.kind === "buy" && !s.d.weak).sort((a, b) => (a.d.rank ?? 999) - (b.d.rank ?? 999) || byTheme(a, b));
  const sells = today.filter((s) => s.kind === "sell" || s.kind === "strongSell");
  const mine = (s) => (themeName(s.theme) || s.d.held || s.d.candidate ? 0 : 1);
  const nearAll = today.filter((s) => s.kind === "near").sort((a, b) => mine(a) - mine(b) || a.d.distance - b.d.distance);
  const near = nearAll.slice(0, NEAR_SHOWN);
  const verdict = { buy: "🟢 לקנות", wait: "🟡 לחכות", sell: "🔴 למכור" };
  const watch = run ? JSON.parse(run.watch ?? "[]") : [];
  const liveDay = (await db.catcherSignal.findFirst({ where: { kind: "live" }, orderBy: { date: "desc" } }))?.date;
  const live = liveDay ? (await db.catcherSignal.findMany({ where: { kind: "live", date: liveDay }, orderBy: { createdAt: "desc" } })).map(parse).filter((s) => !s.d.weak) : [];
  const ideaDay = (await db.catcherSignal.findFirst({ where: { kind: "idea" }, orderBy: { date: "desc" } }))?.date;
  const ideas = ideaDay ? (await db.catcherSignal.findMany({ where: { kind: "idea", date: ideaDay } })).map(parse).sort((a, b) => (a.d.verdict === "buy" ? 0 : 1) - (b.d.verdict === "buy" ? 0 : 1) || b.d.score - a.d.score) : [];
  // Order plans at today's price with the live account: the BUYs of the last scan, today's live breakouts and the
  // ideas whose entry is now.
  const planned = [...buys, ...live, ...ideas.filter((s) => s.d.plan)];
  const [acct, broker] = await Promise.all([accountUsd().catch(() => ({ account: null, cash: null })), brokerState().catch(() => null)]);
  // The IBKR statement plus today's fills, refreshed every hour by the server's cron (/api/cron/ibkr?quick=1).
  const cashNow = acct.cash;
  const synced = broker?.fetchedAt ? new Date(broker.fetchedAt).toLocaleString("he-IL", { timeZone: "Asia/Jerusalem", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }) : null;
  const heldNow = new Set((broker?.positions ?? []).map((p) => p.symbol));
  const symbols = [...new Set(planned.map((s) => s.symbol))];
  const prices = Object.fromEntries(await Promise.all(symbols.map(async (sym) => [sym, await lastPrice(sym).catch(() => null)])));
  const order = (s) => {
    const price = prices[s.symbol] ?? s.d.price ?? s.d.close;
    return { price, held: heldNow.has(s.symbol), order: acct.account ? orderPlan({ price, plan: s.d.plan, account: acct.account, cash: cashNow }) : null };
  };
  const timeIl = (iso) => new Date(iso).toLocaleTimeString("he-IL", { timeZone: "Asia/Jerusalem", hour: "2-digit", minute: "2-digit" });

  return (
    <div style={{ display: "grid", gap: 12 }}>
      <h1>לוכד המניות</h1>
      <p className="label">
        סריקה יומית אחרי סגירת וול סטריט של כל המניות בארה״ב בשווי 2 מיליארד דולר ומעלה, יחד עם התחומים, המועמדות וההחזקות, לפי הכלל של האינדיקטור ב-TradingView: קנייה = סגירה מעל שיא 20 הימים מעל הקו הצהוב (EMA 200).
        זה כלי תזמון עם יתרון קטן (כ-2 נקודות מעל קנייה סתמית, בנרות יומיים), לא המלצה. לפני קנייה: לבדוק את הגרף ואת סטטוס המחקר.
        {run ? ` סריקה אחרונה: ${run.date} (${run.scanned.toLocaleString("en-US")} ניירות).` : " עוד לא הייתה סריקה."}
        {run?.problem ? ` ⚠️ ${run.problem}` : ""}
        {telegramEnabled() ? " התראות טלגרם: פעילות." : " התראות טלגרם: כבויות (חסר TELEGRAM_BOT_TOKEN ו-TELEGRAM_CHAT_ID)."}
      </p>

      <div className="card" style={{ display: "flex", gap: 8, alignItems: "baseline", flexWrap: "wrap" }}>
        <b>💵 מזומן פנוי לקנייה: ${n(cashNow, 0)}</b>
        <span className="label">מאינטראקטיב כולל הקניות של היום, עודכן {synced ?? "—"} (מתעדכן לבד כל שעה). כל הכמויות בדף מחושבות לפיו ולפי המחיר עכשיו.</span>
      </div>

      <Suspense fallback={<section className="card" id="brief"><h2>📋 סטטוס לפני הפתיחה</h2><p className="label">מחשב…</p></section>}>
        <MorningBrief />
      </Suspense>

      <Suspense fallback={null}>
        <SignalJournal />
      </Suspense>

      <section className="card">
        <h2>💡 הזדמנויות חדשות מהמחקר{ideaDay ? ` · ${ideaDay}` : ""} ({ideas.filter((s) => s.d.verdict === "buy").length})</h2>
        {ideas.length ? (
          <div className="table-scroll">
            <table>
              <thead><tr><th>נייר</th><th>מחקר</th><th>למה</th><th>טווח</th><th>מתי נכנסים</th><th>3 חודשים</th></tr></thead>
              <tbody>
                {ideas.map((s) => (
                  <tr key={s.symbol} style={s.d.verdict === "buy" ? undefined : { opacity: 0.6 }}>
                    <td><a href={tv(s.symbol)} target="_blank" rel="noreferrer"><b>{s.symbol}</b></a> {s.d.theme && <span className="tag">{s.d.theme}</span>}<div className="label">{s.d.name}</div></td>
                    <td>{verdict[s.d.verdict] ?? "—"}<div className="label">ציון {n(s.d.score)} · ביטחון {s.d.confidence}/5</div></td>
                    <td>{s.d.summary}{s.d.thesis && <div className="label">{s.d.thesis}</div>}{s.d.risks && <div className="label">סיכון: {s.d.risks}</div>}</td>
                    <td>{s.d.horizon || "—"}</td>
                    <td className={s.d.advice?.kind === "now" ? "pos" : undefined}>{s.d.advice?.text ?? "—"}{s.d.plan && <div className="label">SL {n(s.d.plan.stop)} · TP {n(tpOf(s.d.plan))}</div>}{s.d.plan && s.d.verdict === "buy" && <OrderPlan {...order(s)} />}</td>
                    <td className={s.d.ret63 >= 0 ? "pos" : "neg"}>{pct(s.d.ret63)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : <p className="label">עוד לא היה חיפוש הזדמנויות.</p>}
        <p className="label">כל יום מסחר ב-15:30 (שעה לפני הפתיחה בוול סטריט) מחקר בענן מחפש מניות חדשות להחזקה של שבועות עד כמה חודשים, מחוץ להחזקות ולמועמדות, בודק כל אחת ב-8 מקורות ובאותו כלל ציון כמו מחקר הבוקר. ״מתי נכנסים״ לפי האינדיקטור: יש יתרון רק ביום האיתות, אז מניה שעוד לא פרצה נכנסת למעקב בלייב.</p>
      </section>

      <section className="card">
        <h2>🔴 בלייב{liveDay ? ` · ${liveDay}` : ""} ({live.length})</h2>
        {live.length ? (
          <div className="table-scroll">
            <table>
              <thead><tr><th>שעה</th><th>נייר</th><th>מחיר בפריצה</th><th>פרץ את</th><th>SL</th><th>TP</th><th>איך נכנסים</th><th>מחקר</th></tr></thead>
              <tbody>
                {live.map((s) => (
                  <tr key={s.symbol}>
                    <td>{timeIl(s.d.at)}</td>
                    <td><a href={tv(s.symbol)} target="_blank" rel="noreferrer"><b>{s.symbol}</b></a> <Where s={s} /></td>
                    <td>{n(s.d.price)}</td>
                    <td>{n(s.d.trigger)}</td>
                    <td className="neg">{n(s.d.plan?.stop)}</td>
                    <td className="pos">{n(tpOf(s.d.plan))}</td>
                    <td><OrderPlan {...order(s)} /></td>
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
        {weakCount ? <p className="label">עוד {weakCount} קניות חלשות (חלשות מ-SPY ב-3 חודשים או שקטות מדי) לא מוצגות ולא נשלחות. הן נשמרות ביומן האיתותים.</p> : null}
        {buys.length ? (
          <div className="table-scroll">
            <table>
              <thead><tr><th>#</th><th>נייר</th><th>מחיר</th><th>SL</th><th>TP</th><th>סיכון</th><th>איך נכנסים</th><th>3 חודשים</th><th>מחקר</th></tr></thead>
              <tbody>
                {buys.map((s, i) => (
                  <tr key={s.symbol}>
                    <td>{i + 1}</td>
                    <td><a href={tv(s.symbol)} target="_blank" rel="noreferrer"><b>{s.symbol}</b></a> <Where s={s} />{s.d.name && s.d.name !== s.symbol && <div className="label">{s.d.name}</div>}</td>
                    <td>{n(s.d.close)}</td>
                    <td className="neg">{n(s.d.plan?.stop)}</td>
                    <td className="pos">{n(tpOf(s.d.plan))}</td>
                    <td>{s.d.plan ? `${s.d.plan.riskPct.toFixed(1)}%` : "—"}</td>
                    <td><OrderPlan {...order(s)} /></td>
                    <td className={s.d.ret63 >= 0 ? "pos" : "neg"}>{pct(s.d.ret63)}</td>
                    <td>{verdict[research[s.symbol]] ?? "אין מחקר"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : <p className="label">אין קנייה בנר האחרון.</p>}
        <p className="label">הסדר לפי חשיבות: המניות שלך והמועמדות, תחומים עולים, תחומים אחרים, ואז השוק הרחב לפי החוזק ב-3 חודשים. 6 הראשונות נשלחות לטלגרם עם גרף, השאר ברשימה בסיכום. כל קנייה נכנסת למחקר של הבוקר.</p>
        <p className="label">״איך נכנסים״ מחושב לפי המחיר עכשיו והחשבון באינטראקטיב: הכמות מסכנת 1% מהחשבון עד ה-SL, לא יותר מהמזומן בדולרים ולא יותר מ-20% מהחשבון במניה אחת, בהוראה אחת עם TP אחד ב-1.5R (פי 1.5 מהמרחק לסטופ, נבדק כטוב לפחות כמו כל יעד אחר וכמו החלוקה ל-3). לחיצה פותחת את ההוראות. נכנסים רק ביום האיתות או ביום שאחריו: כניסה באמצע עלייה נבדקה ואין לה יתרון.</p>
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
        <h2>קרוב לקנייה ({nearAll.length})</h2>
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
        <p className="label">מעל הקו הצהוב ופחות מ-ATR אחד מתחת לשיא 20 הימים. זו רשימת מעקב, לא איתות: ״קרוב״ לא נבדק בבדיקה.{nearAll.length > NEAR_SHOWN ? ` מוצגות ${NEAR_SHOWN} הראשונות (התחומים והמועמדות קודם, ואז הקרובות ביותר).` : ""}</p>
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
            <thead><tr><th>תאריך</th><th>נייר</th><th>מחיר</th><th>SL</th><th>TP</th></tr></thead>
            <tbody>
              {earlier.map((s) => (
                <tr key={`${s.date}${s.symbol}`}><td>{s.date}</td><td><a href={tv(s.symbol)} target="_blank" rel="noreferrer">{s.symbol}</a> <Where s={s} /></td><td>{n(s.d.close)}</td><td className="neg">{n(s.d.plan?.stop)}</td><td className="pos">{n(tpOf(s.d.plan))}</td></tr>
              ))}
            </tbody>
          </table>
        </section>
      )}
      <p><a href="/invest">חזרה להשקעות</a></p>
    </div>
  );
}
