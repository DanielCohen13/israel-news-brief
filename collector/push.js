// Sends a push notification only for an exceptional story (see isPushWorthy in rank.js),
// at most MAX_PUSH_PER_DAY a day and never twice for the same story.
// Needs the secrets VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY and PUSH_SUBSCRIPTIONS (JSON array).
export const MAX_PUSH_PER_DAY = 3;

export async function sendPushes(stories, state, env, log = console.log, now = Date.now()) {
  const pub = env.VAPID_PUBLIC_KEY;
  const priv = env.VAPID_PRIVATE_KEY;
  let subs = [];
  try { subs = JSON.parse(env.PUSH_SUBSCRIPTIONS || '[]'); } catch { log('push: PUSH_SUBSCRIPTIONS is not valid JSON'); }
  if (!Array.isArray(subs)) subs = [subs];
  if (!pub || !priv || !subs.length || !stories.length) return { sent: 0, skipped: 'not configured or nothing to send' };

  const day = new Date(now).toISOString().slice(0, 10);
  state.push = state.push || { day, count: 0, sentIds: [] };
  if (state.push.day !== day) { state.push.day = day; state.push.count = 0; }

  let webpush;
  try { const mod = await import('web-push'); webpush = mod.default || mod; } catch {
    log('push: the web-push package is not installed (npm ci)');
    return { sent: 0, skipped: 'web-push missing' };
  }
  webpush.setVapidDetails(env.VAPID_SUBJECT || 'mailto:noreply@example.invalid', pub, priv);

  let sent = 0;
  for (const s of stories) {
    if (state.push.count >= MAX_PUSH_PER_DAY) break;
    if (state.push.sentIds.includes(s.id)) continue;
    const payload = JSON.stringify({
      title: `מבזק חשוב · ${s.categoryLabel}`,
      body: s.headline,
      id: s.id,
      url: `./#story-${s.id}`,
    });
    let ok = false;
    for (const sub of subs) {
      try {
        await webpush.sendNotification(sub, payload, { TTL: 3600, urgency: 'high' });
        ok = true;
      } catch (e) {
        log(`push: delivery failed (${e.statusCode || e.message}). If 404/410, the subscription expired: subscribe again in the app.`);
      }
    }
    if (ok) {
      state.push.count++;
      state.push.sentIds = [...state.push.sentIds.slice(-200), s.id];
      sent++;
    }
  }
  return { sent };
}
