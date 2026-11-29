import Link from "next/link";
import { db } from "@/lib/db";
import { companyProfile, issuerDescriptions } from "@/lib/company-profile";
import { MARKET_SOURCES, yahooSymbol } from "@/lib/market-opportunity-data.mjs";
import { STRATEGIES } from "@/lib/opportunity-schema.mjs";
import InvestDisclosure from "@/components/InvestDisclosure";
import PriceChart from "@/components/PriceChart";
import { Score, researchDate, SHORT_SETUP_LABELS, STRATEGY_LABELS } from "@/components/OpportunityResearch";
import styles from "./OpportunityResearch.module.css";

const PATH = "/invest/opportunities";
const SHORT = ["breakdown", "deterioration", "overvaluation"];
const asText = (value) => typeof value === "string" ? value : "";
const fmt = new Intl.NumberFormat("he-IL", { maximumFractionDigits: 2 });
const usd = new Intl.NumberFormat("he-IL", { style: "currency", currency: "USD", maximumFractionDigits: 2 });
const currency = (value) => value == null ? "—" : usd.format(value);
const number = (value) => value == null ? "—" : fmt.format(value);
const percent = (value) => value == null ? "—" : `${number(value)}%`;
const directionLabel = { up: "עולה", down: "יורדת", flat: "צידית" };
const select = { id: true, symbol: true, name: true, exchange: true, marketDate: true, checkedAt: true,
  factsCheckedAt: true, analysis: true, longScore: true, shortScore: true };
const parsed = (row) => row.analysis && JSON.parse(row.analysis);

function reason(code, { technical, fundamental }) {
  return {
    momentum: `מגמה שבועית עולה ועודף תשואה של ${number(technical.relativeStrength)} נק׳ אחוז מול S&P 500.`,
    acceleration: `צמיחת ההכנסות עלתה מ־${percent(fundamental.previousGrowth)} ל־${percent(fundamental.revenueGrowth)} בשני הרבעונים האחרונים, כל אחד מול הרבעון המקביל.`,
    value: `מכפיל רווח היסטורי ${number(fundamental.pe)} ותזרים חופשי חיובי ברבעון האחרון.`,
    emerging: `צמיחת הכנסות של ${percent(fundamental.revenueGrowth)} מול הרבעון המקביל.`,
    turnaround: `הצמיחה חזרה לחיוב ושיעור הרווח התפעולי עלה ל־${percent(fundamental.operatingMargin)}.`,
    breakdown: `הסגירה ירדה מתחת לתמיכת 20 הימים, במחזור של פי ${number(technical.relativeVolume)} מהממוצע.`,
    deterioration: `היחלשות בנתוני החברה ומגמה שבועית יורדת. שינוי בהכנסות מול הרבעון המקביל ${percent(fundamental.revenueGrowth)}.`,
    overvaluation: `מכפיל רווח היסטורי ${number(fundamental.pe)} לצד היחלשות בנתונים העסקיים.`,
  }[code];
}

