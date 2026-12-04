import { InvestmentAllocation, InvestmentComparison } from "@/components/InvestmentSynthesis";
import { portfolio } from "@/lib/holdings";
import { db } from "@/lib/db";
import styles from "@/components/InvestmentSynthesis.module.css";
import KoyfinResearch from "@/components/KoyfinResearch";
import PriceChart from "@/components/PriceChart";
import InvestDisclosure from "@/components/InvestDisclosure";
import IntradayResearch from "@/components/IntradayResearch";
import { validateOpportunityReport } from "@/lib/opportunity-report.mjs";
import { yahooSymbol } from "@/lib/market-opportunity-data.mjs";
import { STATUS, WEIGHTS } from "@/lib/research";
import { compareResearch } from "@/lib/research-synthesis.mjs";

export const metadata = { title: "מחקר שוק והחלטות בתיק" };

export const dynamic = "force-dynamic";

const marketKey = (row) => `${row.exchange}:${row.symbol}`;
const supported = (row) => /^(XNAS|XNYS|XASE|NASDAQ|NYSE|AMEX)$/i.test(row.exchange);
const dateLabel = (date) => date.toLocaleDateString("he-IL", { timeZone: "Asia/Jerusalem" });

function parseResearch(value, fallback) {
  try {
    return JSON.parse(value) ?? fallback;
  } catch {
    return fallback;
  }
}

