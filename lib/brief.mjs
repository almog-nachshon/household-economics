// The status before the US open (lib/brief-run.js), pure: what to do with each holding today (sell / keep / add) and
// the three best entries, by the indicator's rule (lib/catcher.mjs) and the site's status (lib/statuses.js), and the
// texts for Telegram and the daily email.
import { newYorkClock, NYSE_HOLIDAYS } from "./research-daily.mjs";
import { tpROf } from "./catcher.mjs";
import { tvLink } from "./catcher-message.mjs";

// Two messages a trading day: "morning" at 09:30 in Israel (the cron fires at 06:30 and 07:30 UTC, for summer and winter
// time), and "open" twenty minutes after the US open, 09:50 New York (13:50 and 14:50 UTC). Both only on NYSE trading
// days, by New York's date (at 09:30 in Israel it is 02:30 there, the same date).
export const SLOTS = { morning: "Asia/Jerusalem", open: "America/New_York" };
const hourIn = (now, timeZone) => Number(new Intl.DateTimeFormat("en-US", { timeZone, hour: "2-digit", hourCycle: "h23" }).format(now));

export function briefWindow(now = new Date(), slot = "open") {
  const ny = newYorkClock(now);
  if (["Sat", "Sun"].includes(ny.weekday)) return { run: false, slot, date: ny.date, reason: "weekend" };
  if (NYSE_HOLIDAYS.has(ny.date)) return { run: false, slot, date: ny.date, reason: "NYSE holiday" };
  const hour = hourIn(now, SLOTS[slot]);
  if (hour !== 9) return { run: false, slot, date: ny.date, reason: `${SLOTS[slot]} hour is ${hour}, the run is at 9` };
  return { run: true, slot, date: ny.date, reason: slot === "morning" ? "09:30 in Israel" : "twenty minutes after the open" };
}

const LRM = "‎";
const n = (x, d = 2) => (x == null ? "—" : Number(x).toLocaleString("en-US", { maximumFractionDigits: d, minimumFractionDigits: d }));
const signed = (x) => `${LRM}${x > 0 ? "+" : ""}${x.toFixed(1)}%`;
const dm = (d) => (d ? d.split("-").reverse().slice(0, 2).join("/") : "");

export const CALLS = { raise: ["🔼", "להעלות סטופ (עברה את ה-TP)"], take: ["💰", "לממש רווח (הגיע ל-TP)"], sell: ["🔴", "למכור"], keep: ["🟡", "להשאיר"], buy: ["🟢", "לקנות עוד"] };
export const TIERS = {
  1: ["⭐⭐⭐", "איתות קנייה + מחקר 🟢"],
  2: ["⭐⭐", "מחקר 🟢, נכנסים רק אם פורצת"],
  3: ["⭐", "איתות קנייה בלבד, אין מחקר"],
  4: ["⚪", "הכי טוב שיש, לא איתות מלא"],
};
const VERDICT = { buy: "🟢", wait: "🟡", sell: "🔴" };
const researchText = (verdict, score) => (verdict ? `מחקר ${VERDICT[verdict] ?? ""} ${score != null ? n(score) : ""}`.trim() : "אין מחקר");

// A candidate of a theme below its target, by the site's status and the indicator's state (st, null for a fund):
// now = 🟢 status, buy now; near = researched 🟢, waits for the breakout above the EMA 200; watch = above the EMA 200
// without a 🟢 research; far = under the EMA 200, or a fund that is not 🟢. `to`: % from the price to the breakout.
export function themeCall({ status, verdict = null, score = null, st = null }) {
  const above = Boolean(st && st.close > st.ema200);
  const to = st?.trigger && st.close ? (100 * (st.trigger - st.close)) / st.close : null;
  const cls = status?.key === "buy" ? "now" : verdict === "buy" && above ? "near" : above ? "watch" : "far";
  return { cls, to, trigger: st?.trigger ?? null, verdict, score, timing: status?.timing?.[0] ?? null };
}
const CLS = { now: 0, near: 1, watch: 2, far: 3 };
export const themeOrder = (a, b) => CLS[a.cls] - CLS[b.cls] || (b.score ?? -9) - (a.score ?? -9) || (a.to ?? 99) - (b.to ?? 99);

