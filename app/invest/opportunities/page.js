import { notFound } from "next/navigation";
import { db } from "@/lib/db";
import { portfolio } from "@/lib/holdings";
import { analyzeResearch, DEFAULT_ALLOCATION_ILS, matchesCandidate, MONTHLY_DEPOSIT_ILS, portfolioInputs, scorePortfolioFit } from "@/lib/opportunities.mjs";
import { IMPORT_LIMIT, SHORT_SETUPS, STRATEGIES } from "@/lib/opportunity-schema.mjs";
import OpportunityImport from "@/components/OpportunityImport";
import InvestDisclosure from "@/components/InvestDisclosure";
import MarketOpportunityScreen from "@/components/MarketOpportunityScreen";
import { OpportunityComparison, OpportunityReport, Score, SHORT_SETUP_LABELS, STRATEGY_LABELS, researchDate } from "@/components/OpportunityResearch";
import styles from "@/components/OpportunityResearch.module.css";

export const dynamic = "force-dynamic";
export const metadata = { title: "גילוי הזדמנויות השקעה" };

const PATH = "/invest/opportunities";
const HISTORY_SIZE = 10;
const UNIVERSE_SIZE = 40;
const asString = (value) => typeof value === "string" ? value : "";
const asPage = (value) => /^\d{1,6}$/.test(value ?? "") ? Math.max(1, Number(value)) : 1;
const fmt = (value) => value.toLocaleString("he-IL");

function History({ rows, count, page, active, href }) {
  return <InvestDisclosure className="card" id="history" title="היסטוריית מחקר" open={page > 1 || undefined}>
    {count ? <>
      <div className={styles.scroll}><table className="compact">
        <thead><tr><th>מחקר</th><th>נכון ליום</th><th>יובא</th><th>נסרקו</th><th>דוחות</th><th>גרסה</th></tr></thead>
        <tbody>{rows.map((run) => <tr key={run.id}>
          <th scope="row"><a href={href({ run: run.id, history: page, report: "", compare: [], q: "", page: 1 })} aria-current={active === run.id ? "page" : undefined}>{run.title}</a></th>
          <td>{researchDate(run.asOf)}</td><td>{researchDate(run.importedAt)}</td>
          <td>{fmt(run.screenedCount)}</td><td>{fmt(run.reportCount)}</td><td><bdi>{run.schemaVersion}</bdi></td>
        </tr>)}</tbody>
      </table></div>
      <Pagination page={page} count={count} size={HISTORY_SIZE} link={(history) => href({ history }, "#history")} />
    </> : <p className="label">מחקרים מיובאים יופיעו כאן.</p>}
  </InvestDisclosure>;
}

function Pagination({ page, count, size, link }) {
  const pages = Math.ceil(count / size);
  if (pages < 2) return null;
  return <div className={styles.actions}>
    {page > 1 && <a href={link(page - 1)}>הקודם</a>}
    <span className="label">עמוד {fmt(page)} מתוך {fmt(pages)}</span>
    {page < pages && <a href={link(page + 1)}>הבא</a>}
  </div>;
}

function Rankings({ rows, fits, href, ranks, short }) {
  if (!rows.length) return <p className="label">אין דוחות מתאימים עם כיסוי מספיק לציון.</p>;
  return <div className={styles.scroll}><table className="compact">
    <thead><tr><th>דירוג</th><th>חברה</th><th>אסטרטגיות</th><th>ציון הזדמנות</th>{!short && <th>ציון התאמה לתיק</th>}</tr></thead>
    <tbody>{rows.map((row) => <tr key={row.listing}>
      <td>{ranks.get(row.listing)}</td>
      <th scope="row"><a href={href({ report: row.listing }, "#report")}><bdi>{row.listing}</bdi> · {row.candidate.name}</a></th>
      <td>{short ? SHORT_SETUP_LABELS[row.shortThesis.value.setup] : Object.keys(row.strategies).map((key) => STRATEGY_LABELS[key]).join(" · ") || "—"}</td>
      <td><Score value={row.opportunity.score} /><meter className={styles.meter} min={0} max={100} value={row.opportunity.score} aria-label="ציון הזדמנות" /></td>
      {!short && <td><Score value={fits.get(row.listing).score} /></td>}
    </tr>)}</tbody>
  </table></div>;
}

