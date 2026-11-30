// Telegram messages to the user's own chat through their bot (TELEGRAM_BOT_TOKEN from @BotFather, TELEGRAM_CHAT_ID of
// the chat with it). Off until both are set in .env. Only the stock catcher sends, and only signals of its own scan.
export const telegramEnabled = () => Boolean(process.env.TELEGRAM_BOT_TOKEN && process.env.TELEGRAM_CHAT_ID);

export const escapeHtml = (s) => String(s).replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");

export async function sendTelegram(html) {
  if (!telegramEnabled()) return false;
  try {
    const res = await fetch(`https://api.telegram.org/bot${process.env.TELEGRAM_BOT_TOKEN}/sendMessage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ chat_id: process.env.TELEGRAM_CHAT_ID, text: html, parse_mode: "HTML", disable_web_page_preview: true }),
      signal: AbortSignal.timeout(15000),
    });
    if (!res.ok) console.error("telegram:", res.status, (await res.text()).slice(0, 200));
    return res.ok;
  } catch (e) {
    console.error("telegram:", e.message);
    return false;
  }
}

// A chart image with an HTML caption (Telegram allows 1024 characters there).
export async function sendTelegramPhoto(png, captionHtml) {
  if (!telegramEnabled()) return false;
  try {
    const form = new FormData();
    form.append("chat_id", process.env.TELEGRAM_CHAT_ID);
    form.append("caption", captionHtml.slice(0, 1024));
    form.append("parse_mode", "HTML");
    form.append("photo", new Blob([png], { type: "image/png" }), "chart.png");
    const res = await fetch(`https://api.telegram.org/bot${process.env.TELEGRAM_BOT_TOKEN}/sendPhoto`, { method: "POST", body: form, signal: AbortSignal.timeout(30000) });
    if (!res.ok) console.error("telegram photo:", res.status, (await res.text()).slice(0, 200));
    return res.ok;
  } catch (e) {
    console.error("telegram photo:", e.message);
    return false;
  }
}
