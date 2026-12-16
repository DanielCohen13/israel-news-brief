// Israel News Brief: the app shell. Reads data/news.json (written once an hour by the
// scheduled collector), keeps the last copy for offline use and remembers what you have seen.
const DATA_URL = 'data/news.json';
const LS = { news: 'inb.news', seen: 'inb.seen', theme: 'inb.theme', cat: 'inb.cat', lastSeenAt: 'inb.lastSeenAt' };
const CATS = [
  ['all', 'הכול'], ['security', 'ביטחון'], ['politics', 'ממשלה ופוליטיקה'], ['religion_state', 'דת ומדינה'],
  ['health', 'בריאות'], ['economy', 'כלכלה'],
];
const SUBS = {
  cost_of_living: 'יוקר המחיה', tax_budget: 'מסים ותקציב', rates_inflation: 'ריבית ואינפלציה', labor: 'שוק העבודה',
  housing: 'דיור ונדל"ן', capital_market: 'שוק ההון', tech: 'הייטק', energy: 'אנרגיה', consumer: 'צרכנות',
  pension_welfare: 'פנסיה וביטוח לאומי',
};
const LABEL_HELP = {
  fact: 'הדיווח מבוסס על עובדות שהמקורות מציגים כעובדות',
  claim: 'זו טענה של גורם מסוים, או דיווח שלא אומת בידי מקורות נוספים',
  official: 'הודעה רשמית של גוף ממשלתי',
};

const $ = (s) => document.querySelector(s);
const el = (tag, attrs = {}, ...kids) => {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k === 'class') n.className = v;
    else if (k === 'text') n.textContent = v;
    else if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
    else n.setAttribute(k, v === true ? '' : v);
  }
  for (const k of kids.flat()) if (k != null && k !== false) n.append(k.nodeType ? k : document.createTextNode(k));
  return n;
};

const state = {
  data: null,
  cat: localStorage.getItem(LS.cat) || 'all',
  sub: null,
  seen: JSON.parse(localStorage.getItem(LS.seen) || '{}'), // id -> version
  sessionSeen: new Set(),
  online: navigator.onLine,
  fromCache: false,
};

// ---------- time ----------
const tz = 'Asia/Jerusalem';
const fmtTime = new Intl.DateTimeFormat('he-IL', { hour: '2-digit', minute: '2-digit', timeZone: tz });
const fmtDay = new Intl.DateTimeFormat('he-IL', { weekday: 'short', day: 'numeric', month: 'short', timeZone: tz });
function dayKey(d) { return new Intl.DateTimeFormat('en-CA', { timeZone: tz }).format(d); }
function when(iso) {
  const d = new Date(iso);
  const t = fmtTime.format(d);
  return dayKey(d) === dayKey(new Date()) ? t : `${fmtDay.format(d)}, ${t}`;
}
function ago(iso) {
  const m = Math.round((Date.now() - Date.parse(iso)) / 60000);
  if (m < 1) return 'עכשיו';
  if (m < 60) return `לפני ${m} דק'`;
  const h = Math.floor(m / 60);
  if (h < 24) return h === 1 ? 'לפני שעה' : h === 2 ? 'לפני שעתיים' : `לפני ${h} שעות`;
  const d = Math.floor(h / 24);
  return d === 1 ? 'אתמול' : `לפני ${d} ימים`;
}

