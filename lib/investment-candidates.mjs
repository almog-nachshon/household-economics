// The split: buckets with fixed shares (2026-11-02, rearranged at the user's request after the research of the new
// themes: index 40, defense 20, AI 20, and 5 each for risk, photonics, space and nuclear; on 2026-11-29 the user moved
// 10 of AI to a new robotics bucket, so AI 10 and robotics 10), plus physical metals whose
// share (0-15%) the advisor decides each month; the other buckets shrink in proportion. A bucket's share is split evenly
// between its picks. The sector bucket has no share: what is left in it only repeats the core (lib/overlap.js).
// Every candidate gets 1-year numbers (lib/market.js). An imported plan can fill the places;
// otherwise the best risk-adjusted momentum score does.
// London (.L) funds are Irish UCITS: no US estate tax and 15% dividend withholding instead of 25% for Israelis.
export const BUCKETS = [
  {
    key: "index",
    name: "קרנות סל מחקות מדד",
    pct: 40,
    count: 2,
    candidates: [
      ["VOO", "Vanguard S&P 500", "sp500"],
      ["CSPX.L", "iShares Core S&P 500 (UCITS, צוברת)", "sp500"],
      ["VUAA.L", "Vanguard S&P 500 (UCITS, צוברת)", "sp500"],
      ["VWRA.L", "Vanguard FTSE All-World (UCITS, צוברת)"],
      ["VTI", "Vanguard Total US Stock Market"],
      ["QQQM", "Invesco Nasdaq 100"],
    ],
  },
  {
    key: "sector",
    name: "קרנות סל סקטוריאליות",
    pct: 0,
    count: 1,
    candidates: [
      ["SMH", "VanEck Semiconductor"],
      ["XLK", "Technology Select Sector SPDR"],
      ["XLV", "Health Care Select Sector SPDR"],
      ["XLF", "Financial Select Sector SPDR"],
      ["XLE", "Energy Select Sector SPDR"],
      ["XLI", "Industrial Select Sector SPDR"],
    ],
  },
  {
    key: "defense",
    name: "ביטחוניות",
    pct: 20,
    count: 2,
    candidates: [
      ["ITA", "iShares U.S. Aerospace & Defense (קרן)"],
      ["XAR", "SPDR S&P Aerospace & Defense (קרן)"],
      ["LMT", "Lockheed Martin"],
      ["RTX", "RTX (Raytheon)"],
      ["NOC", "Northrop Grumman"],
      ["GD", "General Dynamics"],
      ["ESLT", "Elbit Systems (אלביט)"],
      ["HWM", "Howmet Aerospace (חלקים לתעופה וביטחון)"],
    ],
  },
  {
    key: "ai",
    name: "בינה מלאכותית",
    pct: 10,
    count: 1,
    candidates: [
      ["NVDA", "NVIDIA"],
      ["AMD", "AMD"],
      ["PLTR", "Palantir"],
      ["MU", "Micron (זיכרון)"],
      ["TSM", "TSMC (ייצור שבבים)"],
      ["ANET", "Arista Networks (רשתות למרכזי נתונים)"],
      ["AVGO", "Broadcom"],
      ["VRT", "Vertiv (חשמל וקירור למרכזי נתונים)"],
      ["GOOGL", "Alphabet (Google)"],
      ["CRDO", "Credo (כבלים ושבבי תקשורת למרכזי נתונים)"],
      ["POWL", "Powell Industries (ציוד חשמל למרכזי נתונים)"],
      ["STX", "Seagate (דיסקים קשיחים)"],
      ["SNDK", "Sandisk (זיכרון פלאש)"],
      ["VRSN", "VeriSign (תשתית אינטרנט: שמות המתחם ‎.com ו-‎.net)"],
    ],
  },
  {
    // Robotics (2026-11-29, the user's thesis that robots are the next wave): the robot supply chain, eyes (lidar),
    // brain (edge AI chips), muscles (rare-earth magnets), power (power-management chips), plus a 50-company ETF.
    // Chosen by research rating like every bucket; only a "buy" status buys.
    key: "robotics",
    name: "רובוטיקה",
    pct: 10,
    count: 1,
    candidates: [
      ["KOID", "KraneShares Global Humanoid & Embodied Intelligence (קרן, כ-50 חברות רובוטיקה)"],
      ["OUST", "Ouster (חיישני לידאר: העיניים של הרובוט)"],
      ["AMBA", "Ambarella (שבבי AI בתוך המכשיר: המוח)"],
      ["MP", "MP Materials (מגנטים מעפרות נדירות: השרירים)"],
      ["MPWR", "Monolithic Power Systems (שבבי ניהול חשמל)"],
    ],
  },
  {
    key: "risk",
    name: "מניות סיכון",
    pct: 5,
    count: 1,
    candidates: [
      ["TSLA", "Tesla"],
      ["IONQ", "IonQ"],
      ["SOFI", "SoFi Technologies"],
    ],
  },
  {
    key: "space",
    name: "חלל",
    pct: 5,
    count: 1,
    candidates: [
      ["RKLB", "Rocket Lab"],
      ["ASTS", "AST SpaceMobile"],
      ["PL", "Planet Labs"],
      ["LUNR", "Intuitive Machines"],
      ["UFO", "Procure Space (קרן)"],
    ],
  },
  {
    key: "nuclear",
    name: "אנרגיה גרעינית",
    pct: 5,
    count: 1,
    candidates: [
      ["CCJ", "Cameco (אורניום)"],
      ["CEG", "Constellation Energy (תחנות גרעיניות)"],
      ["VST", "Vistra (תחנות חשמל וגרעין)"],
      ["BWXT", "BWX Technologies (כורים גרעיניים)"],
      ["GEV", "GE Vernova (כורים קטנים, טורבינות ורשת חשמל)"],
      ["LEU", "Centrus Energy (העשרת אורניום)"],
      ["OKLO", "Oklo (כורים קטנים)"],
      ["SMR", "NuScale Power (כורים קטנים)"],
      ["NLR", "VanEck Uranium & Nuclear (קרן)"],
      ["URA", "Global X Uranium (קרן אורניום)"],
    ],
  },
  {
    // Photonics (optical networking for AI data centers), the user's pick: one stock in their priority order, not by
    // score (COHR first), and an alert when one of them turns to a buy signal. Very volatile.
    key: "photonics",
    name: "פוטוניקה",
    pct: 5,
    count: 1,
    ordered: true,
    watch: true,
    candidates: [
      ["COHR", "Coherent"],
      ["AAOI", "Applied Optoelectronics"],
      ["AXTI", "AXT Inc"],
      ["GLW", "Corning"],
      ["CIEN", "Ciena (רשתות אופטיות)"],
      ["FN", "Fabrinet (ייצור רכיבים אופטיים)"],
    ],
  },
  {
    key: "metals",
    name: "מתכות (המתכת עצמה, לא קרן)",
    pct: null,
    count: 1,
    candidates: [
      ["GC=F", "זהב: באינטראקטיב XAUUSD (ספוט)"],
      ["SI=F", "כסף: באינטראקטיב XAGUSD (ספוט)"],
      ["HG=F", "נחושת: אין ספוט באינטראקטיב, רק חוזה עתידי (למעקב בלבד)", null, false],
    ],
  },
];

export const CANDIDATES = Object.fromEntries(
  BUCKETS.flatMap((b) => b.candidates.map(([symbol, name, index, buyable = true]) => [symbol, { symbol, name, index, buyable, bucket: b.key }])),
);