function ChatGptResearch({ rows, claudeBySymbol, opportunities }) {
  return <section className="card" aria-labelledby="chatgpt-research" id="chatgpt">
    <h2 id="chatgpt-research">מחקר ChatGPT</h2>
    {opportunities && <p><a href={`/invest/opportunities?run=${opportunities.id}`}>דוח גילוי ההזדמנויות · {dateLabel(opportunities.asOf)}</a> · {opportunities.reportCount} ניירות נחקרו</p>}
    {rows.length === 0 && <p className="label">תוצאות סקירת התיק יופיעו כאן לאחר שמירת המחקר הראשון.</p>}
    {rows.map((row) => {
      const claude = claudeBySymbol[row.symbol];
      const reasons = parseResearch(row.reasons, []);
      const notes = parseResearch(row.components, {});
      const sources = parseResearch(row.sources, []);
      return <details className={styles.reason} key={row.symbol}>
        <summary><bdi>{row.symbol}</bdi> · {STATUS[row.verdict]?.[1]} · <bdi>{row.score.toFixed(2)}</bdi> · {dateLabel(row.asOf)}</summary>
        {claude && <p className="label">Claude · {STATUS[claude.verdict]?.[1]} · <bdi>{claude.score.toFixed(2)}</bdi> · {dateLabel(claude.asOf)}</p>}
        <p>{row.summary}</p>
        {reasons.length > 0 && <ul>{reasons.map((reason, index) => <li key={index}>{reason}</li>)}</ul>}
        <dl>{WEIGHTS.map(([key, name]) => notes[key]?.note_he && <div key={key}>
          <dt>{name} · <bdi>{notes[key].score}</bdi></dt>
          <dd>{notes[key].note_he}</dd>
        </div>)}</dl>
        {sources.length > 0 && <ul>{sources.map((source, index) => <li key={index}>
          {/^https?:\/\//i.test(source.url) ? <a href={source.url} target="_blank" rel="noreferrer">{source.name}</a> : source.name}
          {source.date && <> · <bdi>{source.date}</bdi></>}{source.note_he && <> · {source.note_he}</>}
        </li>)}</ul>}
      </details>;
    })}
  </section>;
}

export default async function InvestmentResearch({ searchParams }) {
  const [folio, pair, chatgptOpportunities, saved] = await Promise.all([
    portfolio(),
    db.$transaction([
      db.research.findMany(),
      db.researchGpt.findMany({ orderBy: [{ asOf: "desc" }, { symbol: "asc" }] }),
      db.researchSynthesis.findMany(),
    ]),
    db.opportunityResearch.findFirst({
      where: { payload: { contains: '"researchProvider":"ChatGPT"' } },
      orderBy: [{ asOf: "desc" }, { importedAt: "desc" }],
      select: { id: true, asOf: true, reportCount: true },
    }),
    db.opportunityReport.findFirst({ orderBy: [{ researchDate: "desc" }, { createdAt: "desc" }], select: { payload: true } }),
  ]);
  const [claude, chatgpt, syntheses] = pair;
  const claudeBySymbol = Object.fromEntries(claude.map((row) => [row.symbol, row]));
  const gptBySymbol = Object.fromEntries(chatgpt.map((row) => [row.symbol, row]));
  const synthesesBySymbol = Object.fromEntries(syntheses.map((row) => [row.symbol, row]));
  const symbols = [...new Set([...claude.map((r) => r.symbol), ...chatgpt.map((r) => r.symbol)])].sort();
  const states = { pending: "ממתין לסינתזה", disagreement: "פער בבדיקה", stale: "אחד המחקרים דורש רענון", single: "מחקר ממקור אחד" };
  const parsed = saved && JSON.parse(saved.payload);
  const latest = validateOpportunityReport(parsed).ok ? parsed : null;
  const selected = latest?.candidates.find((row) => supported(row) && marketKey(row) === searchParams?.chart);
  return (
    <div className={styles.researchPage}>
      <header className={styles.researchHero}>
        <a className={styles.back} href="/invest">חזרה להשקעות ←</a>
        <a className={styles.back} href="/invest/opportunities">גילוי הזדמנויות מרחבי השוק</a>
        <h1>מחקר וגרפים</h1>
        {latest && <p className={styles.kicker}>מחקר אחרון · <bdi>{latest.researchDate}</bdi></p>}
      </header>
      <IntradayResearch />
      <section className="card" id="research-crosscheck">
        <h2>הצלבת ChatGPT ו־Claude</h2>
        <p className="label">מסקנה מוצלבת מוצגת כאשר Claude סיים לבדוק את שתי גרסאות המחקר המופיעות בשורה.</p>
        <div style={{ overflowX: "auto" }}>
          <table>
            <thead><tr><th scope="col">נייר</th><th scope="col">ChatGPT</th><th scope="col">Claude</th><th scope="col">מסקנה מוצלבת</th></tr></thead>
            <tbody>{symbols.map((symbol) => {
              const c = claudeBySymbol[symbol], g = gptBySymbol[symbol];
              const cross = compareResearch(c, g, synthesesBySymbol[symbol]);
              const describe = (r) => r ? `${STATUS[r.verdict]?.[1] ?? "—"} · ${dateLabel(r.asOf)}` : "—";
              return <tr key={symbol}>
                <th scope="row"><bdi>{symbol}</bdi></th><td>{describe(g)}</td><td>{describe(c)}</td>
                <td>{cross.final ? <details><summary>{STATUS[cross.final.verdict]?.[1]} · {dateLabel(cross.final.reviewedAt)}</summary>
                  <p>{cross.final.summary}</p><ul>{cross.final.findings.map((f, i) => <li key={i}>{f.text_he} {f.sources.map((url, j) => /^https?:\/\//i.test(url) && <a key={url} href={url} target="_blank" rel="noreferrer">[{j + 1}] </a>)}</li>)}</ul>
                </details> : states[cross.state]}</td>
              </tr>;
            })}</tbody>
          </table>
        </div>
      </section>
      <ChatGptResearch rows={chatgpt} claudeBySymbol={claudeBySymbol} opportunities={chatgptOpportunities} />
      {latest && <section className="card" aria-labelledby="new-research">
        <h2 id="new-research">רעיונות מהמחקר האחרון</h2>
        <div className={styles.overview}>
          {latest.candidates.slice(0, 6).map((row) => <div key={`${row.exchange}:${row.symbol}`}>
            <h3><bdi>{row.symbol}</bdi></h3>
            <p>{row.thesis}</p>
            {supported(row) && <a href={`/invest/research?chart=${encodeURIComponent(marketKey(row))}#research-chart`}>גרף ואיתותים</a>}
          </div>)}
        </div>
        <p><a href="/invest/opportunities/legacy">לכל המחקרים והמקורות</a></p>
      </section>}
      {selected && <section id="research-chart" className="card">
        <h2>גרף <bdi>{selected.symbol}</bdi></h2>
        <PriceChart key={marketKey(selected)} symbol={yahooSymbol(selected.symbol)} />
        <div>{selected.sources.map((source) => <p className="label" key={source.url}>
          <a href={source.url} target="_blank" rel="noreferrer">{source.title}</a> · <bdi>{source.asOf}</bdi>
        </p>)}</div>
      </section>}
      <InvestDisclosure className="card" title="סקירת תיק מ־11 בנובמבר 2026">
        <KoyfinResearch />
        <InvestmentComparison folio={folio} claudeBySymbol={claudeBySymbol} />
        <InvestmentAllocation folio={folio} />
      </InvestDisclosure>
    </div>
  );
}
