// Headlines and summaries built only from what the outlets wrote. Nothing is invented:
// the default summary is made of whole sentences taken from the outlets' own standfirsts,
// each attributed to its outlet. The optional AI rewrite (ai.js) is checked against the same text.
import { splitSentences, cleanSpaces, normalizeText, hebrewKey } from './text.js';
import { HEADLINE_NOISE, SENSATIONAL, LOADED_WORDS } from './lexicon.js';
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
    if ((QUOTE_RE.test(lead) || loadedCount(lead)) && rest.split(/\s+/).length >= 3) t = rest;
  }
  t = normalizeText(t);
  for (const [re, to] of SOFTEN) t = t.replace(re, to);
  t = t.replace(LOADED_RE, '$1');
  t = cleanSpaces(t.replace(/\s+([,.:;])/g, '$1').replace(/,\s*,/g, ','))
    .replace(/^[|:,\-–\s]+|[|:,\-–\s]+$/g, '');
  return t;
}

function headlineCost(title) {
  const d = dryHeadline(title);
  const words = d.split(/\s+/).filter(Boolean).length;
  let c = sensationalScore(title) * 0.5 + loadedCount(d) * 3;
  if (words < 4) c += 3;
  if (/\?\s*$/.test(d)) c += 2;
  c += Math.abs(d.length - 60) / 40;
  return c;
}

export function pickHeadline(members) {
  const cands = members.filter((m) => m.kind !== 'analysis');
  const pool = cands.length ? cands : members;
  const best = [...pool].sort((a, b) => headlineCost(a.title) - headlineCost(b.title))[0];
  return { text: dryHeadline(best.title), from: best };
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