function IdeaCards({ rows, href, short }) {
  return <div className={styles.ideas}>
    {rows.map((row) => <article className={styles.idea} key={row.listing}>
      <div className={styles.ideaHead}>
        <h3><a href={href({ report: row.listing }, "#report")}><bdi>{row.listing}</bdi></a></h3>
        <Score value={row.opportunity.score} />
      </div>
      <div className="label">{row.candidate.name}</div>
      <p>{short ? row.shortThesis.value.thesis : row.reasonsFor[0].value}</p>
      <a href={href({ report: row.listing }, "#report")}>לדוח המלא</a>
    </article>)}
  </div>;
}

export default async function Opportunities({ searchParams = {} }) {
  if (searchParams.source !== "manual" && !searchParams.run) {
    return <MarketOpportunityScreen searchParams={searchParams} />;
  }
  const requested = asString(searchParams.run);
  if (requested && !/^[a-f0-9]{64}$/.test(requested)) notFound();
  const byDate = [{ asOf: "desc" }, { importedAt: "desc" }, { id: "desc" }];
  const [active, count] = await Promise.all([
    requested ? db.opportunityResearch.findUnique({ where: { id: requested } }) : db.opportunityResearch.findFirst({ orderBy: byDate }),
    db.opportunityResearch.count(),
  ]);
  if (requested && !active) notFound();
  const history = Math.min(asPage(searchParams.history), Math.max(1, Math.ceil(count / HISTORY_SIZE)));
  const past = await db.opportunityResearch.findMany({ orderBy: byDate, skip: (history - 1) * HISTORY_SIZE, take: HISTORY_SIZE,
    select: { id: true, asOf: true, importedAt: true, title: true, screenedCount: true, reportCount: true, schemaVersion: true } });
  const research = active && JSON.parse(active.payload);
  const query = asString(searchParams.q).trim().slice(0, 100);
  const short = searchParams.side === "short";
  const side = short ? "short" : "long";
  const setups = short ? SHORT_SETUPS : STRATEGIES;
  const labels = short ? SHORT_SETUP_LABELS : STRATEGY_LABELS;
  const strategy = setups.includes(searchParams.strategy) ? searchParams.strategy : "";
  const reportId = asString(searchParams.report);
  const requestedComparisons = [searchParams.compare].flat().filter((value) => typeof value === "string").slice(0, 3);
  const requestedBudget = Number(asString(searchParams.budget));
  const budget = Number.isInteger(requestedBudget) && requestedBudget > 0 && requestedBudget <= MONTHLY_DEPOSIT_ILS ? requestedBudget : DEFAULT_ALLOCATION_ILS;
  const page = asPage(searchParams.page);
  const state = { source: "manual", run: active?.id, side, q: query, strategy, history, report: reportId, compare: requestedComparisons, budget, page };
  function href(overrides = {}, hash = "") {
    const params = new URLSearchParams();
    for (const [key, value] of Object.entries({ ...state, ...overrides })) {
      for (const entry of [value].flat()) if (entry) params.append(key, entry);
    }
    return `${PATH}?${params}${hash}`;
  }
  const historyPanel = <History rows={past} count={count} page={history} active={active?.id} href={href} />;
  const importer = <InvestDisclosure className="card" title="ייבוא מחקר" open={!research || undefined}>
      <OpportunityImport limit={IMPORT_LIMIT} side={side} />
      <div className={styles.actions}><a href="/api/opportunities/prompt">הוראות למחקר ב-ChatGPT</a><a href="/api/opportunities/schema">הורדת סכמת JSON 4.1</a><a href="/api/opportunities/context">ייצוא תיק למחקר</a><a href="/invest/opportunities/legacy">ייבוא והיסטוריה בגרסה 1.0</a></div>
  </InvestDisclosure>;
  const heading = <header className={styles.hero}>
    <a href="/invest">חזרה להשקעות</a> · <a href={PATH}>סריקה אוטומטית</a>
    <h1>גילוי הזדמנויות השקעה</h1>
    {research && <p className={styles.timestamp}>{research.title} · {researchDate(research.asOf)}</p>}
    <div className={styles.directions} role="navigation" aria-label="כיוון מחקר">
      <a href={href({ side: "long", strategy: short ? "" : strategy, report: "", compare: [], page: 1 })} aria-current={short ? undefined : "page"}><bdi>LONG</bdi><span>הזדמנויות עלייה</span></a>
      <a href={href({ side: "short", strategy: short ? strategy : "", report: "", compare: [], page: 1 })} aria-current={short ? "page" : undefined}><bdi>SHORT</bdi><span>תרחישי ירידה</span></a>
    </div>
    {short && <p className={styles.restriction}>מעקב ומחקר בלבד. שורט ישיר דורש חשבון מרג׳ין והשאלת מניות. <a href="https://www.interactivebrokers.com/support/faq/content/short-stock-28230467" target="_blank" rel="noreferrer">דרישות IBKR</a></p>}
  </header>;
  if (!research) return <div className={styles.page}>{heading}<p className="label">ייבאו דוח כדי להציג הזדמנויות.</p>{importer}{historyPanel}</div>;

  const normalizedQuery = query.toLowerCase();
  const { reports, ranked, top, shortlist } = analyzeResearch(research, side, strategy, normalizedQuery);
  const reportsByListing = new Map(reports.map((row) => [row.listing, row]));
  const ranks = new Map(ranked.map((row, i) => [row.listing, i + 1]));
  const sources = new Map(research.sources.map((row) => [row.id, row]));
  const selectedReport = reportsByListing.get(reportId);
  const comparison = [...new Set(requestedComparisons)].map((listing) => reportsByListing.get(listing)).filter(Boolean);
  const folio = !short && reports.length ? await portfolio().catch((error) => {
    console.error("Opportunity portfolio unavailable", error.code ?? error.name);
    return null;
  }) : null;
  const profile = folio ? portfolioInputs(folio, research) : {
    valid: false, positions: [], sectors: {}, currencies: {}, total: 0, sectorCoverage: null, currencyCoverage: null, broker: false, asOf: null,
  };
  const fits = new Map(short ? [] : reports.map((row) => [row.listing, scorePortfolioFit(row, profile, budget)]));
  const candidates = research.universe.candidates.filter((row) => matchesCandidate(row, normalizedQuery) && (!short || reportsByListing.has(row.listing)));
  const universePage = Math.min(page, Math.max(1, Math.ceil(candidates.length / UNIVERSE_SIZE)));
  const snapshot = <><input type="hidden" name="run" value={active.id} /><input type="hidden" name="side" value={side} /></>;

  return <div className={styles.page}>
    {heading}
    {searchParams.imported === "new" && <p role="status" className="pos">המחקר נשמר.</p>}
    {searchParams.imported === "duplicate" && <p role="status">המחקר כבר קיים בהיסטוריה.</p>}
    <section className="card" id="shortlist">
      <h2>{short ? "תרחישי ירידה למעקב" : "הזדמנויות להמשך בחינה"}</h2>
      <form action={`${PATH}#shortlist`} className={styles.actions}>{snapshot}
        <input type="hidden" name="budget" value={budget} />
        <label>סימול, חברה או תחום<input name="q" type="search" maxLength={100} defaultValue={query} /></label>
        <label>אסטרטגיה<select name="strategy" defaultValue={strategy}><option value="">כולן</option>
          {setups.map((key) => <option key={key} value={key}>{labels[key]}</option>)}
        </select></label>
        <button className="button">חיפוש</button>
      </form>
      {shortlist.length ? <IdeaCards rows={shortlist} href={href} short={short} /> :
        <p className="label">{short && !reports.length ? "לדוח הזה אין תזות שורט. ייבאו מחקר הכולל נתוני SHORT." : "אין מועמדים שעומדים בתנאים להמשך בחינה."}</p>}
    </section>
    {selectedReport && <OpportunityReport key={selectedReport.listing} report={selectedReport} sources={sources}
      fit={fits.get(selectedReport.listing)} portfolio={profile} budget={budget} short={short} />}
    <InvestDisclosure title={`דירוג מלא · ${fmt(top.length)} הזדמנויות`} className="card" id="ranking" open={!shortlist.length && top.length > 0 || undefined}>
      <p className="label">ציון הזדמנות משקלל נתונים טכניים ופונדמנטליים. הציונים הם הערכות לפי כללי דירוג ואינם הסתברויות.</p>
      {!short && <form action={`${PATH}#ranking`} className={styles.actions}>{snapshot}
        <input type="hidden" name="q" value={query} /><input type="hidden" name="strategy" value={strategy} />
        <label>תקציב תרחיש בש״ח<input type="number" name="budget" min={1} max={MONTHLY_DEPOSIT_ILS} defaultValue={budget} required /></label>
        <button className="button">בדיקת התאמה</button>
      </form>}
      <Rankings rows={top} fits={fits} href={href} ranks={ranks} short={short} />
    </InvestDisclosure>
    {reports.length >= 2 && <InvestDisclosure className="card" id="comparison" title="השוואת מניות" open={requestedComparisons.length > 0 || undefined}>
      <form className={styles.actions} action={`${PATH}#comparison`}>{snapshot}<input type="hidden" name="budget" value={budget} />
        <input type="hidden" name="q" value={query} /><input type="hidden" name="strategy" value={strategy} />
        {[0, 1, 2].map((index) => <label key={index}>חברה {index + 1}
          <select name="compare" defaultValue={requestedComparisons[index] ?? ""}>
            <option value="">בחירה</option>
            {reports.map((row) => <option value={row.listing} key={row.listing}>{row.listing} · {row.candidate.name}</option>)}
          </select>
        </label>)}
        <button className="button">השוואה</button>
      </form>
      {comparison.length >= 2 ? <OpportunityComparison rows={comparison} fits={fits} sources={sources} short={short} /> :
        <p className="label">בחרו שניים או שלושה דוחות להשוואה.</p>}
    </InvestDisclosure>}
    <InvestDisclosure className="card" id="universe" title="מועמדים וכיסוי המחקר">
      <p className="label">{fmt(research.universe.screenedCount)} ניירות נסרקו · {research.universe.markets.join(" · ")}</p>
      <p>{research.universe.methodology}</p>
      <p className="label">{research.universe.limitations}</p>
      <ul>{STRATEGIES.map((key) => <li key={key}>{STRATEGY_LABELS[key]} · {fmt(research.universe.strategyScreenedCounts[key])} ניירות נבדקו</li>)}</ul>
      <p className="label">{fmt(candidates.length)} מועמדים תואמים</p>
      {candidates.length > 0 && <div className={styles.scroll}><table className="compact">
        <thead><tr><th>סימול ובורסה</th><th>חברה</th><th>ענף / תעשייה</th><th>מטבע</th><th>מחקר</th></tr></thead>
        <tbody>{candidates.slice((universePage - 1) * UNIVERSE_SIZE, universePage * UNIVERSE_SIZE).map((row) => <tr key={row.listing}>
          <th scope="row"><bdi>{row.listing}</bdi></th><td>{row.name}</td>
          <td>{[row.sector, row.industry].filter(Boolean).join(" · ") || "—"}</td><td>{row.currency}</td>
          <td>{reportsByListing.has(row.listing) ? <a href={href({ report: row.listing }, "#report")}>דוח עומק</a> : "נמצא בסריקה"}</td>
        </tr>)}</tbody>
      </table></div>}
      <Pagination page={universePage} count={candidates.length} size={UNIVERSE_SIZE} link={(next) => href({ page: next }, "#universe")} />
    </InvestDisclosure>
    <InvestDisclosure className="card" title={`מקורות המחקר · ${fmt(research.sources.length)}`}>
      <ul>{research.sources.map((source) => <li key={source.id}>{researchDate(source.accessedAt)} · <a href={source.url} target="_blank" rel="noreferrer">{source.title}</a></li>)}</ul>
    </InvestDisclosure>
    {historyPanel}
    {importer}
  </div>;
}
