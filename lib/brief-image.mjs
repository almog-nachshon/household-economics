// The day's status (lib/brief-run.js) as one PNG of tables for Telegram, where a text message cannot hold a table and
// Hebrew mixed with numbers lines up badly. Drawn as SVG and rasterized with resvg like the chart images
// (lib/chart-image.mjs): Hebrew cells right to left, numbers in their own columns, colored labels instead of emoji
// (the server's DejaVu font has no color emoji). Every column is aligned to its right edge.
import { Resvg } from "@resvg/resvg-js";
import { FONT_FILES } from "./chart-image.mjs";

const W = 1040;
const M = 22; // side margin
const ROW = 32;
const C = {
  bg: "#0b1220", panel: "#111a2c", line: "#1f2a40", head: "#7f8fa8", text: "#e6ecf5", dim: "#9fb0c8",
  green: "#00c48c", red: "#f23645", amber: "#f5a623", blue: "#2962ff", cyan: "#00b8d4", gray: "#5f6f87",
};
const HEB = /[֐-׿]/;
const esc = (s) => String(s).replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
const n = (x, d = 2) => (x == null ? "—" : Number(x).toLocaleString("en-US", { maximumFractionDigits: d, minimumFractionDigits: d }));
const pct = (x) => (x == null ? "—" : `${x > 0 ? "+" : ""}${x.toFixed(1)}%`);
const tone = (x) => (x == null ? C.dim : x >= 0 ? C.green : C.red);
const cut = (s, max) => (s && s.length > max ? `${s.slice(0, max - 1)}…` : s ?? "");
const dm = (d) => (d ? d.split("-").reverse().slice(0, 2).join("/") : "");

// Text whose right edge is at x: Hebrew right to left, anything else left to right.
function text(x, y, s, { color = C.text, size = 15, bold = false } = {}) {
  if (s == null || s === "") return "";
  const dir = HEB.test(s) ? ' direction="rtl"' : "";
  return `<text x="${x}" y="${y}" fill="${color}" font-size="${size}"${bold ? ' font-weight="bold"' : ""} text-anchor="end"${dir}>${esc(s)}</text>`;
}
// A colored label, its right edge at x.
function pill(x, y, s, color, w = 118) {
  return `<rect x="${x - w}" y="${y - 17}" width="${w}" height="23" rx="11" fill="${color}" fill-opacity="0.18" stroke="${color}" stroke-opacity="0.7"/>` +
    text(x - 10, y, s, { color, size: 13, bold: true });
}
const dot = (x, y, color) => `<circle cx="${x - 6}" cy="${y - 5}" r="6" fill="${color}"/>`;

// A table: cols [{title, w}] from right to left; rows of cells, each a string or a function (x, y) => svg.
function table(y, title, cols, rows, note) {
  const out = [text(W - M, y, title, { size: 19, bold: true })];
  y += 14;
  const h = ROW * (rows.length + 1) + 6;
  out.push(`<rect x="${M}" y="${y}" width="${W - 2 * M}" height="${h}" rx="8" fill="${C.panel}"/>`);
  let x = W - M - 12;
  const xs = cols.map((c) => {
    const at = x;
    x -= c.w;
    return at;
  });
  y += 22;
  cols.forEach((c, i) => out.push(text(xs[i], y, c.title, { color: C.head, size: 13, bold: true })));
  for (const r of rows) {
    out.push(`<line x1="${M + 8}" x2="${W - M - 8}" y1="${y + 10}" y2="${y + 10}" stroke="${C.line}"/>`);
    y += ROW;
    r.forEach((cell, i) => out.push(typeof cell === "function" ? cell(xs[i], y) : text(xs[i], y, cell)));
  }
  y += 18;
  if (note) {
    out.push(text(W - M, y + 4, note, { color: C.dim, size: 12 }));
    y += 18;
  }
  return { svg: out.join(""), y: y + 22 };
}