// ---------- data ----------
async function load({ manual = false } = {}) {
  const btn = $('#refreshBtn');
  btn.classList.add('spin');
  const prev = state.data;
  try {
    const res = await fetch(`${DATA_URL}?t=${Date.now()}`, { cache: 'no-store' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    state.data = data;
    state.fromCache = false;
    try { localStorage.setItem(LS.news, JSON.stringify(data)); } catch {}
    if (manual) {
      // A manual refresh moves on: what you already saw on screen drops off the list.
      state.sessionSeen.clear();
      const fresh = data.stories.filter(isNewForMe).length;
      toast(fresh ? `${Math.min(fresh, data.showMax || 15)} ידיעות חדשות` : 'אין ידיעות חדשות מאז הבדיקה הקודמת');
    }
  } catch (e) {
    if (!state.data) {
      const cached = localStorage.getItem(LS.news);
      if (cached) { state.data = JSON.parse(cached); state.fromCache = true; }
    } else state.fromCache = true;
    if (manual) toast(navigator.onLine ? 'לא הצלחתי לטעון עדכון. מוצגת הגרסה האחרונה שנשמרה.' : 'אין חיבור לאינטרנט. מוצגות החדשות האחרונות שנשמרו.');
  } finally {
    btn.classList.remove('spin');
  }
  render();
}

// ---------- status ----------
function renderStatus() {
  const d = state.data;
  const dot = $('#statusDot');
  const txt = $('#statusText');
  dot.className = 'dot';
  if (!d) { txt.textContent = state.online ? 'טוען…' : 'אין חיבור ואין נתונים שמורים'; dot.classList.add('bad'); return; }
  const age = (Date.now() - Date.parse(d.generatedAt)) / 60000;
  const okSources = d.sources.filter((s) => s.ok).length;
  if (d.mode === 'fixtures') {
    txt.textContent = `תמונת מצב · ${when(d.generatedAt)}`;
    return;
  }
  let status = 'מעודכן';
  if (!state.online) { dot.classList.add('bad'); status = 'לא מקוון'; }
  else if (age <= 80) dot.classList.add('ok');
  else if (age <= 150) { dot.classList.add('warn'); status = 'העדכון מתעכב'; }
  else { dot.classList.add('bad'); status = 'לא עודכן לאחרונה'; }
  txt.textContent = `${status} · עודכן ${when(d.generatedAt)} (${ago(d.generatedAt)}) · ${okSources} מקורות`;
}

function renderBanner() {
  const b = $('#banner');
  const d = state.data;
  b.hidden = true;
  b.className = 'banner';
  if (!state.online || state.fromCache) {
    b.hidden = false;
    b.classList.add('offline');
    b.textContent = state.online ? 'לא הצלחתי להגיע לשרת. מוצגות החדשות האחרונות שנשמרו במכשיר.' : 'אין חיבור לאינטרנט. מוצגות החדשות האחרונות שנשמרו במכשיר.';
  } else if (d?.mode === 'fixtures') {
    b.hidden = false;
    b.textContent = `תצוגה מקדימה: אלה כותרות אמיתיות שנאספו ב-${fmtDay.format(new Date(d.generatedAt))} ב-${fmtTime.format(new Date(d.generatedAt))} מ-${d.sources.filter((s) => s.ok).length} מקורות. אחרי ההתקנה המערכת מתעדכנת לבד פעם בשעה.`;
  }
}

// ---------- chips ----------
function renderChips() {
  const stories = state.visible || (state.data?.stories || []).filter(isNewForMe);
  const counts = {};
  for (const s of stories) counts[s.category] = (counts[s.category] || 0) + 1;
  const chips = $('#chips');
  chips.replaceChildren(...CATS.map(([id, label]) => el('button', {
    class: 'chip', 'aria-pressed': String(state.cat === id),
    onclick: () => { state.cat = id; state.sub = null; localStorage.setItem(LS.cat, id); render(); window.scrollTo({ top: 0 }); },
  }, label, id !== 'all' && counts[id] ? el('span', { class: 'n', text: counts[id] }) : null)));
  const sub = $('#subchips');
  const subsPresent = [...new Set(stories.filter((s) => s.category === 'economy' && s.subtopic).map((s) => s.subtopic))];
  sub.hidden = !(state.cat === 'economy' && subsPresent.length);
  if (!sub.hidden) {
    sub.replaceChildren(
      el('button', { class: 'chip', 'aria-pressed': String(!state.sub), onclick: () => { state.sub = null; render(); } }, 'כל הכלכלה'),
      ...subsPresent.map((id) => el('button', { class: 'chip', 'aria-pressed': String(state.sub === id), onclick: () => { state.sub = id; render(); } }, SUBS[id] || id)),
    );
  }
}

// ---------- cards ----------
// One dry line per story: what happened, plus a small grey line with topic, time and who reported it.
function card(s) {
  const seenVersion = state.seen[s.id];
  const isUpdatedForMe = seenVersion && seenVersion !== s.version;
  const lang = s.lang === 'en' ? 'en' : 'he';
  const names = [...new Set(s.sources.map((x) => x.name))];
  const meta = el('div', { class: 'card-top' },
    s.flash ? el('span', { class: 'badge flash', text: 'מבזק חשוב' }) : null,
    el('span', { class: 'cat', text: s.subtopicLabel ? `${s.categoryLabel} · ${s.subtopicLabel}` : s.categoryLabel }),
    el('span', { class: 'sep', text: '·' }),
    el('time', { datetime: s.publishedAt, title: `פורסם לראשונה ${when(s.publishedAt)}` }, when(s.publishedAt)),
    s.label === 'claim' || s.label === 'official' ? el('span', { class: `badge ${s.label}`, title: LABEL_HELP[s.label], text: s.labelText }) : null,
    s.differences?.length ? el('span', { class: 'badge diff', title: 'המקורות מדווחים מספרים שונים', text: 'פרטים שונים בין המקורות' }) : null,
    isUpdatedForMe ? el('span', { class: 'badge upd', text: 'עודכן' }) : null,
  );
  return el('article', { class: `card${s.flash ? ' flash' : ''}`, id: `story-${s.id}`, 'data-id': s.id, 'data-version': s.version },
    meta,
    el('h2', { lang, text: s.headline }),
    el('p', { class: 'by', text: names.slice(0, 4).join(' · ') + (names.length > 4 ? ` +${names.length - 4}` : '') }),
  );
}

// A story counts as new for you until you have seen this version of it (a material update makes a new version).
function isNewForMe(s) {
  return state.seen[s.id] !== s.version || state.sessionSeen.has(s.id);
}

function render() {
  renderStatus();
  renderBanner();
  renderChips();
  const list = $('#list');
  const d = state.data;
  if (!d) {
    list.replaceChildren(...Array.from({ length: 4 }, () => el('div', { class: 'skeleton' })));
    return;
  }
  const max = d.showMax || 15;
  // Only what happened since you last looked, best first, up to 15.
  let stories = d.stories.filter(isNewForMe).sort((a, b) => b.scores.final - a.scores.final).slice(0, max);
  state.visible = stories;
  if (state.cat !== 'all') stories = stories.filter((s) => s.category === state.cat);
  if (state.sub) stories = stories.filter((s) => s.subtopic === state.sub);
  const last = localStorage.getItem(LS.lastSeenAt);
  const empty = state.visible.length
    ? 'אין ידיעות חדשות בתחום הזה מאז הבדיקה הקודמת.'
    : `אין ידיעות חדשות מאז הבדיקה הקודמת${last ? ` (${when(last)})` : ''}.`;
  list.replaceChildren(...(stories.length ? stories.map(card) : [el('p', { class: 'empty', text: empty })]));
  $('#foot').textContent = `מוצגות רק ידיעות שלא ראית · נבחרו מתוך ${d.stats.fetched} כתבות ב-${d.sources.filter((s) => s.ok).length} מקורות`;
  observe();
}

// Mark a story as seen after it has been on screen for a moment.
let io;
function observe() {
  io?.disconnect();
  if (!('IntersectionObserver' in window)) return;
  const timers = new Map();
  io = new IntersectionObserver((entries) => {
    for (const e of entries) {
      const id = e.target.dataset.id;
      if (e.isIntersecting) {
        timers.set(id, setTimeout(() => {
          state.seen[id] = e.target.dataset.version;
          state.sessionSeen.add(id);
          try { localStorage.setItem(LS.lastSeenAt, new Date().toISOString()); } catch {}
          const keep = new Set((state.data?.stories || []).map((s) => s.id));
          for (const k of Object.keys(state.seen)) if (!keep.has(k) && Object.keys(state.seen).length > 300) delete state.seen[k];
          try { localStorage.setItem(LS.seen, JSON.stringify(state.seen)); } catch {}
        }, 1500));
      } else clearTimeout(timers.get(id));
    }
  }, { threshold: 0.6 });
  document.querySelectorAll('#list .card').forEach((c) => io.observe(c));
}

// ---------- toast ----------
let toastTimer;
function toast(msg) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), 2800);
}

