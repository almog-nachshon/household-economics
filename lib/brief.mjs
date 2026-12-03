// The status before the US open (lib/brief-run.js), pure: what to do with each holding today (sell / keep / add) and
// the three best entries, by the indicator's rule (lib/catcher.mjs) and the site's status (lib/statuses.js), and the
// texts for Telegram and the daily email.
import { newYorkClock, NYSE_HOLIDAYS } from "./research-daily.mjs";

// 09:xx New York on NYSE trading days: the cron fires at 13:00 and 14:00 UTC and this says which is before the open.
export function briefWindow(now = new Date()) {
  const ny = newYorkClock(now);
  if (["Sat", "Sun"].includes(ny.weekday)) return { run: false, date: ny.date, reason: "weekend" };
  if (NYSE_HOLIDAYS.has(ny.date)) return { run: false, date: ny.date, reason: "NYSE holiday" };
  if (ny.hour !== 9) return { run: false, date: ny.date, reason: `New York hour is ${ny.hour}, the run is at 9` };
  return { run: true, date: ny.date, reason: "half an hour before the open" };
}

const LRM = "‎";
const n = (x, d = 2) => (x == null ? "—" : Number(x).toLocaleString("en-US", { maximumFractionDigits: d, minimumFractionDigits: d }));
const signed = (x) => `${LRM}${x > 0 ? "+" : ""}${x.toFixed(1)}%`;
const dm = (d) => (d ? d.split("-").reverse().slice(0, 2).join("/") : "");

export const CALLS = { sell: ["🔴", "למכור"], keep: ["🟡", "להשאיר"], buy: ["🟢", "לקנות עוד"] };
export const TIERS = {
  1: ["⭐⭐⭐", "איתות קנייה + מחקר 🟢"],
  2: ["⭐⭐", "מחקר 🟢, נכנסים רק אם פורצת"],
  3: ["⭐", "איתות קנייה בלבד, אין מחקר"],
};

// One holding. st: the indicator's state (null for a fund or a London listing, where the rule does not apply); status:
// the site's status; sells: the indicator's SELL signals standing now [{strong, live, close, exitBelow}]; pre: the
// pre-market price. A SELL of the indicator or a 🔴 status (a downtrend of the indicator
// included, lib/statuses.js) sells; a 🟢 status adds (it already needs the indicator's
// entry point); anything else is kept, with `warn` when it deserves a look: already in a downtrend, the pre-market
// price under the exit line, or no indicator data.
export function holdingCall({ st, status, sells = [], pre = null, gated = true, stale = false }) {
  const reasons = [];
  for (const s of sells) {
    reasons.push(s.live
      ? `האינדיקטור בלייב: ירדה ל-${n(s.close)}, מתחת לקו היציאה ${n(s.exitBelow)}`
      : `האינדיקטור: ${s.strong ? "מכירה חזקה" : "מכירה"}, סגירה ב-${n(s.close)} מתחת לשפל 20 הימים${s.strong ? " ומתחת לקו הצהוב" : ""}`);
  }
  if (status?.exit) {
    if (!sells.length) reasons.push(`${status.exit}${status.base === "buy" ? " (המחקר 🟢, האינדיקטור קודם)" : ""}`);
  } else if (status?.key === "sell") reasons.push(status.dup ? "כפילות עם קרנות הליבה" : "המחקר: 🔴 למכור");
  const exit = st?.dir === 1 ? st.exitBelow : null;
  if (reasons.length) return { call: "sell", reasons, warn: false, exit };

  const buy = status?.key === "buy";
  const hold = status?.timing?.join(" · ") ?? (status ? "המחקר 🟡 לחכות" : "אין מחקר");
  let warn = false;
  if (!gated) {
    reasons.push(buy ? "המחקר 🟢 (קרן: האינדיקטור לא חל עליה)" : `קרן: האינדיקטור לא חל עליה. לא מוסיפים: ${hold}`);
  } else if (!st) {
    warn = true;
    reasons.push("אין נתוני אינדיקטור למניה הזו");
  } else if (st.dir === 1) {
    if (buy) reasons.push("איתות קנייה של האינדיקטור והמחקר 🟢");
    else if (st.signal === "buy" && !stale) reasons.push(`איתות קנייה בסגירה האחרונה, אבל לא מוסיפים: ${hold}`);
    else reasons.push(`במגמת עלייה${st.entryDate ? ` מ-${dm(st.entryDate)}` : ""}, אין איתות חדש`);
    const price = pre ?? st.close;
    if (exit && price < exit) {
      warn = true;
      reasons.push(`המחיר עכשיו ${n(price)} מתחת לקו היציאה ${n(exit)}: סגירה שם היא איתות מכירה`);
    } else if (exit) reasons.push(`מוכרים בסגירה מתחת ל-${n(exit)} (${((100 * (price - exit)) / price).toFixed(1)}% מתחת למחיר)`);
  } else if (buy) {
    reasons.push("פריצה בלייב של האינדיקטור והמחקר 🟢");
  } else {
    warn = st.dir === -1;
    const back = `קנייה: סגירה מעל ${n(Math.max(st.trigger, st.ema200))}`;
    reasons.push(st.dir === -1 ? `במגמת ירידה: איתות המכירה של האינדיקטור כבר היה. לא להוסיף. ${back}` : `בלי מגמה. ${back}`);
  }
  return { call: buy ? "buy" : "keep", reasons, warn, exit };
}

