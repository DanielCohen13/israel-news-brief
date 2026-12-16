import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { run } from '../collector/run.js';
import { parseFeed } from '../collector/rss.js';
import { decodeBody } from '../collector/fetch.js';
import { exclusionReason, itemKind, categorize } from '../collector/classify.js';
import { sourceDifferences, cleanHeadline, extractiveSummary, dryHeadline, dryLine, pickHeadline, loadedCount } from '../collector/summarize.js';
import { passesGuard } from '../collector/ai.js';

const FIX = new URL('./fixtures/feeds', import.meta.url).pathname;
const quiet = () => {};

async function snapshot(now = '2026-12-16T05:30:00Z', state = null) {
  const out = await mkdtemp(path.join(tmpdir(), 'inb-'));
  const res = await run({ out, fixtures: FIX, now, push: false, ai: false, state }, {}, quiet);
  return { res, out };
}

test('parses CDATA feeds and entity-escaped feeds', async () => {
  const ynet = parseFeed(await readFile(path.join(FIX, 'ynet.xml'), 'utf8'));
  assert.ok(ynet.length > 10);
  assert.ok(ynet.every((i) => i.title && i.link.startsWith('https://')));
  assert.ok(!ynet[0].description.includes('<'), 'HTML is stripped');
  const h = parseFeed(await readFile(path.join(FIX, 'haaretz.xml'), 'utf8'));
  assert.equal(h[0].author, 'עדי חשמונאי');
  assert.match(h[0].description, /מד"א/);
});

test('decodes UTF-16 and windows-1255 bodies', () => {
  const xml = '<?xml version="1.0" encoding="utf-16"?><rss><channel><item><title>שלום</title><link>https://x.test/a</link></item></channel></rss>';
  const buf = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(xml, 'utf16le')]);
  assert.equal(parseFeed(decodeBody(buf))[0].title, 'שלום');
  const legacy = Buffer.from('<?xml version="1.0" encoding="windows-1255"?><rss><channel><item><title>\xe0</title><link>https://x.test/b</link></item></channel></rss>', 'latin1');
  assert.equal(parseFeed(decodeBody(legacy))[0].title, 'א');
});

test('drops opinion, marketing, sport and weather; flags analysis', () => {
  const ynet = { id: 'ynet' };
  assert.equal(exclusionReason({ title: 'אין מקום לגזענות', description: '', link: 'https://www.ynet.co.il/news/article/yokra14991632' }, ynet), 'opinion');
  assert.equal(exclusionReason({ title: 'מבצע חורף | בשיתוף רשת', description: '', link: 'https://a.test/x' }, {}), 'marketing');
  assert.equal(exclusionReason({ title: 'x', description: '', link: 'https://www.haaretz.co.il/sport/nba/1' }, {}), 'section');
  assert.equal(exclusionReason({ title: 'הגשם יתחזק בלילה | התחזית', description: '', link: 'https://a.test/w' }, {}), 'weather');
  assert.equal(itemKind({ title: 'x', link: 'https://www.haaretz.co.il/news/politi/2026-12-16/ty-article/1' }, {}), 'analysis');
  assert.equal(itemKind({ title: 'העמקה בנושא איראן | מאחורי הקלעים', link: 'https://a.test/1' }, {}), 'analysis');
  assert.equal(itemKind({ title: 'הודעה', link: 'https://www.gov.il/x' }, { official: true }), 'official');
});

test('categorises by topic words', () => {
  assert.equal(categorize({ title: 'בנק ישראל הותיר את הריבית ללא שינוי', description: '' }).category, 'economy');
  assert.equal(categorize({ title: 'בנק ישראל הותיר את הריבית ללא שינוי', description: '' }).subtopic, 'rates_inflation');
  assert.equal(categorize({ title: 'משרד הבריאות: עלייה בתחלואת השפעת', description: '' }).category, 'health');
  assert.equal(categorize({ title: 'הכנסת אישרה סופית את החוק', description: '' }).category, 'politics');
  assert.equal(categorize({ title: 'חוק הגיוס: הדיון על פטור לבני ישיבות נדחה', description: '' }).category, 'religion_state');
  assert.equal(categorize({ title: 'צה"ל תקף יעדים של חיזבאללה בלבנון', description: '' }).category, 'security');
  assert.equal(categorize({ title: 'הגשם יתחזק בלילה', description: '' }), null);
});

