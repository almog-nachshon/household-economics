import { db } from "@/lib/db";
import { journalSummary } from "@/lib/journal.mjs";

// The signal journal on the stock catcher page (lib/journal-run.js): how the real BUYs did, grouped by the state at
// the signal, so it is visible which conditions make a better entry. Fewer than 30 closed trades in a group is not
// enough to conclude anything; the study over the whole market since 2010 is in docs/learn-report.md.
const pct = (x) => `${Math.round(x * 100)}%`;
const r = (x) => `${x >= 0 ? "+" : ""}${x.toFixed(2)}R`;
const ENOUGH = 30;

export default async function SignalJournal() {
  const rows = (await db.signalOutcome.findMany()).map((x) => ({ ...x, context: JSON.parse(x.context || "{}") }));
  const open = rows.filter((x) => x.status === "open");
  const closed = rows.filter((x) => x.status === "closed");
  const sections = [
    ["הכול", () => "כל האיתותים"],
    ["מחקר בזמן האיתות", (x) => (x.context.verdict === "buy" ? "🟢 לקנות" : x.context.verdict ? "🟡 / 🔴" : "אין מחקר")],
    ["השוק (SPY) בזמן האיתות", (x) => (x.context.spyUp == null ? null : x.context.spyUp ? "מגמת עלייה" : "לא בעלייה")],
    ["סוג האיתות", (x) => ({ buy: "סריקת לילה", live: "פריצה בלייב", idea: "חיפוש הזדמנויות" })[x.kind] ?? x.kind],
  ];
  return (
    <section className="card" id="journal">
      <h2>📒 יומן האיתותים: מה קרה אחרי כל כניסה</h2>
      <p className="label">
        כל איתות קנייה נשמר עם המצב שלו באותו רגע, ובכל לילה מתעדכן מה קרה: TP ב-1.5R, או ה-SL שעולה אחרי ה-TP (כמו באתר).
        פתוחים עכשיו: {open.length}. נסגרו: {closed.length}.
        {closed.length < ENOUGH && ` עוד אין מספיק עסקאות סגורות למסקנה (צריך ${ENOUGH} לפחות בכל קבוצה).`}
      </p>
      {closed.length > 0 && (
        <div className="table-scroll">
          <table>
            <thead><tr><th>לפי</th><th>קבוצה</th><th>עסקאות</th><th>הצלחה</th><th>ממוצע (SL עולה)</th><th>ממוצע (TP ב-1.5R)</th></tr></thead>
            <tbody>
              {sections.flatMap(([title, key]) => journalSummary(closed, key).map((g, i) => (
                <tr key={`${title}:${g.name}`} style={g.n < ENOUGH ? { opacity: 0.6 } : undefined}>
                  <td>{i === 0 ? <b>{title}</b> : ""}</td>
                  <td>{g.name}</td>
                  <td>{g.n}</td>
                  <td>{pct(g.win)}</td>
                  <td className={g.meanR >= 0 ? "pos" : "neg"}>{r(g.meanR)}</td>
                  <td className={g.mean15 >= 0 ? "pos" : "neg"}>{r(g.mean15)}</td>
                </tr>
              )))}
            </tbody>
          </table>
        </div>
      )}
      <p className="label">R = כמה פעמים הסיכון (מהכניסה עד ה-SL). קבוצה בפחות מ-{ENOUGH} עסקאות מוצגת בחיוור: עוד מוקדם להסיק ממנה.</p>
    </section>
  );
}
