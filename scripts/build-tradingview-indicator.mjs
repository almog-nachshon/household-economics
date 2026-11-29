import { readFileSync, writeFileSync } from "node:fs";

const research = new URL("../research/", import.meta.url);
const pine = (name) => readFileSync(new URL(name, research), "utf8").replaceAll("\r\n", "\n")
  .replace(/^\/\/@version=6\nindicator\([^\n]+\)\n+/, "").trimEnd();

// Localize table text in the combined script. Plot titles and alert identifiers stay fixed.
const hebrew = {
  "Investment view": "תמונת השקעה", "ETF · Review allocation": "קרן סל · בדיקת הקצאה",
  "Stock · Review thesis": "מניה · בדיקת התזה", "Last confirmed regime": "מגמה שבועית מאושרת",
  "40W average / distance": "ממוצע 40 שבועות / מרחק", "52W price return": "תשואת מחיר ב־52 שבועות",
  "Below 52W high": "מרחק מהשיא השנתי", "Vs ": "מול ", " · last closed week": " · שבוע סגור אחרון",
  "Off": "כבוי", "Unavailable / currency mismatch": "חסר נתון או מטבע שונה", " pp": " נק׳ אחוז",
  "Last change (Israel)": "שינוי מגמה אחרון · ישראל", "Price at change": "מחיר בשינוי המגמה",
  "Latest close (Israel)": "סגירת השבוע · ישראל", "Use standard candles at 1W or shorter": "בחר נרות רגילים, שבוע ומטה",
  "Waiting for history": "ממתין למספיק נתונים", "Positive": "חיובית", "Weak": "חלשה", "Pending": "טרם נקבעה",
  "One positive week": "שבוע חיובי אחד", "One weak week": "שבוע חלש אחד", "Mixed": "מעורבת",
  "Positive ×2": "חיובית ×2", "Weak ×2": "חלשה ×2", "Positive ×1": "חיובית ×1", "Weak ×1": "חלשה ×1",
  "My holdings": "ההחזקות שלי", "Prior week": "שבוע קודם", "52W": "52 שבועות", "From high": "מרחק מהשיא",
  "Closed": "תאריך סגירה", "ETF": "קרן סל", "Stock": "מניה",
  "Setup · ": "מצב טכני · ", "LONG watch": "פריצה למעקב", "SHORT watch": "שבירה למעקב", "Waiting": "ממתין",
  "Chart / last closed week": "מגמת הגרף / השבוע הסגור", "Up": "עולה", "Down": "יורדת",
  "Last signal": "איתות אחרון", "None": "אין", "Close (Israel time)": "סגירה · שעון ישראל",
  "Signal price": "מחיר האיתות", "Entry / invalidation": "מחיר פריצה / פסילה", "2R reference / ATR": "יעד ייחוס 2R / ATR",
  "RSI / relative volume": "RSI / מחזור יחסי", "SHORT checklist": "תנאים לשבירה",
  "Breakdown watch active": "שבירה במעקב", "LONG setup still active": "תבנית פריצה פעילה", "Downtrend required": "נדרשת מגמת ירידה",
  "Close < ": "סגירה מתחת ל־", " and volume ≥ 1.25×": " ומחזור ≥ 1.25×",
  "Needs close below ": "נדרשת סגירה מתחת ל־", "Needs volume ≥ 1.25×": "נדרש מחזור ≥ 1.25×",
  "Waiting for a fresh breakdown": "ממתין לשבירה חדשה", "LONG · breakout": "פריצה מאושרת",
  "SHORT · breakdown watch": "שבירה למעקב", "EXIT · failed breakout": "פסילה · פריצה נכשלה",
  "EXIT · trail": "פסילה · רמה נגררת", "EXIT · SMA 50": "פסילה · ממוצע 50",
  "My long position · manual": "הפוזיציה שלי · הזנה ידנית", " shares": " מניות",
  "Average entry / chart price": "מחיר כניסה / מחיר גרף", "Open P/L before fees": "רווח או הפסד לפני עמלות",
  "Exit review level": "רמה לבדיקת יציאה", "Latest confirmed close": "סגירה אחרונה",
  " · REVIEW EXIT": " · בדיקת יציאה",
  "Line colors": "צבעי הקווים", "SMA 20 · short average": "ממוצע 20 · קצר", "SMA 50 · medium average": "ממוצע 50 · בינוני",
  "SMA 200 · long trend": "ממוצע 200 · מגמה ארוכה", "20-bar resistance": "התנגדות 20 נרות", "20-bar support": "תמיכה 20 נרות",
  "Trailing stop": "סטופ נגרר", "2R target": "יעד 2R", "TP zone · take profit": "אזור TP · לקיחת רווח",
  "SL zone · stop loss": "אזור SL · סטופ לוס", "My entry price": "מחיר הכניסה שלי", "My exit review level": "רמת היציאה שלי",
  "Signal on the candle": "האיתות על הנר",
};