test('snapshot run produces a ranked pool of news stories with sources and labels', async () => {
  const { res } = await snapshot();
  assert.ok(res.stories.length >= 10 && res.stories.length <= 40, `got ${res.stories.length}`);
  assert.equal(res.showMax, 5);
  for (const s of res.stories) {
    assert.ok(s.headline && s.sources.length >= 1 && s.sources.every((x) => x.url.startsWith('https://')));
    assert.ok(['fact', 'claim', 'official'].includes(s.label), 'no analysis or opinion items');
    assert.equal(s.summary, undefined, 'no summary text is published');
    assert.equal(loadedCount(s.headline), 0, `loaded word in: ${s.headline}`);
    assert.ok(!/^["״]/.test(s.headline), 'no quoted lead-in');
    assert.ok(['politics', 'religion_state', 'security', 'health', 'economy'].includes(s.category));
    assert.ok(!/!/.test(s.headline), 'no exclamation marks in headlines');
  }
  const sorted = [...res.stories].map((s) => s.scores.final);
  assert.deepEqual(sorted, [...sorted].sort((a, b) => b - a));
  // No opinion columns slip through.
  assert.ok(!res.stories.some((s) => s.sources.some((x) => /yokra1499(2454|1838|2261|1632|2305|1585)/.test(x.url))));
});

test('clusters the same event across outlets', async () => {
  const { res } = await snapshot();
  const sec = res.stories.find((s) => s.sources.some((x) => x.url.includes('article-1399048')));
  assert.ok(sec, 'military secretary story present');
  const names = new Set(sec.sources.map((x) => x.source));
  assert.ok(names.has('maariv') && names.has('ynet'), `got ${[...names]}`);
  const cab = res.stories.find((s) => s.sources.some((x) => x.url.includes('bkuzmwy11mx')));
  assert.ok(cab, 'first cabinet meeting present');
  // A behind-the-scenes piece is analysis, which is left out entirely.
  assert.ok(!res.stories.some((s) => s.sources.some((x) => x.url.includes('9b0840647da72a1033'))));
  // A story is never listed twice.
  const urls = res.stories.flatMap((s) => s.sources.map((x) => x.url));
  assert.equal(new Set(urls).size, urls.length);
});

test('a second run marks unchanged stories as seen and keeps their ids', async () => {
  const first = await snapshot();
  const second = await snapshot('2026-12-16T05:45:00Z', path.join(first.out, 'state.json'));
  const ids1 = new Set(first.res.stories.map((s) => s.id));
  const common = second.res.stories.filter((s) => ids1.has(s.id));
  assert.ok(common.length >= 8);
  assert.ok(common.every((s) => s.status === 'seen'));
});

test('reports disagreements between outlets instead of picking one', () => {
  const d = sourceDifferences([
    { sourceName: 'ynet', title: '11 נפגעים בשריפה', description: '' },
    { sourceName: 'N12', title: '9 נפגעים בשרפה', description: '' },
  ]);
  assert.equal(d.length, 1);
  assert.equal(d[0].what, 'נפגעים');
  assert.deepEqual(d[0].values.map((v) => v.value).sort(), ['11', '9']);
});

test('headline cleanup removes sensational tags', () => {
  assert.equal(cleanHeadline('בלעדי | מהחיסולים ועד הכסף הקטארי!'), 'מהחיסולים ועד הכסף הקטארי');
  assert.equal(cleanHeadline('הקבינט הראשון | מאחורי הקלעים'), 'הקבינט הראשון');
});

test('summary uses only source sentences', () => {
  const m = { sourceId: 'a', sourceName: 'A', title: 't', kind: 'news', description: 'משפט ראשון ארוך מספיק כדי להיכלל. משפט שני גם הוא ארוך מספיק.' };
  const s = extractiveSummary([m], m);
  assert.equal(s.text, 'משפט ראשון ארוך מספיק כדי להיכלל. משפט שני גם הוא ארוך מספיק.');
});

test('AI output with a number not in the sources is rejected', () => {
  const story = { sources: [{ title: '11 נפגעים בשריפה', description: 'אישה בת 79 נפגעה' }] };
  assert.equal(passesGuard(story, { headline: '11 נפגעים בשריפה בקריית מוצקין' }), true);
  assert.equal(passesGuard(story, { headline: '12 נפגעים בשריפה בקריית מוצקין' }), false);
});

test('headlines are dry: loaded words and quoted or emotional lead-ins are removed', () => {
  assert.equal(dryHeadline('"הזהרת מפני קריסת הצבא": המכתב הבהול של ארגוני מילואים לרמטכ"ל זמיר'), 'המכתב של ארגוני מילואים לרמטכ"ל זמיר');
  assert.equal(dryHeadline('נתונים מדאיגים: שלושה מיליון ישראלים חיים בעוני'), 'שלושה מיליון ישראלים חיים בעוני');
  assert.equal(dryHeadline('דרמה בכנסת: החוק אושר בקריאה שנייה ושלישית!'), 'בכנסת: החוק אושר בקריאה שנייה ושלישית');
  // A speaker before the colon is attribution, not colour: it stays.
  assert.equal(dryHeadline('נגיד בנק ישראל: הריבית תישאר ללא שינוי'), 'נגיד בנק ישראל: הריבית תישאר ללא שינוי');
  // Factual words that look strong stay (a casualty's condition is a fact).
  assert.equal(dryHeadline('פצוע קשה בתאונה בכביש 6'), 'פצוע קשה בתאונה בכביש 6');
});

test('AI headlines with loaded words or quotes are rejected', () => {
  const story = { sources: [{ title: 'הכנסת אישרה את התקציב', description: 'התקציב אושר ברוב של 61 חברי כנסת.' }] };
  assert.equal(passesGuard(story, { headline: 'הכנסת אישרה את התקציב ברוב של 61' }), true);
  assert.equal(passesGuard(story, { headline: 'אישור דרמטי לתקציב בכנסת' }), false);
  assert.equal(passesGuard(story, { headline: 'הכנסת אישרה את התקציב ברוב של 62' }), false);
});

test('teasers that speak to the reader or only frame the story are cut', () => {
  assert.equal(dryLine('הדולר מזנק לשיא של יותר משנה - ואלה חדשות רעות לכיס שלנו'), 'הדולר מזנק לשיא של יותר משנה');
  assert.equal(dryLine('המדינה מחלקת היום 647 מיליון שקל לאזרחים | כך תדעו אם אתם זכאים'), 'המדינה מחלקת היום 647 מיליון שקל לאזרחים');
  assert.equal(dryLine('בזמן מלחמה: האוצר יוזם הוצאה חדשה'), 'האוצר יוזם הוצאה חדשה');
  // A topic before the colon is context and stays.
  assert.equal(dryLine('מבצעי הקבלנים: בנק ישראל מבקש להאריך את המגבלות בשנה נוספת'), 'מבצעי הקבלנים: בנק ישראל מבקש להאריך את המגבלות בשנה נוספת');
});

test('a plain standfirst sentence wins over a quote-only or teaser headline', () => {
  const members = [{
    title: '"מעדיף ממשלת אחדות"', lang: 'he', kind: 'news', sourceName: 'סרוגים',
    description: 'ראש הממשלה איזנקוט אמר כי הוא מעדיף ממשלת אחדות רחבה. הדברים נאמרו בכנס.',
  }];
  assert.equal(pickHeadline(members).text, 'ראש הממשלה איזנקוט אמר כי הוא מעדיף ממשלת אחדות רחבה');
});


test('only news about Israel: a story abroad with nothing Israeli is left out', async () => {
  const { aboutIsrael } = await import('../collector/classify.js');
  assert.equal(aboutIsrael('אוקראינה: לפחות 7 הרוגים במתקפת טילים רוסית על קייב'), false);
  assert.equal(aboutIsrael('כמה מהר תקבל טורקיה F-35, ומה תעשה ישראל'), true);
  assert.equal(aboutIsrael('שריפה בבניין מגורים בקריית מוצקין'), true);
  assert.equal(aboutIsrael('הדולר מזנק לשיא של יותר משנה'), true);
});
