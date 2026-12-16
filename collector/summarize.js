// Headlines and summaries built only from what the outlets wrote. Nothing is invented:
// the default summary is made of whole sentences taken from the outlets' own standfirsts,
// each attributed to its outlet. The optional AI rewrite (ai.js) is checked against the same text.
import { splitSentences, cleanSpaces, normalizeText, hebrewKey } from './text.js';
import { HEADLINE_NOISE, SENSATIONAL, LOADED_WORDS, READER_ADDRESS, FRAMING_LEADS } from './lexicon.js';
import { prep, claimSignals } from './classify.js';

export function sensationalScore(title) {
  const t = prep(title);
  let s = 0;
  for (const w of SENSATIONAL) if (t.includes(w)) s += 1;
  const quoted = (title.match(/"[^"]{6,}"/g) || []).join('').length;
  s += (quoted / Math.max(1, title.length)) * 2;
  if (/\?\s*$/.test(title)) s += 0.5;
  if (title.length > 120) s += 0.5;
  if (title.length < 25) s += 0.3;
  if (claimSignals({ title, description: '' }).titleHedge) s += 1; // prefer a headline that states what happened
  return s;
}

export function cleanHeadline(title) {
  let t = normalizeText(title);
  for (const re of HEADLINE_NOISE) t = t.replace(re, ' ');
  t = cleanSpaces(t).replace(/^[|:\-–\s]+|[|:\-–\s]+$/g, '');
  return t;
}

const QUOTE_RE = /["״“”„]/;
const LOADED_RE = new RegExp(`(^|[\\s,:;(\\-–])(?:[הו])?(?:${LOADED_WORDS.map((w) => w.replace(/[.*+?^${}()|[\\]\\\\]/g, '\\\\$&')).join('|')})(?=$|[\\s,.:;)\\-–])`, 'gi');

// A few loaded phrases have a plain equivalent; the rest are simply removed.
const SOFTEN = [
  [/(^|\s)([בלמכשהו]?)מסע(?:י)? ציד/g, '$1$2תקיפות'],
  [/(^|\s)([בלמכשהו]?)מרחץ דמים/g, '$1$2אירוע אלים'],
];

export function loadedCount(text) {
  return (normalizeText(text).match(LOADED_RE) || []).length;
}

// A dry, factual version of an outlet's headline: drops a quoted or loaded lead-in before a colon,
// drops quoted fragments that only add colour, and removes loaded words. Never adds words.
export function dryHeadline(title) {
  let t = cleanHeadline(title);
  // "lead-in: what happened" -> keep what happened when the lead-in is a quote or an emotional label.
  const colon = t.search(/[:]\s/);
  if (colon > 0) {
    const lead = t.slice(0, colon);
    const rest = t.slice(colon + 1).trim();
    if (rest.split(/\s+/).length >= 3) {
      if (QUOTE_RE.test(lead)) t = rest;
      else if (loadedCount(lead)) {
        // keep what the label says besides the colour ("כאוס בירושלים:" -> "בירושלים:")
        const left = cleanSpaces(normalizeText(lead).replace(LOADED_RE, '$1')).replace(/^[,\-–\s]+|[,\-–\s]+$/g, '');
        t = left && (left.split(/\s+/).length >= 2 || /^[בל]/.test(left)) ? `${left}: ${rest}` : rest;
      }
    }
  }
  t = normalizeText(t);
  for (const [re, to] of SOFTEN) t = t.replace(re, to);
  t = t.replace(LOADED_RE, '$1');
  t = cleanSpaces(t.replace(/\s+([,.:;])/g, '$1').replace(/,\s*,/g, ','))
    .replace(/^[|:,\-–\s]+|[|:,\-–\s]+$/g, '');
  return t;
}

const esc = (w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const READER_RE = new RegExp(`(^|[\\s,:;(\\-–])(?:[הוש]|כש)?(?:${READER_ADDRESS.map(esc).join('|')})(?=$|[\\s,.:;)\\-–?])`, 'i');
const FRAMING_RE = new RegExp(`^(?:${FRAMING_LEADS.map(esc).join('|')})(?=\\s|$)`);
const VAGUE_START_RE = /^(?:הוא|היא|הם|הן|זה|זו|זאת|כך|גם|אלא|בנוסף|עם זאת|מנגד|לדבריו|לדבריה|לדבריהם|לצד|ובהם|ביניהם|מה ש|כדי ל|מאחורי|אחד|אחת|שמונת|שני|שתי|שלושת)(?=\s)/;

export function readerAddress(text) {
  return READER_RE.test(normalizeText(text));
}

// Drops tail segments ("... - ואלה חדשות רעות לכיס שלנו", "... | כך תדעו אם אתם זכאים") that speak to the reader
// or only add colour, and a framing lead-in before a colon ("בזמן מלחמה: ...").
function trimTeasers(t) {
  const segs = t.split(/\s+[-–|]\s+/);
  while (segs.length > 1) {
    const last = segs[segs.length - 1];
    if (readerAddress(last) || loadedCount(last) || /^ו?(?:אלה|זה|זו|הנה)\s/.test(last) || /\?\s*$/.test(last)) segs.pop();
    else break;
  }
  t = segs.join(' - ');
  const colon = t.search(/:\s/);
  if (colon > 0) {
    const lead = t.slice(0, colon).trim();
    const rest = t.slice(colon + 1).trim();
    if (rest.split(/\s+/).length >= 4 && (FRAMING_RE.test(lead) || readerAddress(lead) || /\?\s*$/.test(lead))) t = rest;
  }
  return t;
}

// One plain line from a title or a standfirst sentence: no colour and no trailing full stop.
export function dryLine(text) {
  let t = dryHeadline(trimTeasers(cleanHeadline(text)));
  t = trimTeasers(t);
  // quote marks stay: they show the words are someone's, not ours
  const lead = t.match(/^([^,]{3,45}),\s+(.*)$/);
  if (lead && FRAMING_RE.test(lead[1]) && lead[2].split(/\s+/).length >= 4) t = lead[2]; // "בעקבות הקמת הממשלה, ..." -> what happened
  t = t.replace(/\s*(?:…|\.\.\.)\s*$/, '').replace(/[.。]\s*$/, '');
  return cleanSpaces(t).replace(/^[|:,\-–\s]+|[|:,\-–\s]+$/g, '');
}

// Shortens a long sentence at a clause boundary, keeping the part that says who did what.
function clip(t, max = 125) {
  if (t.length <= max) return t;
  const cuts = [...t.matchAll(/,\s|\s[-–]\s|;\s|\sוכן\s|\sאך\s|\sאולם\s/g)].map((m) => m.index).filter((i) => i >= 35 && i <= max);
  if (cuts.length) return t.slice(0, cuts[cuts.length - 1]).trim();
  return t;
}

function significantKeys(text) {
  return new Set(normalizeText(text).split(/[^א-תa-z0-9"']+/i).filter((w) => w.length >= 3).map((w) => hebrewKey(w)));
}

// Lower is better. A plain sentence that names who did what wins over a teaser headline.
export function lineCost(raw, line, { fromStandfirst = false, title = '' } = {}) {
  const words = line.split(/\s+/).filter(Boolean).length;
  let c = 0;
  c += loadedCount(raw) * 0.5 + loadedCount(line) * 4;
  if (readerAddress(raw)) c += 4;
  const quoted = (raw.match(/["“”„״][^"“”„״]{6,}["“”„״]/g) || []).join('').length;
  if (quoted / Math.max(1, raw.length) > 0.7) c += 6; // the whole line is a quote: says nothing about who said it
  else if (quoted) c += 1.5;
  if (/\?/.test(raw)) c += 3;
  if (VAGUE_START_RE.test(line)) c += 4;
  if (words < 5) c += 4;
  if (line.length > 140) c += 3;
  c += Math.abs(line.length - 80) / 40;
  if (/[:]/.test(line)) c += 0.7;
  if (fromStandfirst) {
    c -= 0.8; // standfirsts usually state the event plainly
    const tk = significantKeys(title);
    const overlap = [...significantKeys(line)].filter((k) => tk.has(k)).length;
    if (overlap === 0) c += 3; // a continuation sentence that makes no sense on its own
    else if (overlap === 1) c += 2; // shares one word with the headlines: may miss the main event
    if (/^[^א-תa-z]*[א-ת]+\s(?:ה)?(?:הוסיף|הוסיפה|ציין|ציינה|הסביר|הסבירה)/.test(line)) c += 2;
  } else {
    c += sensationalScore(raw) * 0.5;
  }
  return c;
}

// A line that cannot stand alone: only a quote, or too short to say who did what.
export function unclearLine(text) {
  const t = cleanSpaces(text || '');
  return /^["״“”„][^"״“”„]+["״“”„]$/.test(t) || t.split(/\s+/).length < 4;
}

export function pickHeadline(members) {
  const cands = members.filter((m) => m.kind !== 'analysis');
  const pool = cands.length ? cands : members;
  const options = [];
  const allTitles = members.map((m) => m.title).join(' ');
  for (const m of pool) {
    const tLine = clip(dryLine(m.title));
    options.push({ from: m, raw: m.title, text: tLine, cost: lineCost(m.title, tLine) });
    const first = usableSentences(m.description)[0];
    if (first) {
      const dLine = clip(dryLine(first));
      if (dLine.length >= 20) {
        let cost = lineCost(first, dLine, { fromStandfirst: true, title: allTitles });
        if (/(…|\.\.\.)\s*$/.test(cleanSpaces(m.description || '')) && usableSentences(m.description).length === 1) cost += 1.5;
        options.push({ from: m, raw: first, text: dLine, cost });
      }
    }
  }
  for (const o of options) if (o.from.lang && o.from.lang !== 'he') o.cost += 8; // Hebrew wording first
  options.sort((a, b) => a.cost - b.cost);
  const best = options[0];
  return { text: best.text, from: best.from };
}

function usableSentences(desc) {
  if (!desc) return [];
  let d = cleanSpaces(desc);
  const truncated = /(…|\.\.\.)\s*$/.test(d);
  let sents = splitSentences(d);
  if (truncated && sents.length > 1) sents = sents.slice(0, -1); // drop the cut-off sentence
  return sents
    .map((s) => s.replace(/^[•■\-\s]+/, '').trim())
    .filter((s) => s.length >= 15 && !/(לכתבה המלאה|קראו עוד|read more|continue reading|הצטרפו|לחצו כאן)/i.test(s))
    .map((s) => (/[.!?…"]$/.test(s) ? s : s + '.'));
}

const NUM_RE = /(\d+(?:[.,]\d+)?)/g;
export function numbersIn(text) {
  return new Set((normalizeText(text || '').match(NUM_RE) || []).map((n) => n.replace(',', '.')));
}

// Extractive summary: up to 4 whole sentences. The first outlet's standfirst leads;
// a sentence from another outlet is added only if it brings numbers the first did not have.
export function extractiveSummary(members, headlineFrom, maxSentences = 4) {
  const withDesc = members
    .map((m) => ({ m, sents: usableSentences(m.description) }))
    .filter((x) => x.sents.length);
  if (!withDesc.length) return { parts: [], text: '' };
  withDesc.sort((a, b) => (b.m === headlineFrom) - (a.m === headlineFrom)
    || (a.m.kind === 'analysis') - (b.m.kind === 'analysis')
    || b.sents.join(' ').length - a.sents.join(' ').length);
  const lead = withDesc[0];
  const parts = [];
  let chars = 0;
  for (const s of lead.sents) {
    if (parts.length >= 3 || chars + s.length > 420) break;
    parts.push({ text: s, sourceId: lead.m.sourceId, sourceName: lead.m.sourceName });
    chars += s.length;
  }
  const have = numbersIn(parts.map((p) => p.text).join(' ') + ' ' + headlineFrom.title);
  for (const other of withDesc.slice(1)) {
    if (parts.length >= maxSentences || other.m.sourceId === lead.m.sourceId) continue;
    const s = other.sents.find((x) => [...numbersIn(x)].some((n) => !have.has(n)) && x.length < 260);
    if (s) {
      parts.push({ text: s, sourceId: other.m.sourceId, sourceName: other.m.sourceName });
      for (const n of numbersIn(s)) have.add(n);
    }
  }
  return { parts, text: parts.map((p) => p.text).join(' ') };
}

// Count nouns whose numbers can be compared across outlets ("11 נפגעים" vs "9 נפגעים").
const COUNT_NOUNS = ['נפגעים', 'הרוגים', 'פצועים', 'נספים', 'לכודים', 'עצורים', 'נעצרו', 'מפגינים', 'חטופים', 'רקטות',
  'טילים', 'דירות', 'עובדים', 'שוטרים', 'חיילים', 'לוחמים', 'שקל', 'שקלים', 'דולר', 'מיליון', 'מיליארד', 'אחוז',
  'killed', 'injured', 'wounded', 'dead', 'arrested', 'protesters', 'rockets', 'missiles', 'percent'];
const NOUN_KEYS = new Map(COUNT_NOUNS.map((n) => [/[א-ת]/.test(n) ? hebrewKey(n) : n, n]));

export function sourceDifferences(members) {
  const bySource = new Map(); // nounKey -> Map(value -> Set(sourceName))
  const re = /(\d+(?:[.,]\d+)?)\s*(%|[א-תa-z"']+)/gi;
  for (const m of members) {
    const text = normalizeText(`${m.title} ${m.description || ''}`).toLowerCase();
    const seen = new Set();
    let x;
    while ((x = re.exec(text))) {
      let noun = x[2] === '%' ? 'אחוז' : x[2].replace(/["']/g, '');
      const key = /[א-ת]/.test(noun) ? hebrewKey(noun) : noun.replace(/s$/, '');
      const k = NOUN_KEYS.has(key) ? key : (NOUN_KEYS.has(key + 's') ? key + 's' : null);
      if (!k) continue;
      const sig = k + ':' + x[1];
      if (seen.has(sig)) continue;
      seen.add(sig);
      if (!bySource.has(k)) bySource.set(k, new Map());
      const vals = bySource.get(k);
      if (!vals.has(x[1])) vals.set(x[1], new Set());
      vals.get(x[1]).add(m.sourceName);
    }
  }
  const diffs = [];
  for (const [k, vals] of bySource) {
    if (vals.size < 2) continue;
    const entries = [...vals.entries()].map(([value, s]) => ({ value, sources: [...s] }));
    const allSources = new Set(entries.flatMap((e) => e.sources));
    if (allSources.size < 2) continue; // one outlet updating its own count is not a disagreement
    // Only a disagreement if at least two different outlets give different values.
    const owners = entries.map((e) => e.sources.join(','));
    if (new Set(owners).size < 2) continue;
    diffs.push({ what: NOUN_KEYS.get(k), values: entries });
  }
  return diffs;
}
