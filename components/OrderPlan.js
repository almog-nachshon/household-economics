// How to enter one stock catcher BUY at today's price (lib/catcher.mjs orderPlan): the quantity by the 1% rule from the
// IBKR account (refreshed every hour), the Limit price, and one bracket order with one take profit (1.5R) and the stop
// loss, which is what IBKR through TradingView takes; the order panel steps open below.
const n = (x, d = 2) => (x == null ? "—" : Number(x).toLocaleString("en-US", { maximumFractionDigits: d, minimumFractionDigits: d }));

export default function OrderPlan({ order, price, held }) {
  if (held) return <span className="label">כבר מוחזקת</span>;
  if (!order) return <span className="label">{price ? `המחיר (${n(price)}) כבר לא בתוכנית: הגיע ל-TP או ירד מתחת ל-SL` : "—"}</span>;
  if (!order.shares) return <span className="label">אין מספיק מזומן למניה אחת, או שהסיכון למניה גדול מ-1% מהחשבון</span>;
  return (
    <div style={{ minWidth: 220 }}>
      <div><b>קנייה: {order.shares} מניות ב-{n(order.limit)}</b> <span className="label">(≈ ${n(order.amount, 0)})</span></div>
      <div className="label">
        TP <span className="pos">{n(order.tp)}</span> (רווח ≈ ${n(order.gain, 0)}) · סטופ <span className="neg">{n(order.stop)}</span> (סיכון ${n(order.risk, 0)})
      </div>
      <details>
        <summary className="label">איך מזינים</summary>
        <div style={{ margin: "6px 0" }}>
          הוראת קנייה אחת: Limit ‏{n(order.limit)}, ‏Shares <b>{order.shares}</b>, ‏Take profit <b className="pos">{n(order.tp)}</b>, ‏Stop loss <b className="neg">{n(order.stop)}</b>
        </div>
        <div className="label">
          בחלון ההזמנה של TradingView (לשונית Limit, ב-Take profit וב-Stop loss לבחור Price ולא ticks). כשאחד מהם מתמלא, השני מתבטל לבד.
          סיכון עד הסטופ ${n(order.risk, 0)} ({order.riskOfAccount.toFixed(1)}% מהחשבון). המחיר עכשיו {n(price)}.
        </div>
      </details>
    </div>
  );
}