const CALL = { raise: ["להעלות סטופ", C.green], take: ["לממש רווח", C.green], sell: ["למכור", C.red], keep: ["להשאיר", C.amber], buy: ["לקנות עוד", C.cyan] };
const THEME = { now: ["לקנות עכשיו", C.green], near: ["מחקר חיובי, מחכה לפריצה", C.amber], watch: ["מעל ממוצע 200", C.blue], far: ["לא עכשיו", C.gray] };
const VERDICT = { buy: C.green, wait: C.amber, sell: C.red };
const HEADS = { morning: "סטטוס הבוקר", open: "סטטוס אחרי הפתיחה", email: "סטטוס לפני הפתיחה", night: "המצב למחר" };
const TIER = { 1: "איתות קנייה ומחקר חיובי", 2: "מחקר חיובי, מחכה לפריצה", 3: "איתות קנייה, אין מחקר" };
const LATIN = { "נאסד״ק 100": "Nasdaq 100" };

export function briefSvg(b, { slot = "morning" } = {}) {
  const out = [];
  let y = 40;
  const head = HEADS[slot] ?? HEADS.morning;
  out.push(text(W - M, y, head, { size: 24, bold: true }));
  out.push(text(W - M - 14 * head.length - 20, y, dm(b.date), { size: 20, color: C.dim }));
  // The market, a small table at the left: name, direction and today's change, each in its own text so Hebrew and
  // numbers do not mix.
  b.market.forEach((m, i) => {
    const yy = y - 10 + i * 24;
    const color = m.dir === 1 ? C.green : m.dir === -1 ? C.red : C.dim;
    out.push(text(M + 330, yy, LATIN[m.name] ?? m.name, { color: C.dim, size: 15, bold: true }));
    out.push(text(M + 200, yy, m.dir === 1 ? "מגמת עלייה" : m.dir === -1 ? "מגמת ירידה" : "בלי מגמה", { color, size: 15 }));
    out.push(text(M + 70, yy, m.pre == null ? "" : pct(m.pre), { color: tone(m.pre), size: 15, bold: true }));
  });
  y += 44;

  // 1. The holdings.
  const order = { raise: 0, take: 1, sell: 2, keep: 3, buy: 4 };
  const rows = [...b.holdings].sort((a, z) => order[a.call] - order[z.call]).map((h) => {
    const price = h.pre ?? h.close;
    const stop = h.sl ?? h.exit;
    const toExit = stop && price ? (100 * (stop - price)) / price : null;
    const toTp = h.tp && price ? (100 * (h.tp - price)) / price : null;
    const [label, color] = CALL[h.call];
    return [
      (x, yy) => text(x, yy, h.symbol, { bold: true }),
      (x, yy) => pill(x, yy, h.warn ? `${label} !` : label, h.warn ? C.amber : color),
      n(price),
      (x, yy) => text(x, yy, pct(h.preChange), { color: tone(h.preChange) }),
      stop ? n(stop) : "—",
      (x, yy) => text(x, yy, toExit == null ? "—" : pct(toExit), { color: toExit != null && toExit > -10 ? C.amber : C.dim }),
      h.tp ? n(h.tp) : "—",
      (x, yy) => text(x, yy, toTp == null ? "—" : toTp <= 0 ? "הגיעה" : pct(toTp), { color: toTp != null && toTp <= 0 ? C.green : C.dim }),
      (x, yy) => text(x, yy, h.profitPct == null ? "—" : pct(h.profitPct), { color: tone(h.profitPct) }),
    ];
  });
  const hold = table(y, `האחזקות שלי (${b.holdings.length})`, [
    { title: "נייר", w: 92 }, { title: "מה עושים", w: 140 }, { title: "מחיר", w: 92 }, { title: "היום", w: 80 }, { title: "סטופ / יציאה", w: 98 },
    { title: "עד היציאה", w: 98 }, { title: "יעד TP", w: 98 }, { title: "עד היעד", w: 90 }, { title: "רווח", w: 80 },
  ], rows, "סטופ: במניה שנקנתה אחרי איתות, הסטופ הנגרר (עולה בכל פעם שהמחיר עובר את ה-TP). אחרת קו היציאה: סגירה מתחתיו היא איתות מכירה. יעד בלי סטופ נגרר: מניות הלוכד מחוץ לתחומים, ושם מממשים");
  out.push(hold.svg);
  y = hold.y;

  // 2. The themes below target and their nearest entries.
  if (b.themes?.length) {
    const trows = b.themes.flatMap((t) => t.picks.slice(0, 2).map((p, i) => {
      const [label, color] = THEME[p.cls];
      return [
        i ? "" : (x, yy) => text(x, yy, t.name, { bold: true }),
        i ? "" : `${t.pct.toFixed(1)}% / ${t.target.toFixed(1)}%`,
        i ? "" : t.gapUsd ? `$${n(t.gapUsd, 0)}` : "—",
        (x, yy) => text(x, yy, p.symbol, { bold: true }),
        (x, yy) => pill(x, yy, label, color, 200),
        p.trigger && p.cls !== "now" && p.cls !== "far" ? n(p.trigger) : "—",
        p.to != null && p.cls !== "now" && p.cls !== "far" ? pct(p.to) : "—",
        (x, yy) => (p.verdict ? dot(x, yy, VERDICT[p.verdict]) + text(x - 18, yy, p.score != null ? n(p.score) : "") : text(x, yy, "אין", { color: C.dim })),
      ];
    }));
    const th = table(y, "תחומים להשלים, מהחסר ביותר", [
      { title: "תחום", w: 150 }, { title: "יש / יעד", w: 120 }, { title: "חסר", w: 80 }, { title: "נייר", w: 80 },
      { title: "מצב", w: 220 }, { title: "פריצה מעל", w: 100 }, { title: "עוד", w: 80 }, { title: "מחקר", w: 70 },
    ], trows, "בכל תחום: הכי קרובה לכניסה קודם. נכנסים רק בסטטוס ״לקנות עכשיו״ או בפריצה, עם התראה בלייב");
    out.push(th.svg);
    y = th.y;
  }

  // 3. The best entries.
  const erows = b.entries.map((e, i) => {
    const chase = e.ready && e.close && e.price > e.close * 1.02 ? `לא לרדוף: עלתה ${((100 * e.price) / e.close - 100).toFixed(1)}% מאז האיתות` : "";
    return [
      String(i + 1),
      (x, yy) => text(x, yy, e.symbol, { bold: true }),
      (x, yy) => (e.tier === 4 ? pill(x, yy, "הכי טוב שיש", C.gray, 100) : text(x, yy, `${"★".repeat(4 - e.tier)}`, { color: C.amber, size: 17 })),
      (x, yy) => text(x, yy, e.ready ? "קנייה עד" : "רק מעל", { color: C.dim, size: 13 }),
      (x, yy) => text(x, yy, n(e.ready ? e.order.limit : e.trigger), { bold: true }),
      n(e.price),
      (x, yy) => text(x, yy, n(e.order.stop), { color: C.red }),
      (x, yy) => text(x, yy, n(e.order.tp), { color: C.green }),
      e.order.shares ? `${e.order.shares} · $${n(e.order.amount, 0)}` : "—",
      (x, yy) => text(x, yy, cut(e.tier === 4 ? e.note : chase || TIER[e.tier], 40), { color: chase || e.tier === 4 ? C.amber : C.dim, size: 13 }),
    ];
  });
  const en = table(y, erows.length ? `הכניסות הטובות, מהטובה לפחות טובה (${erows.length})` : "אין היום כניסה שעומדת בכללים", [
    { title: "#", w: 26 }, { title: "נייר", w: 72 }, { title: "דירוג", w: 112 }, { title: "איך", w: 70 }, { title: "כניסה", w: 82 },
    { title: "מחיר", w: 80 }, { title: "SL", w: 80 }, { title: "TP", w: 80 }, { title: "כמות", w: 86 }, { title: "הערה", w: 280 },
  ], erows, "הכמות לפי סיכון של אחוז אחד מהחשבון. נכנסים רק ביום האיתות או ביום שאחריו, והיתרון של האינדיקטור קטן");
  out.push(en.svg);
  y = en.y;

  out.push(text(W - M, y - 4, slot === "morning" ? "המחירים: האחרונים, כולל המסחר המאוחר" : "המחירים: עכשיו", { color: C.dim, size: 12 }));
  const H = y + 8;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" font-family="DejaVu Sans, Arial, sans-serif"><rect width="${W}" height="${H}" fill="${C.bg}"/>${out.join("")}</svg>`;
}

export function briefPng(b, opts) {
  const font = FONT_FILES.length ? { loadSystemFonts: false, fontFiles: FONT_FILES, defaultFontFamily: "DejaVu Sans" } : { loadSystemFonts: true, defaultFontFamily: "DejaVu Sans" };
  return new Resvg(briefSvg(b, opts), { fitTo: { mode: "width", value: W * 1.5 }, font }).render().asPng();
}