async function MarketDetail({ row, labels, short, marketDate }) {
  const data = parsed(row);
  const t = data?.technical, f = data?.fundamental;
  const profile = await companyProfile(row.symbol);
  const issuer = issuerDescriptions[row.id];
  const tags = short ? data?.shortSetups : data?.strategies;
  const fresh = row.marketDate && row.marketDate >= marketDate;
  const rows = [
    ["סגירה", currency(t?.close)], ["מגמה יומית / שבועית", `${directionLabel[t?.dailyTrend] ?? "—"} / ${directionLabel[t?.weeklyTrend] ?? "—"}`],
    ["ממוצעים 20 / 50 / 200 יום", [t?.sma20, t?.sma50, t?.sma200].map(currency).join(" / ")],
    ["עודף תשואה ב־63 ימי מסחר", t?.relativeStrength != null ? `${number(t.relativeStrength)} נק׳ אחוז` : "—"],
    ["תמיכה / התנגדות ב־20 הימים הקודמים", `${currency(t?.support)} / ${currency(t?.resistance)}`],
    ["מחזור יחסי ל־20 יום", t?.relativeVolume != null ? `${number(t.relativeVolume)}×` : "—"],
    ["RSI / היסטוגרמת MACD", `${number(t?.rsi)} / ${number(t?.macdHistogram)}`], ["ATR", currency(t?.atr)],
    ["תנודתיות שנתית / ירידה מרבית", `${percent(t?.volatility)} / ${percent(t?.drawdown)}`],
  ];
  const financials = [
    ["הכנסות", currency(f?.revenue)], ["רווח נקי", currency(f?.netIncome)],
    ["רווח גולמי", currency(f?.grossProfit)], ["רווח תפעולי", currency(f?.operatingIncome)],
    ["רווח מדולל למניה", currency(f?.eps)],
    ["צמיחת הכנסות / רווח למניה מול רבעון מקביל", `${percent(f?.revenueGrowth)} / ${percent(f?.epsGrowth)}`],
    ["שיעור רווח גולמי / תפעולי", `${percent(f?.grossMargin)} / ${percent(f?.operatingMargin)}`],
    ["תזרים חופשי / חוב כולל", `${currency(f?.freeCashFlow)} / ${currency(f?.debt)}`],
    ["מזומן והשקעות לטווח קצר", currency(f?.cash)],
    ["הכנסות ב־12 החודשים האחרונים", currency(f?.annualRevenue)],
    ["רווח מדולל למניה ב־12 החודשים האחרונים", currency(f?.annualEps)],
    ["מכפיל רווח לפי ארבעת הרבעונים האחרונים", number(f?.pe)],
  ];
  return <section id="market-report" className="card">
    <h2><bdi>{row.symbol}</bdi> · {row.name}</h2>
    <p className="label">{row.exchange}{t && <> · שער סגירה ל־<bdi>{t.date}</bdi></>}</p>
    <h3>מה החברה עושה</h3>
    {issuer && <p>{issuer.text}</p>}
    {profile?.industry && <p><bdi>{profile.industry}</bdi> <span className="label">· סיווג הפעילות לפי SEC</span></p>}
    {!issuer && !profile?.industry && <p className="label">תיאור ענף מאומת אינו זמין כרגע.</p>}
    {(profile || issuer) && <div className={styles.actions}>
      {issuer && <a href={issuer.source} target="_blank" rel="noreferrer">מקור החברה</a>}
      {profile && <a href={profile.edgar} target="_blank" rel="noreferrer">תיק החברה ב־SEC</a>}
      {profile?.annual && <a href={profile.annual} target="_blank" rel="noreferrer">פעילות החברה בדוח השנתי{profile.filedAt && <> · <bdi>{profile.filedAt}</bdi></>}</a>}
    </div>}
    {f && <>
      <h3>הכנסות, רווח ותזרים</h3>
      <p className="label">רבעון לפי Yahoo Finance ‏<bdi>{f.date.slice(0, 7)}</bdi> · בדולר · — מציין נתון חסר
        {row.factsCheckedAt && <> · נבדקו ב־{researchDate(row.factsCheckedAt)}</>}</p>
      <dl className={styles.metrics}>{financials.map(([label, value]) => <div key={label}><dt>{label}</dt><dd><bdi>{value}</bdi></dd></div>)}</dl>
    </>}
    {t ? <>
      <p>ציון הזדמנות <Score value={fresh ? (short ? row.shortScore : row.longScore) : null} /></p>
      {!fresh && <p className="label">המדידה ישנה יותר מחלון הדירוג.</p>}
      {tags?.length > 0 && <ul>{tags.map((key) => <li key={key}><b>{labels[key]}</b> · {reason(key, data)}</li>)}</ul>}
      {!f && <p className="label">הדוחות הרבעוניים הזמינים חסרים לצורך דירוג.</p>}
      <h3>גרף יומי עם איתותים</h3>
      <PriceChart key={row.id} symbol={yahooSymbol(row.symbol)} />
      <h3>נתונים טכניים מהסריקה</h3>
      <dl className={styles.metrics}>{rows.map(([label, value]) => <div key={label}><dt>{label}</dt><dd><bdi>{value}</bdi></dd></div>)}</dl>
    </> : <p className="label">{row.checkedAt ? "אין מספיק שערי סגירה תקינים לנייר הזה." : "הנייר ממתין לסריקה."}</p>}
    <div className={styles.actions}>
      <a href={MARKET_SOURCES.prices(yahooSymbol(row.symbol))} target="_blank" rel="noreferrer">מחירי סגירה</a>
      <a href={MARKET_SOURCES.statements(yahooSymbol(row.symbol))} target="_blank" rel="noreferrer">דוחות כספיים</a>
      {row.checkedAt && <span className="label">נבדק ב־{researchDate(row.checkedAt)}</span>}
    </div>
  </section>;
}

