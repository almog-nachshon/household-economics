// How to enter one stock catcher BUY at today's price (lib/catcher.mjs orderPlan): the quantity by the 1% rule from the
// IBKR account (refreshed every hour), the Limit price, and the shares spread over TP1-3, shown in the row; the order
// panel steps open below (one buy order per target, each with its own take profit and the same stop loss).
const n = (x, d = 2) => (x == null ? "—" : Number(x).toLocaleString("en-US", { maximumFractionDigits: d, minimumFractionDigits: d }));

export default function OrderPlan({ order, price, held }) {
  if (held) return <span className="label">כבר מוחזקת</span>;
  if (!order) return <span className="label">{price ? `המחיר (${n(price)}) כבר לא בתוכנית: עבר את TP1 או ירד מתחת ל-SL` : "—"}</span>;
  if (!order.shares) return <span className="label">אין מספיק מזומן למניה אחת, או שהסיכון למניה גדול מ-1% מהחשבון</span>;
  return (
    <div style={{ minWidth: 220 }}>
      <div><b>קנייה: {order.shares} מניות ב-{n(order.limit)}</b> <span className="label">(≈ ${n(order.amount, 0)})</span></div>
      <div className="label">
        מכירה:{" "}
        {order.legs.map((l, i) => (
          <span key={l.name}>{i ? " · " : ""}{l.shares} ב-<span className="pos">{n(l.tp)}</span></span>
        ))}
        {" "}· סטופ <span className="neg">{n(order.stop)}</span>
      </div>
      <details>
        <summary className="label">איך מזינים</summary>
        <ol style={{ margin: "6px 0", paddingInlineStart: 18 }}>
          {order.legs.map((l) => (
            <li key={l.name}>Limit ‏{n(order.limit)}, ‏Shares <b>{l.shares}</b>, ‏Take profit <b className="pos">{n(l.tp)}</b> ({l.name}), ‏Stop loss <b className="neg">{n(order.stop)}</b></li>
          ))}
        </ol>
        <div className="label">
          {order.legs.length === 1 ? "הוראת קנייה אחת" : `${order.legs.length} הוראות קנייה נפרדות`} בחלון ההזמנה של TradingView (לשונית Limit, ב-Take profit וב-Stop loss לבחור Price ולא ticks).
          כשיעד מתמלא, הסטופ שלו מתבטל לבד. סיכון עד הסטופ ${n(order.risk, 0)} ({order.riskOfAccount.toFixed(1)}% מהחשבון). המחיר עכשיו {n(price)}.
        </div>
      </details>
    </div>
  );
}
