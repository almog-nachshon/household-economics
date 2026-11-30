// The stock catcher's universe (2026-11-30, at the user's request): growing and new themes, each with a theme ETF for
// its strength and the listed US companies that make it up. Public tickers only; a symbol Yahoo no longer knows is
// skipped. Extend a theme by adding its symbols here. The site's candidates and IBKR holdings are scanned as well.
export const THEMES = [
  { key: "robotics", name: "רובוטיקה", etf: "BOTZ", stocks: ["ISRG", "TER", "SYM", "ROK", "OUST", "AMBA", "MP", "MPWR", "PATH", "ZBRA", "CGNX", "NVDA"] },
  { key: "ai-chips", name: "שבבי AI", etf: "SMH", stocks: ["NVDA", "AMD", "AVGO", "TSM", "MRVL", "ARM", "MU", "ALAB", "CRDO", "LSCC", "QCOM", "INTC"] },
  { key: "ai-infra", name: "תשתית AI ומרכזי נתונים", etf: "SRVR", stocks: ["VRT", "ANET", "SMCI", "DELL", "CLS", "COHR", "POWL", "STX", "SNDK", "WDC", "NBIS", "CRWV"] },
  { key: "ai-software", name: "תוכנת AI", etf: "IGV", stocks: ["PLTR", "NOW", "SNOW", "DDOG", "MDB", "CRM", "APP", "AI", "SOUN", "TEM"] },
  { key: "power", name: "חשמל ורשת", etf: "GRID", stocks: ["GEV", "ETN", "PWR", "VST", "CEG", "TLN", "NRG", "HUBB", "ECG", "BE"] },
  { key: "nuclear", name: "אנרגיה גרעינית", etf: "NLR", stocks: ["CCJ", "LEU", "OKLO", "SMR", "BWXT", "NNE", "UEC", "UUUU", "LTBR"] },
  { key: "space", name: "חלל", etf: "UFO", stocks: ["RKLB", "ASTS", "PL", "LUNR", "RDW", "BKSY", "SPCE", "IRDM", "FLY"] },
  { key: "quantum", name: "מחשוב קוונטי", etf: "QTUM", stocks: ["IONQ", "RGTI", "QBTS", "QUBT", "ARQQ", "IBM", "HON"] },
  { key: "photonics", name: "פוטוניקה", etf: "SMH", stocks: ["COHR", "AAOI", "AXTI", "GLW", "CIEN", "FN", "LITE", "POET", "IPGP"] },
  { key: "defense", name: "ביטחון", etf: "ITA", stocks: ["LMT", "RTX", "NOC", "GD", "LHX", "ESLT", "HWM", "KTOS", "AVAV", "PLTR"] },
  { key: "drones", name: "רחפנים", etf: "ITA", stocks: ["AVAV", "KTOS", "RCAT", "ONDS", "UMAC", "DPRO", "PDYN", "JOBY", "ACHR"] },
  { key: "cyber", name: "סייבר", etf: "CIBR", stocks: ["CRWD", "PANW", "ZS", "NET", "FTNT", "S", "OKTA", "CYBR", "CHKP", "RBRK"] },
  { key: "crypto", name: "קריפטו ופינטק", etf: "BLOK", stocks: ["COIN", "HOOD", "MSTR", "SOFI", "MARA", "RIOT", "CLSK", "IREN", "CIFR", "CRCL"] },
  { key: "health", name: "ביוטק והשמנה", etf: "XBI", stocks: ["LLY", "NVO", "VKTX", "HIMS", "ISRG", "RXRX", "CRSP", "NTLA"] },
  { key: "batteries", name: "סוללות וליתיום", etf: "LIT", stocks: ["ALB", "SQM", "QS", "ENVX", "EOSE", "FLNC", "TSLA"] },
];
export const BENCHMARK = "SPY";
