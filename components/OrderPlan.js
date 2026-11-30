// How to enter one stock catcher BUY at today's price (lib/catcher.mjs orderPlan): the quantity by the 1% rule from the
// live IBKR account, a Limit price, the stop, and the shares spread over TP1-3, written the way the TradingView / IBKR
// order panel takes it (one buy order per target, each with its own take profit and the same stop loss).
const n = (x, d = 2) => (x == null ? "—" : Number(x).toLocaleString("en-US", { maximumFractionDigits: d, minimumFractionDigits: d }));

export default function OrderPlan({ order, price, held }) {
  if (held) return <span className="label">כבר מוחזקת</span>;
  if (!order) return <span className="label">{price ? `המחיר (${n(price)}) כבר לא בתוכנית: עבר את TP1 או ירד מתחת ל-SL` : "—"}</span>;
  if (!order.shares) return <span className="label">הסיכון למניה אחת גדול מ-1% מהחשבון או מהמזומן</span>;
  return (
    <details>
      <summary><b>{order.shares} מניות</b> ≈ ${n(order.amount, 0)}</summary>
      <ol style={{ margin: "6px 0", paddingInlineStart: 18 }}>
        <li>קנייה: <b>{order.shares}</b> מניות, הוראת Limit עד <b>{n(order.limit)}</b> (המחיר עכשיו {n(price)})</li>
        <li>סטופ לכל המניות: <b className="neg">{n(order.stop)}</b>. סיכון עד הסטופ ${n(order.risk, 0)} ({order.riskOfAccount.toFixed(1)}% מהחשבון)</li>
        <li>מכירה ביעדים:{" "}
          {order.legs.map((l, i) => (
            <span key={l.name}>{i ? " · " : ""}<b>{l.shares}</b> ב-<b className="pos">{n(l.tp)}</b> ({l.name})</span>
          ))}
        </li>
      </ol>
      <div className="label">
        בחלון ההזמנה של TradingView או אינטראקטיב: {order.legs.length === 1 ? "הוראה אחת" : `${order.legs.length} הוראות קנייה נפרדות`} מסוג Limit,
        לכל אחת Take profit משלה (לפי השורה למעלה) ואותו Stop loss ({n(order.stop)}). כשיעד מתמלא, הסטופ שלו מתבטל לבד.
      </div>
    </details>
  );
}