// The best entries, best first. Each candidate: {symbol, ready (a BUY of the last scan, an idea to enter now or a live
// breakout), verdict (the research, null = none), blocked (why the site's timing says wait), score, rank (the scan's
// order), order}. Tier 1 = ready and researched 🟢; 2 = researched 🟢 and less than one ATR under its breakout; 3 = ready
// with no research. Within 1 and 2 by the research score, within 3 by the scan's order. Researched 🟡 / 🔴, blocked by
// timing, or a plan the price already left: not an entry.
export function rankEntries(list, max = 3) {
  return list
    .filter((c) => !c.blocked && c.order && (c.verdict === "buy" || (c.ready && !c.verdict)))
    .map((c) => ({ ...c, tier: !c.ready ? 2 : c.verdict === "buy" ? 1 : 3 }))
    .sort((a, b) => a.tier - b.tier || (a.tier === 3 ? 0 : (b.score ?? -9) - (a.score ?? -9)) || (a.rank ?? 999) - (b.rank ?? 999) || a.symbol.localeCompare(b.symbol))
    .slice(0, max);
}

// An index by the same rule: {name, dir, above (the EMA 200), pre (% now against the last close, null = no trade today)}.
export const marketText = (m) =>
  `${m.dir === 1 ? "📈" : m.dir === -1 ? "📉" : "➖"} ${m.name}: ${m.dir === 1 ? "מגמת עלייה" : m.dir === -1 ? "מגמת ירידה" : "בלי מגמה"}, ${m.above ? "מעל ממוצע 200" : "מתחת לממוצע 200"}${m.pre == null ? "" : ` · עכשיו ${signed(m.pre)}`}`;

// The shares the 1% risk rule allows, and the free cash when it does not cover them.
export function sizeText(e) {
  if (!e.order.shares) return "כמות: הסיכון במניה אחת גדול מ-1% מהחשבון";
  const need = `כמות לפי סיכון 1%: ${e.order.shares} מניות ≈ ${LRM}$${n(e.order.amount, 0)}`;
  return e.cash >= e.order.amount ? need : `${need} (מזומן פנוי: ${LRM}$${n(e.cash, 0)})`;
}

// [holdings message, entries message], HTML for Telegram. amounts: false leaves out units and dollars (the email, which
// goes through the cloud task).
export function briefTexts(b, esc, { amounts = true } = {}) {
  const row = (h) => {
    const price = h.pre != null ? ` · ${n(h.pre)} (${signed(h.preChange)})` : h.close != null ? ` · ${n(h.close)}` : "";
    const all = amounts && h.call === "sell" ? ` · למכור את כל ${h.units} המניות` : "";
    return `${h.warn ? "⚠️" : "•"} <b>${esc(h.symbol)}</b>${price}${all}\n${esc(h.reasons.join(". "))}`;
  };
  const group = (call) => {
    const rows = b.holdings.filter((h) => h.call === call);
    return ["", `<b>${CALLS[call][0]} ${CALLS[call][1]} (${rows.length})</b>`, ...(rows.length ? rows.map(row) : ["אין"])];
  };
  const first = [
    `<b>📋 סטטוס לפני הפתיחה · ${dm(b.date)}</b>`,
    ...b.market.map((m) => esc(marketText(m))),
    b.stale && `⚠️ הסריקה האחרונה מ-${dm(b.scanDate) || "—"}: האיתותים לא עדכניים`,
    ...group("sell"), ...group("keep"), ...group("buy"),
  ];
  const second = [
    `<b>🎯 ${b.entries.length ? `${b.entries.length} הכניסות הטובות היום, מהטובה לפחות טובה` : "אין היום כניסה שעומדת בכללים"}</b>`,
    ...b.entries.flatMap((e, i) => [
      "",
      `<b>${i + 1}. ${esc(e.symbol)}</b> ${TIERS[e.tier][0]} ${TIERS[e.tier][1]}`,
      [e.name !== e.symbol && e.name, e.theme, e.score != null && `ציון מחקר ${n(e.score)}`].filter(Boolean).map(esc).join(" · ") || null,
      e.ready ? `כניסה: Limit עד ${n(e.order.limit)} (מחיר ${n(e.price)})` : `כניסה: רק בפריצה מעל ${n(e.trigger)} (מחיר ${n(e.price)})`,
      `יעד (TP): ${n(e.order.tp)} · סטופ (SL): ${n(e.order.stop)} (${signed((100 * (e.order.stop - e.order.limit)) / e.order.limit)})`,
      amounts && sizeText(e),
    ]),
    b.blocked.length > 0 && "",
    ...b.blocked.map((x) => `⏳ לא היום: <b>${esc(x.symbol)}</b>, ${esc(x.blocked)}`),
    "",
    "נכנסים רק ביום האיתות או ביום שאחריו. היתרון של האינדיקטור קטן (כ-2 נקודות).",
    b.link,
  ];
  return [first, second].map((t) => t.filter((x) => typeof x === "string").join("\n"));
}

export const plainText = (html) => html.replace(/<[^>]+>/g, "").replaceAll("&lt;", "<").replaceAll("&gt;", ">").replaceAll("&amp;", "&");
