// The daily opportunity hunt: a scheduled cloud Claude Code task looks for NEW stocks worth holding for weeks to a few
// months (not the holdings, not the site's candidates), an hour before the US regular session opens (09:30 New York),
// researches each one by the fixed rule of lib/research-daily.mjs, and sends them back. The site then adds when to
// enter by the indicator's rule (lib/catcher.mjs), because only the BUY day itself showed an edge in the test.
import { newYorkClock, NYSE_HOLIDAYS } from "./research-daily.mjs";

export const IDEAS_MAX = 5;

// 08:xx New York on NYSE trading days. The task fires at 12:30 and 13:30 UTC and this says which one is the hour
// before the open (EDT / EST).
export function ideaWindow(now = new Date()) {
  const ny = newYorkClock(now);
  if (["Sat", "Sun"].includes(ny.weekday)) return { run: false, date: ny.date, reason: "weekend" };
  if (NYSE_HOLIDAYS.has(ny.date)) return { run: false, date: ny.date, reason: "NYSE holiday" };
  if (ny.hour !== 8) return { run: false, date: ny.date, reason: `New York hour is ${ny.hour}, the run is at 8` };
  return { run: true, date: ny.date, reason: "one hour before the open" };
}

const n = (x) => (x == null ? "—" : Number(x).toLocaleString("en-US", { maximumFractionDigits: 2, minimumFractionDigits: 2 }));
const dm = (d) => (d ? d.split("-").reverse().slice(0, 2).join("/") : "");

// When to enter by the indicator, from the stock's state (signalState). `watch` = put it on the live watch list.
export function entryAdvice(st) {
  if (!st) return { kind: "unknown", text: "אין מספיק נרות לבדיקה לפי האינדיקטור", watch: false };
  if (st.signal === "buy") return { kind: "now", text: `איתות קנייה בסגירה האחרונה: אפשר להיכנס היום (SL ${n(st.stop)})`, watch: false };
  if (st.dir === 1) {
    return { kind: "trend", text: `כבר במגמת עלייה מ-${dm(st.entryDate)} (כניסה ${n(st.entry)}). כניסה באמצע עלייה נבדקה ואין לה יתרון: לחכות לאיתות הבא`, watch: false };
  }
  if (st.close <= st.ema200) return { kind: "below", text: `מתחת לקו הצהוב (ממוצע 200): אין קנייה לפי האינדיקטור. לחכות שיעלה מעליו ויפרוץ את ${n(st.trigger)}`, watch: false };
  const away = (100 * (st.trigger - st.close)) / st.close;
  return { kind: "wait", text: `לחכות לפריצה מעל ${n(st.trigger)} (שיא 20 הימים, ${away.toFixed(1)}% מעל המחיר). נכנסה למעקב בלייב`, watch: true };
}
