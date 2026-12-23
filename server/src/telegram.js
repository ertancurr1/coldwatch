export function telegramNotifier({ telegramToken: token, telegramChat: chat }, log = console) {
  if (!token || !chat) {
    log.warn('[telegram] not configured: alerts appear only on the dashboard');
    return async () => {};
  }
  return async (text) => {
    try {
      const r = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ chat_id: chat, text }),
        signal: AbortSignal.timeout(10000),
      });
      if (!r.ok) log.error(`[telegram] HTTP ${r.status}: check the token and chat id`);
    } catch (e) {
      log.error(`[telegram] ${e.name}`);   // never log the URL: it contains the token
    }
  };
}