const localize = (source) => source.split("\n").map((line) => {
  if (/\b(?:input\.\w+|alertcondition|plotshape)\(/.test(line)) return line;
  return line.replace(/"([^"\\]*)"/g, (literal, key) =>
    Object.hasOwn(hebrew, key) ? `ui(${literal}, ${JSON.stringify(hebrew[key])})` : literal);
}).join("\n");

const decision = `// The current decision uses closed technical and weekly data.
chartTrendUp = barstate.isconfirmed ? up : up[1]
chartTrendDown = barstate.isconfirmed ? down : down[1]
lastBarBrokeOut = barstate.isconfirmed ? markLong : markLong[1]
lastBarInvalidated = barstate.isconfirmed ? markExit : markExit[1]
resistance20 = ta.highest(high, 20)
nextResistance = barstate.isconfirmed ? resistance20 : resistance20[1]
decisionRisk = reviewNow or lastBarInvalidated or status == -2
decisionReady = not na(lastClosePrice) and not na(status)
decisionEntry = decisionReady and status == 2 and lastBarBrokeOut
entryPlan = validChart and not positionActive and decisionEntry and not decisionRisk
maxEntry = entryPlan ? math.floor((entry + maxExtraAtr * lastAtr) / syminfo.mintick) * syminfo.mintick : na
plannedRisk = entryPlan ? maxEntry - effectiveExit : na
quantityReady = entryPlan and planCash > 0 and planRisk > 0 and maxEntry > 0 and plannedRisk > 0
plannedShares = quantityReady ? math.floor(math.min(planCash / maxEntry, planRisk / plannedRisk)) : na


decisionReason() =>
    if reviewNow
        ui("Close reached your review level", "הסגירה הגיעה לרמת הבדיקה שהגדרת")
    else if lastBarInvalidated
        ui("The latest close invalidated the breakout", "הסגירה האחרונה פסלה את הפריצה")
    else if status == -2
        ui("Two weak weekly closes", "שתי סגירות שבועיות חלשות")
    else if not decisionReady
        ui("Waiting for enough chart and weekly history", "ממתין למספיק נתונים בגרף ובשבועי")
    else if positionActive and not reviewEnabled
        ui("Set your exit review level in Inputs", "הגדר בהגדרות רמה לבדיקת יציאה")
    else if positionActive
        ui("Review if a candle closes at or below ", "בדוק יציאה אם נר נסגר ברמה או מתחת ל־") + price(reviewPrice)
    else if decisionEntry
        ui("Weekly trend and breakout agree", "מגמה שבועית חיובית ופריצה מאושרת")
    else if status != 2
        ui("Wait for two positive weekly closes", "ממתינים לשתי סגירות שבועיות חיוביות")
    else if longSetup
        ui("Existing breakout; wait for a new setup", "הפריצה כבר סומנה. מחכים לתבנית חדשה")
    else if not chartTrendUp
        ui("Wait for an uptrend on the chart", "ממתינים למגמת עלייה בטווח הגרף")
    else
        ui("Close above ", "סגירה מעל ") + price(nextResistance) + ui(" and volume at least 1.25× average", " ומחזור של פי 1.25 לפחות מהממוצע")

decisionAction() =>
    if reviewNow
        ui("REVIEW EXIT", "בדיקת יציאה")
    else if decisionRisk
        positionActive ? ui("REVIEW HOLDING", "בדוק את ההחזקה") : ui("AVOID NEW ENTRY", "להימנע מכניסה חדשה")
    else if positionActive
        ui("MONITOR HOLDING", "לעקוב אחר ההחזקה")
    else if entryPlan
        ui("REVIEW ENTRY", "אפשר לשקול כניסה")
    else
        ui("WAIT", "להמתין")
`;