// The entries, filled up to `max` with the best of what there is when fewer pass every rule: each fallback is tier 4
// with `note`, why it is not a full signal. Fallbacks: ready signals the rules held back and theme candidates above
// the EMA 200, by the research score.
export function fillEntries(entries, fallback, max = 3) {
  const taken = new Set(entries.map((e) => e.symbol));
  const extra = fallback
    .filter((c) => c.order && !taken.has(c.symbol) && c.verdict !== "sell" && taken.add(c.symbol))
    .sort((a, b) => Number(b.ready) - Number(a.ready) || (b.score ?? -9) - (a.score ?? -9))
    .slice(0, Math.max(0, max - entries.length))
    .map((c) => ({ ...c, tier: 4 }));
  return [...entries, ...extra];
}

// The themes below target, for the messages: the gap and the best one or two candidates of each.
export function themeLines(b, esc, { amounts = true, picks = 2 } = {}) {
  if (!b.themes?.length) return [];
  const pickLine = (p) => {
    const at = p.trigger ? `פריצה מעל ${n(p.trigger)}${p.to != null ? ` (${signed(p.to)})` : ""}` : "";
    const what = {
      now: `🟢 <b>${esc(p.symbol)}</b>: לקנות עכשיו · ${researchText(p.verdict, p.score)}`,
      near: `🟡 <b>${esc(p.symbol)}</b>: מחקר 🟢, נכנסים רק ב${at}`,
      watch: `👀 <b>${esc(p.symbol)}</b>: מעל ממוצע 100, ${at} · ${researchText(p.verdict, p.score)}`,
      far: `⏳ <b>${esc(p.symbol)}</b>: ${p.trigger ? "מתחת לממוצע 100" : "לא עכשיו"} · ${researchText(p.verdict, p.score)}`,
    }[p.cls];
    return `   ${what}${p.cls !== "now" && p.timing ? ` · ${esc(p.timing)}` : ""}`;
  };
  return [
    "<b>🧩 תחומים להשלים, מהחסר ביותר</b>",
    ...b.themes.flatMap((t) => [
      `• <b>${esc(t.name)}</b>: ${t.pct.toFixed(1)}% מתוך ${t.target.toFixed(1)}%${amounts && t.gapUsd ? ` · חסר ≈ ${LRM}$${n(t.gapUsd, 0)}` : ""}`,
      ...t.picks.slice(0, picks).map(pickLine),
    ]),
  ];
}

// One line for "what to do today" about the themes.
function themeToday(b, esc) {
  if (!b.themes?.length) return null;
  const now = b.themes.flatMap((t) => t.picks.filter((p) => p.cls === "now").map((p) => `<b>${esc(p.symbol)}</b> (${esc(t.name)})`));
  if (now.length) return `🧩 להשלים עכשיו: ${now.join(", ")}`;
  const best = b.themes.map((t) => t.picks[0]).filter((p) => p && p.cls !== "far").sort(themeOrder)[0];
  return `🧩 חסר: ${b.themes.map((t) => esc(t.name)).join(", ")}. אין עכשיו כניסה${best ? `, הכי קרוב: <b>${esc(best.symbol)}</b>${best.trigger ? ` מעל ${n(best.trigger)}` : ""}` : ""}`;
}