// ---------- info sheet ----------
function section(title, ...kids) { return [el('h3', { text: title }), ...kids]; }
function ul(items) { return el('ul', {}, items.map((x) => el('li', {}, x))); }

async function openSheet() {
  const d = state.data;
  const body = $('#sheetBody');
  const theme = localStorage.getItem(LS.theme) || 'auto';
  const setTheme = (t) => {
    localStorage.setItem(LS.theme, t);
    if (t === 'auto') delete document.documentElement.dataset.theme; else document.documentElement.dataset.theme = t;
    openSheet();
  };
  const w = d?.weights || { importance: 0.3, impact: 0.25, severity: 0.2, reliability: 0.15, recency: 0.1 };
  const wl = { importance: 'חשיבות ציבורית', impact: 'השפעה על אזרחי ישראל', severity: 'חומרת האירוע', reliability: 'אמינות ואימות', recency: 'עדכניות' };
  body.replaceChildren(
    ...section('מראה',
      el('div', { class: 'seg', role: 'group', 'aria-label': 'ערכת צבע' },
        [['auto', 'אוטומטי'], ['light', 'בהיר'], ['dark', 'כהה']].map(([k, l]) => el('button', { 'aria-pressed': String(theme === k), onclick: () => setTheme(k) }, l)))),
    ...section('ידיעות שכבר ראית',
      el('p', { text: 'אם סימנתי בטעות ידיעות כנקראו, אפשר להציג שוב את כל הידיעות של היממה האחרונה.' }),
      el('button', { class: 'btn', onclick: () => {
        state.seen = {}; state.sessionSeen.clear();
        try { localStorage.removeItem(LS.seen); } catch {}
        $('#sheet').close(); render(); toast('כל הידיעות מוצגות שוב');
      } }, 'להציג שוב את כל הידיעות')),
    ...section('מקורות',
      el('div', { class: 'rows' },
        (d?.sources || []).map((s) => el('div', { class: 'row' },
          el('span', {}, s.name, s.international ? ' (בינלאומי)' : '', s.official ? ' (רשמי)' : ''),
          el('span', { class: 'why', text: s.ok ? `מחובר · ${s.items} כתבות בבדיקה האחרונה` : (d.mode === 'fixtures' ? 'לא נכלל בתמונת המצב הזו' : `לא זמין כרגע (${s.error})`) }))),
        (d?.notConnected || []).map((s) => el('div', { class: 'row' }, el('span', { text: s.name }), el('span', { class: 'why', text: `לא מחובר: ${s.reason}` }))))),
    ...section('תדירות עדכון',
      el('p', { text: 'שירות מתוזמן בענן (GitHub Actions) בודק את כל המקורות פעם בשעה, גם כשהטלפון סגור. בפועל ההרצה יכולה להתעכב בכמה דקות בשעות עומס. כפתור הרענון טוען מיד את הגרסה האחרונה שנאספה.' })),
    ...section('איך נבחרות הידיעות',
      el('p', { text: 'כתבות על אותו אירוע מאוחדות לידיעה אחת. כל ידיעה מקבלת ציון לפי חמישה רכיבים, ומוצגות עד 15 הידיעות עם הציון הגבוה מבין אלה שעוד לא ראית:' }),
      el('div', { class: 'weights' }, Object.entries(w).flatMap(([k, v]) => [
        el('span', { text: wl[k] }), el('div', { class: 'bar' }, (() => { const i = el('i'); i.style.width = `${Math.round(v * 100 / 0.3)}%`; return i; })()), el('span', { text: `${Math.round(v * 100)}%` })])),
      ul([
        'חשיבות: בכמה כלי תקשורת שונים האירוע מסוקר, והאם מוסד מדינה קיבל החלטה (ממשלה, כנסת, בג"ץ, בנק ישראל ועוד).',
        'השפעה: האם הנושא נוגע לחיי היומיום, כמו מחירים, ריבית, מסים, מילואים, תרופות או הנחיות לציבור.',
        'חומרה: מילות אירוע כמו הרוגים, פיגוע, אזעקות או משבר.',
        'אמינות: עולה כשכמה מקורות מאשרים, יורדת כשהניסוח מסויג ("לטענת", "לפי דיווח") או כשמדובר בבלעדי של מקור יחיד.',
        'עדכניות: הציון יורד בהדרגה, וחצי ממנו אובד אחרי 6 שעות.',
        'רק ידיעות: טורי דעה, ניתוחים, פרשנות ותוכן שיווקי לא מוצגים בכלל.',
        'בכל פתיחה מוצגות רק ידיעות שקרו מאז הבדיקה הקודמת שלך. ידיעה נחשבת נקראה אחרי שהופיעה על המסך שנייה וחצי, וחוזרת רק אם השתנה בה משהו מהותי.',
      ])),
    ...section('איך נשמרת הניטרליות',
      ul([
        'לכל המקורות אותו משקל. אף כלי תקשורת לא מקבל עדיפות או עונש בגלל עמדתו.',
        'רשימות המילים שקובעות תחום וחשיבות כוללות רק מוסדות, נושאים ומילות אירוע. אין בהן שמות של מפלגות או פוליטיקאים, ובדיקה אוטומטית נכשלת אם מישהו מוסיף כאלה.',
        'כל ידיעה היא שורה אחת יבשה. מילים טעונות ומלחיצות (כמו "בהול", "מדאיג", "דרמטי"), ציטוטים בפתיח וסימני קריאה מוסרים.',
        'לא מוסיפים פרטים שלא הופיעו במקורות.',
        'כשהמקורות מדווחים מספרים שונים, מופיע סימון "פרטים שונים בין המקורות".',
        'טענה של גורם אחד או דיווח שלא אומת מסומנים "טענה שלא אומתה". הודעה של גוף ממשלתי מסומנת "הודעה רשמית".',
      ])),
    ...section('מה פירוש התוויות', ul(Object.entries(LABEL_HELP).map(([k, v]) => `${({ fact: 'דיווח עובדתי', claim: 'טענה שלא אומתה', official: 'הודעה רשמית' })[k]}: ${v}.`))),
    ...section('התראות', ...(await pushSection())),
    ...section('מגבלות של אייפון ואנדרואיד',
      ul([
        'אייפון: התראות Push עובדות רק אחרי "הוספה למסך הבית" ב-Safari, ורק ב-iOS 16.4 ומעלה. אין רענון ברקע לאפליקציות רשת, ולכן החדשות נאספות בענן ומתעדכנות כשפותחים את האפליקציה.',
        'אייפון: אם לא פותחים את האפליקציה כמה שבועות, iOS עלול למחוק את הנתונים השמורים במכשיר. החדשות עצמן נשמרות בענן ולא הולכות לאיבוד.',
        'אנדרואיד (Chrome): התקנה והתראות עובדות היטב. מצב חיסכון בסוללה יכול לעכב התראות.',
        'בשני המכשירים: מסך הפתיחה והפתיחה במסך מלא נקבעים על ידי מערכת ההפעלה, ויכולים להיראות קצת שונה בין דגמים.',
      ])),
    ...section('מגבלות המערכת',
      ul([
        'כאן חדשות וכלכליסט לא מחוברים: אין להם פיד RSS זמין, ואיסוף מהאתר שלא דרכו אינו מורשה. Reuters ו-AP דורשים חוזה בתשלום, ולכן משמש BBC News לחדשות עולם.',
        'הסיווג והתוויות מבוססים על כללים שקופים, לא על הבנת טקסט מלאה. לפעמים ניתוח יעבור כדיווח, או ששתי כתבות על אותו אירוע לא יאוחדו.',
        'כתבות באנגלית (ג\'רוזלם פוסט, BBC) לא מתאחדות עם כתבות בעברית על אותו אירוע.',
        'בלי AI, השורה היא כותרת של אחד המקורות אחרי ניקוי מילים טעונות, ולא תמיד משפט שלם. עם AI (בתשלום) כל שורה מנוסחת מחדש כמשפט יבש אחד.',
      ])),
  );
  const dlg = $('#sheet');
  if (!dlg.open) dlg.showModal();
}

