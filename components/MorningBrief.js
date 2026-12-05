import { buildBrief } from "@/lib/brief-run";
import { CALLS, marketText, sizeText, TIERS } from "@/lib/brief.mjs";

// The status before the open on the stock catcher page (lib/brief-run.js), worked out live on every load: the market,
// each holding as sell / keep / add with the reason, and the three best entries, best first.
const n = (x, d = 2) => (x == null ? "—" : Number(x).toLocaleString("en-US", { maximumFractionDigits: d, minimumFractionDigits: d }));
const pct = (x) => `${x > 0 ? "+" : ""}${x.toFixed(1)}%`;
const tv = (s) => `https://www.tradingview.com/chart/?symbol=${encodeURIComponent(s.replace(/^(.+)\.L$/, "LSE:$1"))}`;
const TONE = { raise: "st-buy", take: "st-buy", sell: "st-sell", keep: "st-wait", buy: "st-buy" };
const THEME_CALL = {
  now: ["st-buy", "🟢 לקנות עכשיו"],
  near: ["st-wait", "🟡 מחקר 🟢, מחכה לפריצה"],
  watch: ["st-wait", "👀 מעל ממוצע 200, בלי מחקר 🟢"],
  far: ["st-sell", "⏳ לא עכשיו"],
};
const VERDICT = { buy: "🟢", wait: "🟡", sell: "🔴" };