// One holding. st: the indicator's state (null for a fund or a London listing, where the rule does not apply); status:
// the site's status; sells: the indicator's SELL signals standing now [{strong, live, close, exitBelow}]; pre: the
// pre-market price. A SELL of the indicator or a 🔴 status (a downtrend of the indicator
// included, lib/statuses.js) sells; a 🟢 status adds (it already needs the indicator's
// entry point); anything else is kept, with `warn` when it deserves a look: already in a downtrend, the pre-market
// price under the exit line, or no indicator data.
// trade: a stock bought from the stock catcher, outside the portfolio's themes, which follows the indicator's trade plan:
// once the price reaches the plan's TP (1.5R from the BUY of the current uptrend, the tested exit) it is "take".
// trail: the trailing stop of a holding bought from a signal (lib/trailing.mjs): under the stop = sell; passed the TP
// today = "raise" (move the SL and the TP up). trade without a matched purchase (a catcher stock outside the themes)
// keeps "take" at the indicator's TP.
export function holdingCall({ st, status, sells = [], pre = null, gated = true, stale = false, trade = false, trail = null }) {
  const reasons = [];
  for (const s of sells) {
    reasons.push(s.live
      ? `האינדיקטור בלייב: ירדה ל-${n(s.close)}, מתחת לקו היציאה ${n(s.exitBelow)}`
      : `האינדיקטור: ${s.strong ? "מכירה חזקה" : "מכירה"}, סגירה ב-${n(s.close)} מתחת לשפל 20 הימים${s.strong ? " ומתחת לקו הצהוב" : ""}`);
  }
  if (status?.exit) {
    if (!sells.length) reasons.push(`${status.exit}${status.base === "buy" ? " (המחקר 🟢, האינדיקטור קודם)" : ""}`);
  } else if (status?.key === "sell") reasons.push(status.dup ? "כפילות עם קרנות הליבה" : "המחקר: 🔴 למכור");
  if (trail?.hit) reasons.push(`המחיר ${n(pre ?? st?.close)} מתחת לסטופ ${trail.stage ? "הנגרר " : ""}${n(trail.sl)}`);
  const exit = st?.dir === 1 ? st.exitBelow : null;
  const sl = trail?.sl ?? null;
  const tp = trail?.tp ?? (!trail && trade && st?.dir === 1 && st.entry > st.stop ? st.entry + tpROf(st.entryDate) * (st.entry - st.stop) : null);
  if (reasons.length) return { call: "sell", reasons, warn: false, exit, sl, tp };
  if (!trail && tp && (pre ?? st.close) >= tp) {
    return { call: "take", warn: false, exit, tp, sl, reasons: [`הגיעה ליעד: TP ${n(tp)}, ‏${tpROf(st.entryDate)}R מהכניסה של האינדיקטור ב-${n(st.entry)}${st.entryDate ? ` (${dm(st.entryDate)})` : ""} עם סטופ ${n(st.stop)}. לפי התוכנית שנבדקה: לממש`] };
  }
  const from = trail && `קנייה ב-${n(trail.entry)}${trail.signalDate ? ` אחרי האיתות מ-${dm(trail.signalDate)}` : ""}`;
  if (trail?.raised) {
    return { call: "raise", warn: false, exit, sl, tp, reasons: [
      `עברה את ה-TP (${from}, R = ${n(trail.r)}): להעלות את הסטופ ${n(trail.prevSl)} ← ${n(sl)} (נועל ${signed(trail.lockedPct)}) ואת ה-TP ל-${n(tp)}`,
    ] };
  }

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
    if (tp && !trail) reasons.push(`יעד (TP) ${n(tp)}, עוד ${(((tp - price) / price) * 100).toFixed(1)}%`);
  } else if (buy) {
    reasons.push("פריצה בלייב של האינדיקטור והמחקר 🟢");
  } else {
    warn = st.dir === -1;
    const back = `קנייה: סגירה מעל ${n(Math.max(st.trigger, st.ema200))}`;
    reasons.push(st.dir === -1 ? `במגמת ירידה: איתות המכירה של האינדיקטור כבר היה. לא להוסיף. ${back}` : `בלי מגמה. ${back}`);
  }
  if (trail) {
    const price = pre ?? st?.close;
    reasons.push(`${trail.stage ? `סטופ נגרר ${n(sl)} (נועל ${signed(trail.lockedPct)})` : `סטופ ${n(sl)}`} · TP ${n(tp)}${price ? `, עוד ${signed((100 * (tp - price)) / price)}` : ""} (${from})`);
  }
  return { call: buy ? "buy" : "keep", reasons, warn, exit, sl, tp };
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
  `${m.dir === 1 ? "📈" : m.dir === -1 ? "📉" : "➖"} ${m.name}: ${m.dir === 1 ? "מגמת עלייה" : m.dir === -1 ? "מגמת ירידה" : "בלי מגמה"}, ${m.above ? "מעל ממוצע 100" : "מתחת לממוצע 100"}${m.pre == null ? "" : ` · עכשיו ${signed(m.pre)}`}`;

