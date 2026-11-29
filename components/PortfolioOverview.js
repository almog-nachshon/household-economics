import styles from "./PortfolioOverview.module.css";

export default function PortfolioOverview({ folio, money, heavy }) {
  const complete = folio.broker && !folio.missingFx?.length;
  const positive = folio.rows.filter((row) => row.value > 0).sort((a, b) => b.value - a.value);
  const top = positive.slice(0, 3);
  const share = (value) => complete && folio.value > 0 ? `${(value / folio.value * 100).toFixed(1)}%` : "—";
  const asOf = folio.asOf?.toLocaleDateString("he-IL", { timeZone: "UTC" });
  const stale = folio.asOf && Date.now() - folio.asOf.getTime() > 4 * 86400000;
  return (
    <section className={styles.panel} aria-labelledby="portfolio-overview">
      <div className={styles.heading}>
        <h2 id="portfolio-overview">התיק במבט מהיר</h2>
        <span className={styles.source}>{folio.broker ? `דוח IBKR · ${asOf}` : "ממתין לדוח IBKR"}</span>
      </div>
      {(!complete || stale || folio.error) && <p className={styles.notice} role="status">{!folio.broker ? "אין עדיין דוח ברוקר שמור. הנתונים הידניים אינם אימות של החשבון באינטראקטיב." : !complete ? "חסרים שערי מטבע; שווי החשבון והמשקלים אינם מלאים." : folio.error ? "הסנכרון האחרון נכשל. מוצגים הנתונים מהדוח השמור." : "הדוח בן יותר מארבעה ימים. כדאי לסנכרן לפני קבלת החלטה."}</p>}
      <div className={styles.metrics}>
        <div><span>שווי משוער משולב</span><strong>{complete ? money(folio.value) : "—"}</strong><small>{folio.marketCount ?? 0} מתוך {folio.rows.length} החזקות במחיר שוק זמין; היתר במחיר הברוקר</small></div>
        <div><span>מזומן בחשבון</span><strong>{complete ? money(folio.cash) : "—"}</strong><small>{share(folio.cash)} מהחשבון · לפני בדיקת התחייבויות</small></div>
        <div><span>רווח / הפסד פתוח</span><strong>{complete ? money(folio.profit) : "—"}</strong><small>ללא רווח ממומש ודיבידנדים</small></div>
        <div><span>שלוש ההחזקות הגדולות</span><strong>{share(top.reduce((sum, row) => sum + row.value, 0))}</strong><small>משקל ישיר, ללא פירוק קרנות</small></div>
      </div>
      {complete && heavy.length > 0 && <p className={styles.notice}>
        <bdi>{heavy.map((row) => row.symbol).join(" · ")}</bdi> מעל סף הריכוזיות שהוגדר. <a href="#folio">פירוט החשיפה</a>
      </p>}
      <details className={styles.method}>
        <summary>מקורות השערוך והחישוב</summary>
        {complete && <p>שווי לפי מחירי הברוקר <bdi>{money(folio.brokerValue ?? folio.value)}</bdi> · הפרש שערוך <bdi>{money(folio.value - (folio.brokerValue ?? folio.value))}</bdi>.</p>}
        <p>כמויות, עלות ומזומן מגיעים מ־IBKR. השערוך משתמש במחיר האחרון הזמין מ־Finnhub או Yahoo Finance אחרי בדיקת סימול, מטבע, חוזה וזמן. כשאין מחיר מתאים מוצג מחיר הברוקר. הרווח הפתוח מבוסס על שווי ההחזקות פחות עלותן.</p>
        <a href="/settings#market-connection-title">מצב חיבור נתוני השוק</a>
      </details>
    </section>
  );
}