// ---------- push ----------
async function pushSection() {
  const out = [];
  const supported = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
  const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone;
  const isIOS = /iphone|ipad|ipod/i.test(navigator.userAgent);
  out.push(el('p', { text: 'התראה נשלחת רק על ידיעה חריגה: אירוע חמור שמאומת בשני מקורות לפחות או בהודעה רשמית, ולא יותר משלוש ביום.' }));
  if (isIOS && !standalone) { out.push(el('p', { text: 'באייפון: קודם מוסיפים את האפליקציה למסך הבית (Safari ← שיתוף ← "הוספה למסך הבית"), ואז מפעילים התראות מתוכה.' })); return out; }
  if (!supported) { out.push(el('p', { text: 'הדפדפן הזה לא תומך בהתראות Push.' })); return out; }
  let cfg = {};
  try { cfg = await (await fetch('config.json', { cache: 'no-store' })).json(); } catch {}
  const key = cfg.vapidPublicKey;
  if (!key) {
    out.push(el('p', { text: 'ההתראות עוד לא הוגדרו בשרת. כדי להפעיל אותן צריך ליצור מפתחות פעם אחת (הוראות בקובץ README). אפשר ליצור אותם כאן, במכשיר שלך, בלי לשלוח אותם לשום מקום:' }));
    const area = el('textarea', { class: 'code', readonly: true, hidden: true, 'aria-label': 'מפתחות VAPID' });
    out.push(el('button', { class: 'btn', onclick: async () => { area.value = await makeVapidKeys(); area.hidden = false; } }, 'יצירת מפתחות'), area);
    return out;
  }
  const reg = await navigator.serviceWorker.ready;
  const sub = await reg.pushManager.getSubscription();
  const area = el('textarea', { class: 'code', readonly: true, hidden: !sub, 'aria-label': 'פרטי המנוי להתראות' });
  if (sub) area.value = JSON.stringify(sub);
  out.push(el('button', { class: 'btn primary', onclick: async () => {
    const perm = await Notification.requestPermission();
    if (perm !== 'granted') { toast('ההרשאה להתראות לא ניתנה'); return; }
    const s = sub || await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64uToBytes(key) });
    area.value = JSON.stringify(s);
    area.hidden = false;
    try { await navigator.clipboard.writeText(area.value); toast('פרטי המנוי הועתקו'); } catch {}
  } }, sub ? 'הצגת פרטי המנוי' : 'הפעלת התראות'));
  out.push(el('p', { text: 'אחרי ההפעלה, מעתיקים את הטקסט שמופיע כאן לסוד PUSH_SUBSCRIPTIONS במאגר ב-GitHub (הוראות ב-README). הטקסט מאפשר רק לשלוח התראות למכשיר הזה.' }), area);
  return out;
}