// The shares the 1% risk rule allows, and the free cash when it does not cover them.
export function sizeText(e) {
  if (!e.order.shares) return "כמות: הסיכון במניה אחת גדול מ-1% מהחשבון";
  const need = `כמות לפי סיכון 1%: ${e.order.shares} מניות ≈ ${LRM}$${n(e.order.amount, 0)}`;
  return e.cash >= e.order.amount ? need : `${need} (מזומן פנוי: ${LRM}$${n(e.cash, 0)})`;
}

const NEAR_EXIT = 10; // a holding this many % or less above its exit line is named in "to watch"
const HEAD = { morning: "☀️ סטטוס הבוקר", open: "⏱️ 20 דקות אחרי הפתיחה", email: "📋 סטטוס לפני הפתיחה" };

// "What to do today", the head of every status message and the caption of the status image: take profit, sell,
// the entries, the themes, what to watch and the week's reports.
export function briefToday(b, esc, { amounts = true } = {}) {
  const priceNow = (h) => h.pre ?? h.close;
  const gap = (h) => (h.exit && priceNow(h) ? (100 * (priceNow(h) - h.exit)) / priceNow(h) : null);
  const sells = b.holdings.filter((h) => h.call === "sell");
  const takes = b.holdings.filter((h) => h.call === "take");
  const raises = b.holdings.filter((h) => h.call === "raise");
  const watch = b.holdings.filter((h) => !["sell", "raise", "take"].includes(h.call) && (h.warn || (gap(h) != null && gap(h) < NEAR_EXIT)));
  const reports = b.holdings.filter((h) => h.earnDays != null && h.earnDays >= 0 && h.earnDays <= 7);
  return [
    "<b>📌 מה עושים היום</b>",
    raises.length > 0 && `🔼 להעלות סטופ: ${raises.map((h) => `<b>${esc(h.symbol)}</b> SL ${n(h.sl)} · TP ${n(h.tp)}`).join(", ")}`,
    takes.length > 0 && `💰 לממש רווח (הגיעו ל-TP): ${takes.map((h) => `<b>${esc(h.symbol)}</b>${amounts && h.units ? ` (${h.units} מניות)` : ""}`).join(", ")}`,
    sells.length ? `🔴 למכור: ${sells.map((h) => `<b>${esc(h.symbol)}</b>${amounts && h.units ? ` (${h.units} מניות)` : ""}`).join(", ")}` : "✅ אין אחזקה למכירה",
    b.entries.length
      ? `🎯 כניסות: ${b.entries.map((e, i) => `${i + 1}. ${e.tier === 4 ? "⚪" : ""}<b>${esc(e.symbol)}</b> ${e.ready ? `עד ${n(e.order.limit)}` : `רק מעל ${n(e.trigger)}`}`).join(" · ")}`
      : "🎯 אין היום כניסה שעומדת בכללים",
    themeToday(b, esc),
    watch.length > 0 && `👁️ לשים עין: ${watch.map((h) => `${esc(h.symbol)} (${h.warn ? "⚠️" : `${gap(h).toFixed(1)}% מעל קו היציאה ${n(h.exit)}`})`).join(", ")}`,
    reports.length > 0 && `📅 דוח רבעוני השבוע: ${reports.map((h) => `${esc(h.symbol)} (${h.earnDays === 0 ? "היום" : h.earnDays === 1 ? "מחר" : `בעוד ${h.earnDays} ימים`})`).join(", ")}`,
  ];
}

