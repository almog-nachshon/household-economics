// What reaches Telegram, so that it stays quiet: only something new, and only two kinds: a SELL of a holding, or a new
// BUY that matters. Everything else is on the site. Pure functions.

const BUY = new Set(["buy", "live"]);

// The symbols whose last signal of the past days was a BUY, and those whose last one was a SELL: the same signal again is
// not news, while a SELL after a BUY is. A SELL counts only once Telegram has really got it (notifiedAt), so a message
// that failed is tried again; with `notified` so does a BUY. rows: CatcherSignal of BUY and SELL kinds, oldest first.
export function repeats(rows, { notified = false } = {}) {
  const last = new Map();
  for (const r of rows) {
    const buy = BUY.has(r.kind);
    if (r.notifiedAt || (buy && !notified)) last.set(r.symbol, buy ? "buy" : "sell");
    else if (last.get(r.symbol) !== (buy ? "buy" : "sell")) last.delete(r.symbol);
  }
  const of = (kind) => new Set([...last].filter(([, k]) => k === kind).map(([s]) => s));
  return { buys: of("buy"), sells: of("sell") };
}

// A BUY worth a message: researched as a buy, or (with no research yet) held, a site candidate, a theme stock or a
// researched idea. The wider market stays on the site until it is researched.
export const worthTelegram = (h, verdict) =>
  verdict === "buy" || (!verdict && Boolean(h.held || h.candidate || h.theme || h.idea));
