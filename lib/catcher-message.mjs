// The Telegram texts of the stock catcher: one item per line, each line starting in Hebrew so the numbers stay in
// place in a right-to-left chat. HTML (Telegram parse_mode HTML); escape is passed in from lib/telegram.js.
import { tpOf } from "./catcher.mjs";

const n = (x, d = 2) => (x == null ? "—" : Number(x).toLocaleString("en-US", { maximumFractionDigits: d, minimumFractionDigits: d }));
const LRM = "‎";
const signed = (x) => (x == null ? "—" : `${LRM}${x > 0 ? "+" : ""}${x.toFixed(1)}%`);
const VERDICT = { buy: "🟢 לקנות", wait: "🟡 לחכות", sell: "🔴 למכור" };
export const dayMonth = (date) => date.split("-").reverse().slice(0, 2).join("/");
// The stock's chart on TradingView, the link of every symbol in Telegram (London and Tel Aviv listings by exchange).
export function tvUrl(symbol) {
  const s = String(symbol);
  const base = s.replace(/\.(L|TA)$/, "");
  const tv = s.endsWith(".L") ? `LSE:${base}` : s.endsWith(".TA") ? `TASE:${base}` : s;
  return `https://www.tradingview.com/chart/?symbol=${encodeURIComponent(tv)}`;
}
export const tvLink = (symbol, esc) => `<a href="${tvUrl(symbol)}">${esc(symbol)}</a>`;

// A BUY (nightly) or a live breakout: the caption under its chart image.
// The order lines of an orderPlan (lib/catcher.mjs): one bracket, how many, up to which price, TP and SL.
function orderLines(order) {
  if (!order?.shares) return [];
  return [
    `קנייה: ${order.shares} מניות ≈ ${LRM}$${n(order.amount, 0)}, Limit עד ${n(order.limit)}`,
    `הוראה אחת: TP ${n(order.tp)} · SL ${n(order.stop)}`,
    `סיכון עד הסטופ: ${LRM}$${n(order.risk, 0)} (${order.riskOfAccount.toFixed(1)}% מהחשבון)`,
  ];
}

export function buyCaption({ symbol, name, theme, held, candidate, plan, size, order, research, ret63, live }, esc) {
  const where = [theme, held ? "מוחזקת" : candidate ? "מועמדת באתר" : ""].filter(Boolean).join(" · ");
  return [
    `<b>${live ? "🔴 קנייה בלייב" : "▲ קנייה"} · ${esc(symbol)}</b>${live ? `  🕐 ${esc(live.time)}` : ""}`,
    name && name !== symbol && esc(name),
    where && `תחום: ${esc(where)}`,
    live && `פרץ את: ${n(live.trigger)} (שיא 20 הימים) · מעל הקו הצהוב`,
    plan && `מחיר כניסה: ${n(plan.entry)}`,
    plan && `סטופ (SL): ${n(plan.stop)}  (${signed(-plan.riskPct)})`,
    plan && `יעד (TP): ${n(tpOf(plan))}  (${signed((100 * (tpOf(plan) - plan.entry)) / plan.entry)})`,
    ...(order ? orderLines(order) : [
      size?.shares ? `כמות מוצעת: ${size.shares} מניות ≈ ${LRM}$${n(size.amount, 0)}` : "",
      size?.shares ? `סיכון עד הסטופ: ${LRM}$${n(size.risk, 0)} (1% מהחשבון)` : "",
    ]),
    `מחקר: ${VERDICT[research] ?? "אין"} · 3 חודשים: ${signed(ret63)}`,
    live && "⚠️ פריצה בנר פתוח יכולה להיעלם עד הסגירה. האישור ב-23:40.",
  ].filter(Boolean).join("\n");
}

