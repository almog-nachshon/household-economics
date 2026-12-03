// The TradingView indicator (research/household-signals.pine) drawn over a Lightweight Charts candle series, in the same
// colors: the shading and the trail (turquoise in a rise, pink in a fall), the plan of each BUY (Entry, SL, TP), the
// dashed swing levels, and the BUY / SELL tags. ind: the `indicator` of /api/chart, its indexes are those of `bars`.
export const INK = { up: "#00b8d4", down: "#ff4fa3", trend: "#e6b800", green: "#00c48c", red: "#f23645", blue: "#2962ff", strong: "#ff1744" };
export const FUTURE = 14; // empty candles on the right, where an open plan extends

const price = (p) => p.toFixed(p >= 1 ? 2 : 4);

function tag(ctx, text, x, y, fill, { color = "#fff", align = "center" } = {}) {
  ctx.font = "bold 11px Inter, system-ui, sans-serif";
  const w = ctx.measureText(text).width + 12;
  const left = align === "center" ? x - w / 2 : align === "right" ? x - w : x;
  ctx.fillStyle = fill;
  ctx.beginPath();
  ctx.roundRect(left, y - 9, w, 18, 4);
  ctx.fill();
  ctx.fillStyle = color;
  ctx.direction = "rtl";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(text, left + w / 2, y + 0.5);
}

export function indicatorLayer(bars, ind) {
  let chart;
  let series;
  const last = bars.length - 1;
  const paint = (draw) => ({ renderer: () => ({ draw: (target) => target.useMediaCoordinateSpace(({ context, mediaSize }) => {
    const x = (i) => chart.timeScale().logicalToCoordinate(i);
    const y = (p) => series.priceToCoordinate(p);
    context.save();
    draw(context, x, y, mediaSize);
    context.restore();
  }) }) });

  const back = { zOrder: () => "bottom", ...paint((ctx, x, y) => {
    for (let i = 1; i <= last; i++) {
      if (ind.trail[i] == null || ind.trail[i - 1] == null || ind.dir[i] !== ind.dir[i - 1]) continue;
      const [x0, x1] = [x(i - 1), x(i)];
      ctx.fillStyle = `${ind.dir[i] === 1 ? INK.up : INK.down}26`;
      ctx.beginPath();
      ctx.moveTo(x0, y(bars[i - 1].close));
      ctx.lineTo(x1, y(bars[i].close));
      ctx.lineTo(x1, y(ind.trail[i]));
      ctx.lineTo(x0, y(ind.trail[i - 1]));
      ctx.fill();
    }
    for (const p of ind.plans) {
      const [x0, x1] = [x(p.i), x(p.end ?? last + FUTURE - 2)];
      const [tp, entry, stop] = [y(p.tp), y(p.entry), y(p.stop)];
      ctx.fillStyle = `${INK.green}24`;
      ctx.fillRect(x0, tp, x1 - x0, entry - tp);
      ctx.fillStyle = `${INK.red}24`;
      ctx.fillRect(x0, entry, x1 - x0, stop - entry);
    }
  }) };

  const front = { zOrder: () => "top", ...paint((ctx, x, y, size) => {
    ctx.lineWidth = 2;
    for (let i = 1; i <= last; i++) {
      if (ind.trail[i] == null || ind.trail[i - 1] == null || ind.dir[i] !== ind.dir[i - 1]) continue;
      ctx.strokeStyle = ind.dir[i] === 1 ? INK.up : INK.down;
      ctx.beginPath();
      ctx.moveTo(x(i - 1), y(ind.trail[i - 1]));
      ctx.lineTo(x(i), y(ind.trail[i]));
      ctx.stroke();
    }
    ctx.lineWidth = 1;
    ctx.setLineDash([5, 4]);
    for (const [levels, color] of [[ind.levels.high, INK.down], [ind.levels.low, INK.up]]) {
      for (const l of levels) {
        ctx.strokeStyle = `${color}99`;
        ctx.beginPath();
        ctx.moveTo(x(l.i), y(l.price));
        ctx.lineTo(size.width, y(l.price));
        ctx.stroke();
      }
    }
    for (const p of ind.plans) {
      const [x0, x1] = [x(p.i), x(p.end ?? last + FUTURE - 2)];
      for (const [value, color] of [[p.tp, INK.green], [p.entry, INK.blue], [p.stop, INK.red]]) {
        ctx.strokeStyle = color;
        ctx.beginPath();
        ctx.moveTo(x0, y(value));
        ctx.lineTo(x1, y(value));
        ctx.stroke();
      }
    }
    ctx.setLineDash([]);
    const open = ind.plans.find((p) => p.end == null);
    if (open) {
      const right = Math.min(x(last + FUTURE - 2), size.width);
      for (const [value, color, name] of [[open.tp, INK.green, "TP"], [open.entry, INK.blue, "כניסה"], [open.stop, INK.red, "SL"]]) {
        tag(ctx, `${name} ${price(value)}`, right, y(value), color, { align: "right" });
      }
    }
    for (const f of ind.flips) {
      const buy = f.kind === "buy";
      tag(ctx, `${buy ? "▲ קנייה" : f.kind === "strongSell" ? "▼ מכירה חזקה" : "▼ מכירה"} ${price(f.price)}`, x(f.i), buy ? y(bars[f.i].low) + 18 : y(bars[f.i].high) - 18,
        buy ? INK.up : f.kind === "strongSell" ? INK.strong : INK.down, { color: buy ? "#0b1220" : "#fff" });
    }
  }) };

  return {
    attached: (p) => { chart = p.chart; series = p.series; },
    paneViews: () => [back, front],
    updateAllViews: () => {},
    // The price scale makes room for the trail and the plans in view, not only for the candles.
    autoscaleInfo: (from, to) => {
      const values = [];
      for (let i = Math.max(0, Math.floor(from)); i <= Math.min(last, Math.ceil(to)); i++) if (ind.trail[i] != null) values.push(ind.trail[i]);
      for (const p of ind.plans) if (p.i <= to && (p.end ?? last) >= from) values.push(p.tp, p.stop);
      return values.length ? { priceRange: { minValue: Math.min(...values), maxValue: Math.max(...values) } } : null;
    },
  };
}