// The day's status as one message, HTML for Telegram: what to do today first (sell, enter, watch, reports), then the
// market, each holding and the entries. slot: morning / open / email. amounts: false leaves out units and dollars (the
// email, which goes through the cloud task). compact: the holdings that stay in one line each, when the message is long.
export function briefText(b, esc, { slot = "morning", amounts = true, compact = false } = {}) {
  const price = (h) => (h.pre != null ? ` · ${n(h.pre)} (${signed(h.preChange)})` : h.close != null ? ` · ${n(h.close)}` : "");
  const today = briefToday(b, esc, { amounts });
  const row = (h) => {
    const all = amounts && ["sell", "take"].includes(h.call) ? ` · למכור את כל ${h.units} המניות` : "";
    if (compact && !["sell", "raise", "take"].includes(h.call) && !h.warn) return `• <b>${esc(h.symbol)}</b>${price(h)}${h.exit ? ` · יציאה ${n(h.exit)}` : ""}${h.sl ? ` · SL ${n(h.sl)} · TP ${n(h.tp)}` : ""}`;
    return `${h.warn ? "⚠️" : "•"} <b>${esc(h.symbol)}</b>${price(h)}${all}\n${esc(h.reasons.join(". "))}`;
  };
  const group = (call) => {
    const rows = b.holdings.filter((h) => h.call === call);
    return rows.length ? ["", `<b>${CALLS[call][0]} ${CALLS[call][1]} (${rows.length})</b>`, ...rows.map(row)] : [];
  };
  const chase = (e) => (e.ready && e.close && e.price > e.close * 1.02 ? ` · כבר ${signed((100 * e.price) / e.close - 100)} מעל מחיר האיתות, לא לרדוף` : "");
  const entries = b.entries.flatMap((e, i) => [
    "",
    `<b>${i + 1}. ${tvLink(e.symbol, esc)}</b> ${TIERS[e.tier][0]} ${TIERS[e.tier][1]}`,
    [e.name !== e.symbol && e.name, e.theme, e.score != null && `ציון מחקר ${n(e.score)}`].filter(Boolean).map(esc).join(" · ") || null,
    e.tier === 4 && e.note && `למה לא איתות מלא: ${esc(e.note)}`,
    (e.ready ? `כניסה: Limit עד ${n(e.order.limit)} (מחיר ${n(e.price)})` : `כניסה: רק בפריצה מעל ${n(e.trigger)} (מחיר ${n(e.price)})`) + chase(e),
    `יעד (TP): ${n(e.order.tp)} · סטופ (SL): ${n(e.order.stop)} (${signed((100 * (e.order.stop - e.order.limit)) / e.order.limit)})`,
    amounts && sizeText(e),
  ]);
  const lines = [
    `<b>${HEAD[slot] ?? HEAD.morning} · ${dm(b.date)}</b>`,
    ...today,
    "",
    "<b>🌐 השוק</b>",
    ...b.market.map((m) => esc(marketText(m))),
    b.stale && `⚠️ הסריקה האחרונה מ-${dm(b.scanDate) || "—"}: האיתותים לא עדכניים`,
    ...group("raise"), ...group("take"), ...group("sell"), ...group("keep"), ...group("buy"),
    ...(b.themes?.length ? ["", ...themeLines(b, esc, { amounts })] : []),
    "",
    `<b>🎯 ${b.entries.length ? `${b.entries.length} הכניסות הטובות, מהטובה לפחות טובה` : "אין כניסה שעומדת בכללים"}</b>`,
    b.entries.some((e) => e.tier === 4) && "אין מספיק איתותים מלאים היום: ⚪ = הכי טוב שיש, עם הסיבה.",
    ...entries,
    b.blocked.length > 0 && "",
    ...b.blocked.map((x) => `⏳ לא היום: <b>${esc(x.symbol)}</b>, ${esc(x.blocked)}`),
    "",
    slot === "morning" ? "המחירים: האחרונים, כולל המסחר המאוחר. מחקר הבוקר רץ ב-10:00, ועדכון נוסף מגיע כ-20 דקות אחרי הפתיחה." : slot === "open" ? "המחירים: עכשיו, 20 דקות אחרי הפתיחה. מכאן ממשיכות רק התראות בלייב על מכירה או כניסה חדשה." : null,
    "נכנסים רק ביום האיתות או ביום שאחריו. היתרון של האינדיקטור קטן (כ-2 נקודות).",
  ];
  return lines.filter((x) => typeof x === "string").join("\n");
}