export default async function MarketOpportunityScreen({ searchParams }) {
  const short = searchParams.side === "short";
  const side = short ? "short" : "long";
  const score = short ? "shortScore" : "longScore";
  const query = asText(searchParams.q).trim().slice(0, 100);
  const stages = short ? SHORT : STRATEGIES;
  const labels = short ? SHORT_SETUP_LABELS : STRATEGY_LABELS;
  const strategy = stages.includes(searchParams.strategy) ? searchParams.strategy : "";
  const report = asText(searchParams.report).slice(0, 40);
  const state = await db.marketOpportunityScan.findUnique({ where: { id: 1 } });
  const nowCutoff = new Date(Date.now() - 10 * 86400000).toISOString().slice(0, 10);
  const sessionCutoff = state?.benchmarkDate
    ? new Date(Date.parse(state.benchmarkDate) - 5 * 86400000).toISOString().slice(0, 10)
    : nowCutoff;
  const cutoff = sessionCutoff > nowCutoff ? sessionCutoff : nowCutoff;
  const lookup = query ? { OR: [{ symbol: { contains: query.toUpperCase() } }, { name: { contains: query } }] } : {};
  const [universe, scanned, priced, ranked, matches, detail] = await Promise.all([
    db.marketOpportunity.count({ where: { active: true } }),
    db.marketOpportunity.count({ where: { active: true, checkedAt: { not: null } } }),
    db.marketOpportunity.count({ where: { active: true, marketDate: { gte: cutoff } } }),
    db.marketOpportunity.findMany({
      where: { active: true, [score]: { not: null }, marketDate: { gte: cutoff }, ...lookup,
        ...(strategy && { analysis: { contains: JSON.stringify(strategy) } }) },
      select, orderBy: [{ [score]: "desc" }, { marketDate: "desc" }, { symbol: "asc" }], take: 20,
    }),
    query ? db.marketOpportunity.findMany({ where: { active: true, ...lookup }, select, orderBy: { symbol: "asc" }, take: 20 }) : [],
    report ? db.marketOpportunity.findUnique({ where: { id: report }, select }) : null,
  ]);
  function href(overrides, hash = "") {
    return `${PATH}?${new URLSearchParams({ side, q: query, strategy, ...overrides })}${hash}`;
  }
  const linkTo = (row) => href({ report: row.id }, "#market-report");
  return <div className={styles.page}>
    <header className={styles.hero}>
      <div className={styles.actions}><Link href="/invest">חזרה להשקעות</Link><Link href={`${PATH}?source=manual`}>ייבוא והיסטוריית מחקר ידני</Link><a href="/api/indicator" download>הורדת האינדיקטור ל־TradingView</a></div>
      <h1>הזדמנויות מהסריקה בשרת</h1>
      <p className={styles.timestamp}>מניות ו־ADR בבורסות ארה״ב{state?.benchmarkDate && <> · סגירת מדד אחרונה <bdi>{state.benchmarkDate}</bdi></>}</p>
      <div className={styles.directions} role="navigation" aria-label="כיוון הסריקה">
        <Link href={href({ side: "long", strategy: "" })} aria-current={short ? undefined : "page"}><bdi>LONG</bdi><span>הזדמנויות עלייה</span></Link>
        <Link href={href({ side: "short", strategy: "" })} aria-current={short ? "page" : undefined}><bdi>SHORT</bdi><span>תרחישי ירידה למעקב</span></Link>
      </div>
      {short && <p className={styles.restriction}>מחקר למעקב. שורט ישיר מחייב חשבון מרג׳ין והרשאת השאלה.</p>}
    </header>
    <section className="card">
      <h2>{short ? "מועמדים למעקב בירידה" : "מועמדים לבחינה"}</h2>
      <form action={PATH} className={styles.actions}>
        <input type="hidden" name="side" value={side} />
        <label>סימול או חברה<input name="q" type="search" maxLength={100} defaultValue={query} /></label>
        <label>סוג הזדמנות<select name="strategy" defaultValue={strategy}><option value="">הכול</option>
          {stages.map((key) => <option key={key} value={key}>{labels[key]}</option>)}
        </select></label>
        <button className="button">חיפוש</button>
      </form>
      <p className="label">{number(scanned)} מתוך {number(universe)} ניירות נבדקו · {number(priced)} עם היסטוריה עדכנית לדירוג
        {state?.lastBatchAt && <> · בדיקת שרת אחרונה {researchDate(state.lastBatchAt)}</>}</p>
      {!state ? <p>טרם התקבלה תוצאה מהסורק.</p> : state.problem && <p className="label">חלק מנתוני הסריקה מתעכבים. התוצאות מוצגות עם תאריך המדידה שלהן.</p>}
      {ranked.length ? <div className={styles.ideas}>
        {ranked.slice(0, 6).map((row) => {
          const data = parsed(row);
          const tags = short ? data.shortSetups : data.strategies;
          return <article key={row.id} className={styles.idea}>
            <div className={styles.ideaHead}><h3><Link href={linkTo(row)}><bdi>{row.symbol}</bdi></Link></h3><Score value={row[score]} /></div>
            <div className="label">{row.name} · <bdi>{row.marketDate}</bdi></div>
            <p>{reason(tags[0], data)}</p>
            <Link href={linkTo(row)}>לנתונים ולמקורות</Link>
          </article>;
        })}
      </div> : <p className="label">אין כרגע תוצאות עם נתוני מחיר ודוחות כספיים שעומדות בכללי הסינון.</p>}
    </section>
    {detail && <MarketDetail row={detail} labels={labels} short={short} marketDate={cutoff} />}
    {ranked.length > 6 && <InvestDisclosure className="card" title="דירוג מלא">
      <ol>{ranked.map((row) => <li key={row.id}><Link href={linkTo(row)}><bdi>{row.symbol}</bdi> · {row.name}</Link> <Score value={row[score]} /></li>)}</ol>
    </InvestDisclosure>}
    {matches.length > 0 && <InvestDisclosure className="card" title="תוצאות חיפוש בקטלוג" open>
      <ul>{matches.map((row) => <li key={row.id}><Link href={linkTo(row)}><bdi>{row.symbol}</bdi> · {row.name}</Link>
        <span className="label"> · {row.marketDate ?? (row.checkedAt ? "נתונים חסרים" : "ממתין לסריקה")}</span></li>)}</ul>
    </InvestDisclosure>}
    <InvestDisclosure className="card" title="מקורות ושיטת הדירוג">
      <p>השרת מעדכן את הסריקה בקבוצות. הדירוג משתמש בשערי סגירה יומיים, מגמה משבועות שהסתיימו, השוואה למדד S&P 500 ודוחות רבעוניים. המחיר המינימלי לסינון הוא $2 ומחזור המסחר הממוצע המינימלי הוא $2 מיליון ליום.</p>
      <p>הציון מסכם כללים כמותיים. הרשימה מציגה כיסוי של בורסות ארה״ב. מכפיל הרווח מבוסס על רווחי ארבעה רבעונים, וזמינות לביצוע וההתאמה לתיק דורשות בדיקה נפרדת.</p>
      <a href={MARKET_SOURCES.directory} target="_blank" rel="noreferrer">קטלוג Nasdaq Trader</a>
    </InvestDisclosure>
  </div>;
}