function b64uToBytes(s) {
  const pad = '='.repeat((4 - (s.length % 4)) % 4);
  const b = atob((s + pad).replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(b, (c) => c.charCodeAt(0));
}
function bytesToB64u(buf) {
  return btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
async function makeVapidKeys() {
  const kp = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const pub = await crypto.subtle.exportKey('raw', kp.publicKey);
  const jwk = await crypto.subtle.exportKey('jwk', kp.privateKey);
  return `VAPID_PUBLIC_KEY=${bytesToB64u(pub)}\nVAPID_PRIVATE_KEY=${jwk.d}`;
}

// ---------- wiring ----------
$('#refreshBtn').addEventListener('click', () => load({ manual: true }));
$('#infoBtn').addEventListener('click', openSheet);
$('#sheetClose').addEventListener('click', () => $('#sheet').close());
$('#sheet').addEventListener('click', (e) => { if (e.target === e.currentTarget) e.currentTarget.close(); });
window.addEventListener('online', () => { state.online = true; load(); });
window.addEventListener('offline', () => { state.online = false; render(); });
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') {
    // Coming back to the app: what you saw earlier now counts as seen.
    state.sessionSeen.clear();
    const age = state.data ? Date.now() - Date.parse(state.data.generatedAt) : Infinity;
    if (age > 5 * 60000) load(); else render();
  }
});
setInterval(() => { if (document.visibilityState === 'visible') load(); }, 5 * 60000);
setInterval(renderStatus, 60000);

if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});

// Show the saved copy at once, then fetch the latest.
const cached = localStorage.getItem(LS.news);
if (cached) { try { state.data = JSON.parse(cached); state.fromCache = true; } catch {} }
render();
load().then(() => {
  const m = location.hash.match(/^#story-(.+)$/);
  if (m) document.getElementById(`story-${m[1]}`)?.scrollIntoView({ block: 'start' });
});