// A long text in pieces Telegram accepts (4096 characters), cut between paragraphs.
export function chunks(text, max = 4000) {
  const out = [];
  for (const part of text.split("\n\n")) {
    const last = out.length - 1;
    if (last >= 0 && out[last].length + part.length + 2 <= max) out[last] += `\n\n${part}`;
    else out.push(part.slice(0, max));
  }
  return out;
}

// The nightly summary of the stock catcher (lib/catcher-run.js) carries the same status, shorter: the three best entries
// numbered, and the holdings by call (why only for a sell, the exit line for a keep).
export function nightTexts(b, esc) {
  const top = [
    `<b>🎯 ${b.entries.length ? `${b.entries.length} הכי טובות למחר` : "אין כניסה שעומדת בכללים"}</b>`,
    ...b.entries.flatMap((e, i) => [
      `<b>${i + 1}. ${tvLink(e.symbol, esc)}</b> ${TIERS[e.tier][0]} ${TIERS[e.tier][1]}${e.theme ? ` · ${esc(e.theme)}` : ""}${e.tier === 4 && e.note ? ` (${esc(e.note)})` : ""}`,
      `${e.ready ? `כניסה עד ${n(e.order.limit)}` : `רק בפריצה מעל ${n(e.trigger)}`} · SL ${n(e.order.stop)} (${signed((100 * (e.order.stop - e.order.limit)) / e.order.limit)}) · TP ${n(e.order.tp)}`,
    ]),
  ];
  const rows = (call) => b.holdings.filter((h) => h.call === call);
  const mark = (h) => `${h.warn ? "⚠️" : ""}${esc(h.symbol)}`;
  const take = rows("take");
  const raise = rows("raise");
  const sell = rows("sell");
  const keep = rows("keep");
  const buy = rows("buy");
  const held = [
    "<b>💼 האחזקות שלך</b>",
    ...raise.map((h) => `${CALLS.raise[0]} <b>${esc(h.symbol)}</b>: ${esc(h.reasons.join(". "))}`),
    ...take.map((h) => `${CALLS.take[0]} <b>${esc(h.symbol)}</b>: ${esc(h.reasons.join(". "))}`),
    `${CALLS.sell[0]} ${CALLS.sell[1]} (${sell.length})${sell.length ? "" : ": אין"}`,
    ...sell.map((h) => `• <b>${esc(h.symbol)}</b>: ${esc(h.reasons.join(". "))}`),
    keep.length > 0 && `${CALLS.keep[0]} ${CALLS.keep[1]} (${keep.length}): ${keep.map((h) => (h.exit ? `${mark(h)} (יציאה ${n(h.exit)})` : mark(h))).join(", ")}`,
    buy.length > 0 && `${CALLS.buy[0]} ${CALLS.buy[1]} (${buy.length}): ${buy.map(mark).join(", ")}`,
    b.stale && "⚠️ הסריקה לא עדכנית",
  ];
  return [themeLines(b, esc, { picks: 1 }), top, held].filter((t) => t.length).map((t) => t.filter((x) => typeof x === "string").join("\n"));
}

export const plainText = (html) => html.replace(/<[^>]+>/g, "").replaceAll("&lt;", "<").replaceAll("&gt;", ">").replaceAll("&amp;", "&");