const technical = pine("household-daily-indicator.pine")
  .replace(/\bshowPanel\b/g, "showTechnicalPanel")
  .replace(/\bpanel\b/g, "technicalPanel")
  .replace(/\bcell(?=\()/g, (word, offset, source) => source[offset - 1] === "." ? word : "technicalCell")
  .replace("table.new(position.top_right", "table.new(position.top_center")
  .replace("table.new(position.bottom_right", "table.new(position.bottom_left")
  .replaceAll("technicalPanel, 0, row, key", "technicalPanel, hebrewTables ? 1 : 0, row, key")
  .replaceAll("technicalPanel, 1, row, val", "technicalPanel, hebrewTables ? 0 : 1, row, val")
  .replaceAll("positionPanel, 0, row, key", "positionPanel, hebrewTables ? 1 : 0, row, key")
  .replaceAll("positionPanel, 1, row, val", "positionPanel, hebrewTables ? 0 : 1, row, val")
  .replace("table.cell(legend, 0, row, mark", "table.cell(legend, hebrewTables ? 1 : 0, row, mark")
  .replace("table.cell(legend, 1, row, name", "table.cell(legend, hebrewTables ? 0 : 1, row, name");

const investment = localize(pine("household-investment-indicator.pine")
  .replace(/^validChart = .*\n/m, "")
  .replace(/^price\(float x\) => .*\n/m, "")
  .replace(/^shade = .*\n/m, "")
  .replace(/^bgcolor\(.*\)\n/m, "")
  .replace(/\bshowPanel\b/g, "showInvestmentPanel")
  .replace("table.new(position.top_right, 2, 9", "table.new(position.top_right, 2, 15")
  .replace("panel, 0, row, key", "panel, hebrewTables ? 1 : 0, row, key")
  .replace("panel, 1, row, value", "panel, hebrewTables ? 0 : 1, row, value")
  .replace(/^( +cell\()(\d+)/gm, (_, start, row) => start + (Number(row) + 6)))
  .replace("if barstate.islast and showInvestmentPanel", `${decision}
if barstate.islast and showInvestmentPanel
    if validChart
        actionColor = decisionRisk ? #fbbf24 : entryPlan ? #6ee7b7 : #d1d5db
        cell(0, ui("Decision", "מה עושים עכשיו"), decisionAction(), actionColor)
        cell(1, ui("Why / next condition", "למה / מה מחכים שיקרה"), decisionReason())
        if positionActive
            exitText = reviewEnabled ? price(reviewPrice) : ui("Set manually", "יש להגדיר ידנית")
            cell(2, ui("My position · exit review", "הפוזיציה שלי · רמת בדיקת יציאה"), exitText, actionColor)
        else if entryPlan
            cell(2, ui("Signal price / max entry", "מחיר האיתות / תקרת כניסה"), price(entry) + " / " + price(maxEntry))
            cell(3, ui("Exit review after a close below", "בדיקת יציאה בסגירה מתחת ל־"), price(effectiveExit))
            cell(4, ui("Risk per share at max entry", "סיכון משוער למניה בתקרת הכניסה"), price(plannedRisk))
            quantityText = quantityReady ? str.tostring(plannedShares, "#") : ui("Set cash and risk in Inputs", "הזן סכום מזומן ותקציב סיכון בהגדרות")
            cell(5, ui("Max whole shares", "כמות מרבית במניות שלמות"), quantityText)`);

const trendBackground = `backgroundUp = trendBackgroundMode == "Chart trend" ? chartTrendUp : status == 2
backgroundDown = trendBackgroundMode == "Chart trend" ? chartTrendDown : status == -2
trendTint = backgroundUp ? color.new(#16a34a, trendTransparency) : backgroundDown ? color.new(#dc2626, trendTransparency) : na
bgcolor(validChart and trendBackgroundMode != "Off" ? trendTint : na, title = "Trend background")`;

const source = [
  "//@version=6",
  'indicator("Household Portfolio Signals v1.5", overlay = true, max_boxes_count = 500)',
  "// Built from the technical and investment indicators by scripts/build-tradingview-indicator.mjs.",
  "",
  'trendBackgroundMode = input.string("Chart trend", "Trend background", options = ["Chart trend", "Weekly trend", "Off"], group = "Background")',
  'trendTransparency = input.int(80, "Transparency", minval = 0, maxval = 100, group = "Background")',
  'hebrewTables = input.string("עברית", "Table language / שפת הטבלאות", options = ["עברית", "English"]) == "עברית"',
  'planCash = input.float(0, "Cash for this trade / מזומן לעסקה", minval = 0, group = "Action plan / תוכנית פעולה", tooltip = "In the chart currency. 0 disables the sizing estimate.")',
  'planRisk = input.float(0, "Risk budget / תקציב סיכון", minval = 0, group = "Action plan / תוכנית פעולה", tooltip = "In the chart currency. 0 disables the sizing estimate. Gaps and fees can exceed the estimate.")',
  'maxExtraAtr = input.float(0.5, "Max extra ATR / מרחק מרבי מהאיתות", minval = 0, step = 0.1, group = "Action plan / תוכנית פעולה")',
  "ui(string english, string hebrew) => hebrewTables ? hebrew : english",
  "",
  "// Signals use the chart interval.",
  localize(technical),
  "",
  "// The investment regime uses completed weekly candles.",
  investment,
  "",
  trendBackground,
  "",
].join("\n");

writeFileSync(new URL("household-portfolio-indicator.pine", research), source);
