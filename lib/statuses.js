import { isMetal } from "@/lib/portfolio";
import { statusOf } from "@/lib/research";
import { duplicateOf, lookThrough, HEAVY, FUNDS } from "@/lib/overlap";

// One status per symbol, shown everywhere and the only thing that buys (the investments page, and the status before
// the open in lib/brief-run.js): the deep research with today's timing (lib/research.js), except that a fund repeating
// the core is a duplicate (never bought, sold when held), a stock already HEAVY% of the account, counting what the
// funds hold of it, gets no new money (lib/overlap.js), and, last, a stock (not a fund, a London listing or a metal) is
// bought only at an entry point of the TradingView indicator (`gate`, lib/catcher-picks.js entryGate). The indicator
// outranks the research on what is held: a held stock it says to be out of (`exit`, exitGate there) is "sell", with the
// reason in `exit` and the research's own status in `base`.
export const gated = (s) => !FUNDS[s] && !isMetal(s) && !/\.L$/.test(s);

export function statusesFor({ bySymbol, rows, total, research, signals, gate, exit = () => null }) {
  const lt = lookThrough(rows, total);
  const heldSet = new Set(rows.map((h) => h.symbol));
  const heavy = Object.values(lt)
    .filter((x) => x.pct >= HEAVY && x.direct > 0)
    .map((x) => ({ ...x, direct: (x.direct / total) * 100, via: (x.via / total) * 100 }));
  const statuses = {};
  for (const s of new Set([...Object.keys(bySymbol), ...heldSet])) {
    const st = statusOf(research[s], signals[s], bySymbol[s]?.price);
    const dup = duplicateOf(s);
    const hv = heavy.find((x) => x.symbol === s);
    statuses[s] = dup
      ? { ...st, research: st?.research ?? false, key: heldSet.has(s) ? "sell" : "dup", dup, base: st?.key, timing: null }
      : hv && st?.key === "buy"
        ? { ...st, key: "wait", timing: [...(st.timing ?? []), `כבר ${Math.round(hv.pct)}% מהחשבון בפועל, כולל מה שיש ממנה בתוך הקרנות: לא מוסיפים`] }
        : st;
    if (!gated(s)) continue;
    const out = heldSet.has(s) && !dup && exit(s);
    if (out) statuses[s] = { ...st, research: st?.research ?? false, key: "sell", base: st?.key, exit: out, timing: null };
    if (statuses[s]?.key !== "buy") continue;
    const block = gate(s);
    if (block) statuses[s] = { ...statuses[s], key: "wait", timing: [...(statuses[s].timing ?? []), block] };
  }
  return { statuses, lt, heldSet, heavy };
}