export default async function MorningBrief() {
  let b;
  try {
    b = await buildBrief();
  } catch (e) {
    console.error("brief page:", e.message);
    return <section className="card" id="brief"><h2>📋 סטטוס לפני הפתיחה</h2><p className="label">לא הצלחתי לחשב את הסטטוס עכשיו. לרענן בעוד דקה.</p></section>;
  }
  return (
    <>
      <section className="card" id="brief">
        <h2>📋 סטטוס לפני הפתיחה · המניות שלי ({b.holdings.length})</h2>
        {b.market.map((m) => <div key={m.name} className="label">{marketText(m)}</div>)}
        {b.stale && <p className="neg">⚠️ הסריקה האחרונה מ-{b.scanDate ?? "—"}: האיתותים לא עדכניים.</p>}
        <p style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
          {Object.keys(CALLS).map((c) => <span key={c} className={`st ${TONE[c]}`}>{CALLS[c][0]} {CALLS[c][1]}: {b.holdings.filter((h) => h.call === c).length}</span>)}
        </p>
        {b.holdings.length ? (
          <div className="table-scroll">
            <table>
              <thead><tr><th>נייר</th><th>מה עושים</th><th>מחיר</th><th>קו יציאה</th><th>סטופ / TP</th><th>רווח / הפסד</th><th>למה</th></tr></thead>
              <tbody>
                {b.holdings.map((h) => (
                  <tr key={h.symbol}>
                    <td><a href={tv(h.symbol)} target="_blank" rel="noreferrer"><b>{h.symbol}</b></a></td>
                    <td><span className={`st ${TONE[h.call]}`}>{CALLS[h.call][0]} {CALLS[h.call][1]}</span>{h.warn && " ⚠️"}{["sell", "take"].includes(h.call) && <div className="label">כל {h.units} המניות</div>}</td>
                    <td>{n(h.pre ?? h.close)}{h.preChange != null && <div className={h.preChange >= 0 ? "pos" : "neg"}>{pct(h.preChange)}</div>}</td>
                    <td>{n(h.exit)}</td>
                    <td>{h.sl ? <>{n(h.sl)}<div className="label">TP {n(h.tp)}</div></> : "—"}</td>
                    <td className={h.profitPct >= 0 ? "pos" : "neg"}>{pct(h.profitPct)}</td>
                    <td>{h.reasons.join(". ")}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : <p className="label">אין החזקות מאינטראקטיב.</p>}
        <p className="label">
          להעלות סטופ = מניה שקנית באמצעות איתות (קנייה באינטראקטיב עד 7 ימים אחריו) שעברה את ה-TP: במקום לממש הכול, הסטופ עולה ל-1R מתחת ל-TP שהושג (בפעם הראשונה נועל +0.5R) וה-TP הבא הוא 1R מעליו. מעדכנים את הוראת ה-SL וה-TP באינטראקטיב.
          לממש רווח = מניה של לוכד המניות (מחוץ לתחומים, בלי קנייה מקושרת לאיתות) שהגיעה ל-TP של התוכנית (1.5R), היציאה שנבדקה. למכור = איתות מכירה של האינדיקטור בסגירה האחרונה (או בלייב), מחקר 🔴 או קרן כפולה. לקנות עוד = מחקר 🟢 יחד עם איתות קנייה של האינדיקטור (בקרנות: המחקר בלבד). להשאיר = כל השאר.
          ⚠️ = לשים לב: כבר במגמת ירידה, או שהמחיר עכשיו מתחת לקו היציאה. נשלח לטלגרם בכל יום מסחר ב-09:30 ו-20 דקות אחרי הפתיחה, ולמייל אחרי חיפוש ההזדמנויות.
        </p>
      </section>

      <section className="card">
        <h2>🧩 תחומים להשלים ({b.themes?.length ?? 0})</h2>
        {b.themes?.length ? (
          <div className="table-scroll">
            <table>
              <thead><tr><th>תחום</th><th>יש / יעד</th><th>חסר</th><th>הכי קרובות לכניסה</th></tr></thead>
              <tbody>
                {b.themes.map((t) => (
                  <tr key={t.key}>
                    <td><b>{t.name}</b></td>
                    <td>{t.pct.toFixed(1)}% / {t.target.toFixed(1)}%</td>
                    <td>{t.gapUsd ? `$${n(t.gapUsd, 0)}` : "—"}</td>
                    <td>
                      {t.picks.slice(0, 3).map((p) => (
                        <div key={p.symbol}>
                          <a href={tv(p.symbol)} target="_blank" rel="noreferrer"><b>{p.symbol}</b></a>{" "}
                          <span className={`st ${THEME_CALL[p.cls][0]}`}>{THEME_CALL[p.cls][1]}</span>{" "}
                          <span className="label">
                            {p.trigger && p.cls !== "now" ? `פריצה מעל ${n(p.trigger)}${p.to != null ? ` (${pct(p.to)})` : ""} · ` : ""}
                            {p.verdict ? `מחקר ${VERDICT[p.verdict]} ${p.score != null ? n(p.score) : ""}` : "אין מחקר"}
                            {p.cls !== "now" && p.timing ? ` · ${p.timing}` : ""}
                          </span>
                        </div>
                      ))}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : <p className="label">כל התחומים ביעד או מעליו.</p>}
        <p className="label">
          לפי החלוקה של דף ההשקעות, רק תחומים שחסרה בהם לפחות נקודת אחוז. בכל תחום, מהקרובה ביותר לכניסה: 🟢 הסטטוס של האתר (מחקר 🟢 ונקודת כניסה של האינדיקטור), ואז מחקר 🟢 שמחכה לפריצה, ואז מעל ממוצע 200, ואז השאר. בתוך כל שלב לפי ציון המחקר.
        </p>
      </section>

      <section className="card">
        <h2>🎯 הכניסות הטובות היום ({b.entries.length})</h2>
        {b.entries.length ? (
          <div className="table-scroll">
            <table>
              <thead><tr><th>#</th><th>נייר</th><th>דירוג</th><th>מחיר</th><th>איך נכנסים</th><th>TP</th><th>SL</th></tr></thead>
              <tbody>
                {b.entries.map((e, i) => (
                  <tr key={e.symbol}>
                    <td>{i + 1}</td>
                    <td><a href={tv(e.symbol)} target="_blank" rel="noreferrer"><b>{e.symbol}</b></a> {e.theme && <span className="tag">{e.theme}</span>}{e.name !== e.symbol && <div className="label">{e.name}</div>}</td>
                    <td>{TIERS[e.tier][0]}<div className="label">{TIERS[e.tier][1]}{e.score != null && ` · ציון ${n(e.score)}`}</div>{e.tier === 4 && e.note && <div className="label">למה: {e.note}</div>}</td>
                    <td>{n(e.price)}</td>
                    <td><b>{e.ready ? `Limit עד ${n(e.order.limit)}` : `רק בפריצה מעל ${n(e.trigger)}`}</b><div className="label">{sizeText(e)}</div></td>
                    <td className="pos">{n(e.order.tp)}</td>
                    <td className="neg">{n(e.order.stop)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : <p className="label">אין היום כניסה שעומדת בכללים.</p>}
        {b.blocked.map((x) => <p key={x.symbol} className="label">⏳ לא היום: <b>{x.symbol}</b>, {x.blocked}</p>)}
        <p className="label">
          הסדר: ⭐⭐⭐ איתות קנייה ומחקר 🟢, ⭐⭐ מחקר 🟢 שעוד לא פרצה (פחות מ-ATR אחד מהפריצה), ⭐ איתות בלבד בלי מחקר. כשיש פחות משלוש, ⚪ = הכי טוב שיש: איתות שהכללים עצרו, או מניה מתחום חסר שמעל ממוצע 200, עם הסיבה. בתוך כל דרגה לפי ציון המחקר, ובלי מחקר לפי סדר הסריקה.
          מחקר 🟡 או 🔴, דוח בשבוע הקרוב ו-RSI מעל 70 לא נכנסים. רק האיתות נבדק על נתוני עבר, לא הדירוג עצמו.
        </p>
      </section>
    </>
  );
}
