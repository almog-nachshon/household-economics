const SEC = "https://www.sec.gov";
const DATA = "https://data.sec.gov";

// Issuer-sourced descriptions supplement the SEC industry label where reviewed.
export const issuerDescriptions = {
  "XNYS:ESAB": {
    text: "מוכרת ציוד וחומרים לריתוך וחיתוך, מערכות בקרת גז ופתרונות בדיקה וניטור לתעשייה.",
    source: "https://investors.esabcorporation.com/why-invest/default.aspx",
  },
  "XNAS:HRMY": {
    text: "מפתחת ומשווקת תרופות להפרעות נוירולוגיות. התרופה WAKIX משמשת לטיפול בתסמינים של נרקולפסיה.",
    source: "https://ir.harmonybiosciences.com/news-releases/news-release-details/harmony-biosciences-reports-q3-financial-results-track-achieve",
  },
  "XNAS:DUOT": {
    text: "מספקת מערכות בדיקה אוטומטיות לקרונות רכבת בתנועה ומפתחת פעילות של מרכזי נתונים מקומיים.",
    source: "https://ir.duostechnologies.com/sec-filings/all-sec-filings/content/0001079973-25-001297/0001079973-25-001297.pdf",
  },
  "XNAS:VRSN": {
    text: "מפעילה את מרשמי שמות המתחם של .com ו־.net ותשתיות DNS שתומכות בפעילותם.",
    source: "https://www.verisign.com/what-we-do/verisign-registry/",
  },
};

async function secJson(url, revalidate) {
  const response = await fetch(url, {
    headers: { "User-Agent": process.env.SEC_USER_AGENT || "Household Economics research dashboard", Accept: "application/json" },
    next: { revalidate },
    signal: AbortSignal.timeout(4000),
  });
  if (!response.ok) throw new Error("SEC data unavailable");
  return response.json();
}

export async function companyProfile(symbol) {
  const ticker = symbol.toUpperCase().replaceAll(".", "-");
  try {
    const directory = await secJson(`${SEC}/files/company_tickers.json`, 86400);
    const match = Object.values(directory).find((row) => row.ticker === ticker);
    if (!Number.isSafeInteger(match?.cik_str) || match.cik_str <= 0) return null;
    const cik = String(match.cik_str);
    const filing = await secJson(`${DATA}/submissions/CIK${cik.padStart(10, "0")}.json`, 86400);
    if (Number(filing.cik) !== match.cik_str || !filing.tickers?.includes(ticker)) return null;
    const recent = filing.filings?.recent;
    const index = recent?.form?.findIndex((form) => ["10-K", "20-F", "40-F"].includes(form)) ?? -1;
    const accession = recent?.accessionNumber?.[index]?.replaceAll("-", "");
    const document = recent?.primaryDocument?.[index];
    return {
      industry: filing.sicDescription || null,
      edgar: `${SEC}/edgar/browse/?CIK=${cik}`,
      annual: /^\d{18}$/.test(accession ?? "") && /^[a-z0-9_.-]+\.htm[l]?$/i.test(document ?? "")
        ? `${SEC}/Archives/edgar/data/${cik}/${accession}/${document}` : null,
      filedAt: recent?.filingDate?.[index] ?? null,
    };
  } catch {
    return null;
  }
}