// A daily opportunity (lib/ideas-run.js): why, for how long, and when to enter by the indicator.
export function ideaCaption({ symbol, name, theme, verdict, score, confidence, summary, thesis, horizon, risks, advice, plan, size, order, ret63 }, esc) {
  const cut = (s, max = 170) => esc(String(s).length > max ? `${String(s).slice(0, max - 1)}…` : s);
  return [
    `<b>💡 הזדמנות · ${esc(symbol)}</b>`,
    name && name !== symbol && esc(name),
    theme && `תחום: ${esc(theme)}`,
    `מחקר: ${VERDICT[verdict] ?? "—"} · ציון ${n(score)} · ביטחון ${confidence ?? "—"}/5`,
    summary && `שורה תחתונה: ${cut(summary)}`,
    thesis && `למה עכשיו: ${cut(thesis)}`,
    horizon && `טווח: ${cut(horizon)}`,
    risks && `סיכון: ${cut(risks)}`,
    advice && `מתי נכנסים: ${esc(advice.text)}`,
    plan && `יעד (TP): ${n(tpOf(plan))} · SL ${n(plan.stop)}`,
    ...(order ? orderLines(order) : [size?.shares ? `כמות מוצעת: ${size.shares} מניות ≈ ${LRM}$${n(size.amount, 0)} (סיכון 1%)` : ""]),
    `3 חודשים: ${signed(ret63)}`,
  ].filter(Boolean).join("\n");
}

// A SELL of a holding (nightly, or live on the open candle): what happened, how many shares and where they stand.
export function sellCaption({ symbol, kind, close, units, value, profit, exitBelow, live }, esc) {
  const strong = kind === "strongSell";
  return [
    `<b>▼ ${live ? "מכירה בלייב" : strong ? "מכירה חזקה" : "מכירה"} · ${esc(symbol)}</b>${live ? `  🕐 ${esc(live.time)}` : ""}`,
    `מחיר: ${n(close)}`,
    live
      ? `ירדה מתחת לקו היציאה ${n(exitBelow)} (שפל 20 הימים)${strong ? ", וגם מתחת לקו הצהוב" : ""}`
      : strong ? "סגירה מתחת לשפל 20 הימים, וגם מתחת לקו הצהוב" : "סגירה מתחת לשפל 20 הימים (קו היציאה)",
    units ? `מוחזקות אצלך: ${units} מניות ≈ ${LRM}$${n(value, 0)}` : "המניה מוחזקת אצלך",
    profit != null ? `רווח / הפסד: ${LRM}${profit >= 0 ? "+" : "-"}$${n(Math.abs(profit), 0)}` : "",
    units ? `לפי האינדיקטור: למכור את כל ${units} המניות${live ? "" : " (בפתיחה, Market או Limit)"}` : "",
    live ? "⚠️ נר פתוח: יכולה לחזור עד הסגירה. האישור ב-23:40." : "",
  ].filter(Boolean).join("\n");
}

// The nightly summary after the images: who, not the details again. Long lists are cut, with how many more.
export function summaryText({ date, scanned, buys, sells, near, link, status = [] }, esc, max = 15) {
  const list = (xs) => (xs.length ? xs.slice(0, max).map(esc).join(", ") + (xs.length > max ? ` ועוד ${xs.length - max}` : "") : "—");
  return [
    `<b>🔔 לוכד המניות · ${dayMonth(date)} · סיכום הסגירה</b>`,
    scanned ? `נסרקו ${scanned.toLocaleString("en-US")} מניות` : null,
    ...status.flatMap((t) => ["", t]),
    status.length ? "" : null,
    `▲ קנייה (${buys.length}): ${list(buys)}`,
    sells.length ? `▼ מכירה במניות שלך: ${list(sells)}` : null,
    `👀 קרוב לקנייה (${near.length}): ${list(near)}`,
    "",
    "הסדר לפי חשיבות: המניות שלך והמועמדות, תחומים עולים, ואז השוק הרחב לפי החוזק ב-3 חודשים.",
    "לבדוק לפני קנייה או מכירה:",
    link,
  ].filter((x) => x !== null).join("\n");
}
