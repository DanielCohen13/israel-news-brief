// Turns clusters into ranked stories.
//
// score = 0.30·importance + 0.25·impact + 0.20·severity + 0.15·reliability + 0.10·recency
//
// None of the five parts looks at which outlet wrote a story or who appears in it:
// importance comes from how many outlets cover it and whether a state institution acted,
// impact and severity from topic and event words (lexicon.js), reliability from
// corroboration and hedged wording, recency from the clock.
import { CATEGORIES, ECONOMY_SUBTOPICS, SEVERITY, IMPACT, INSTITUTIONAL } from './lexicon.js';
import { prep, scoreTerms, maxTerm, claimSignals } from './classify.js';
import { pickHeadline, extractiveSummary, sourceDifferences, numbersIn } from './summarize.js';
import { hashString } from './text.js';

export const WEIGHTS = { importance: 0.30, impact: 0.25, severity: 0.20, reliability: 0.15, recency: 0.10 };
export const TOP_MAX = 15;
export const TOP_MIN = 10;
export const PER_CATEGORY_MAX = 5;
export const RECENCY_HALF_LIFE_H = 6;

const COVERAGE = [0, 0.35, 0.55, 0.7, 0.82, 0.9, 0.95, 1];
const clamp = (x, a = 0, b = 1) => Math.max(a, Math.min(b, x));

export const LABELS = {
  fact: 'דיווח עובדתי',
  claim: 'טענה שלא אומתה',
  analysis: 'ניתוח / פרשנות',
  official: 'הודעה רשמית',
};

function clusterCategory(members) {
  const total = {};
  for (const m of members) {
    if (!m.cat) continue;
    for (const [k, v] of Object.entries(m.cat.scores)) total[k] = (total[k] || 0) + v;
  }
  const ranked = Object.entries(total).sort((a, b) => b[1] - a[1]);
  if (!ranked.length || ranked[0][1] < 2.5 * Math.max(1, members.filter((m) => m.cat).length * 0.5)) {
    if (!ranked.length) return null;
  }
  const cat = ranked[0][0];
  const subs = {};
  for (const m of members) if (m.cat?.subtopic) subs[m.cat.subtopic] = (subs[m.cat.subtopic] || 0) + 1;
  const sub = cat === 'economy' ? (Object.entries(subs).sort((a, b) => b[1] - a[1])[0]?.[0] || null) : null;
  return { category: cat, subtopic: sub };
}

export function analyze(cluster, now, sourceById) {
  const members = cluster.items;
  const distinct = new Set(members.map((m) => m.sourceId));
  const n = distinct.size;
  const official = members.some((m) => m.kind === 'official');
  const allText = prep(members.map((m) => `${m.title} ${m.description || ''}`).join(' \n '));
  const titles = prep(members.map((m) => m.title).join(' \n '));

  const cc = clusterCategory(members);
  if (!cc) return null;

  // Importance: breadth of coverage + formal institutional action.
  const coverage = COVERAGE[Math.min(n, COVERAGE.length - 1)] + (official ? 0.1 : 0);
  const inst = clamp(scoreTerms(allText, INSTITUTIONAL).score);
  const importance = clamp(0.6 * coverage + 0.4 * inst);

  // Impact on people in Israel.
  const impact = clamp(0.15 + 0.85 * (1 - Math.exp(-scoreTerms(allText, IMPACT).score / 0.9)));

  // Severity: the gravest event word, headline words count fully, standfirst words at 80%.
  const severity = clamp(Math.max(0.15, maxTerm(titles, SEVERITY), maxTerm(allText, SEVERITY) * 0.8));

  // Reliability: corroboration up, hedging and single-source scoops down.
  const sig = members.map(claimSignals);
  const hedged = sig.filter((s) => s.titleHedge || s.hedges >= 2 || s.quoteShare >= 0.5).length / members.length;
  const scoop = members.some((m) => /(בלעדי|פרסום ראשון|exclusive)/i.test(m.title));
  let reliability = 0.5 + 0.12 * (n - 1) + (official ? 0.25 : 0) - 0.25 * hedged - (scoop && n === 1 ? 0.1 : 0);
  reliability = clamp(reliability, 0.1, 1);

  const times = members.map((m) => Date.parse(m.publishedAt)).filter(Number.isFinite);
  const latest = Math.max(...times);
  const earliest = Math.min(...times);
  const ageH = Math.max(0, (now - latest) / 3.6e6);
  const recency = Math.pow(0.5, ageH / RECENCY_HALF_LIFE_H);

  const kinds = members.map((m) => m.kind);
  const allAnalysis = kinds.every((k) => k === 'analysis');
  let label = 'fact';
  if (allAnalysis) label = 'analysis';
  else if (official && kinds.every((k) => k === 'official')) label = 'official';
  else if ((hedged >= 0.5 && n < 3) || (n === 1 && hedged > 0)) label = 'claim';

  const headline = pickHeadline(members);
  const summary = extractiveSummary(members, headline.from);
  const differences = sourceDifferences(members);

  let total = WEIGHTS.importance * importance + WEIGHTS.impact * impact + WEIGHTS.severity * severity
    + WEIGHTS.reliability * reliability + WEIGHTS.recency * recency;
  if (allAnalysis) total *= 0.7; // news first, commentary second
  const lang = members[0].lang;
  const intl = members.every((m) => sourceById[m.sourceId]?.international);
  const mentionsIsrael = /(ישראל|israel|israeli|idf|gaza|ירושלים|jerusalem)/i.test(allText);
  if (intl && !mentionsIsrael) total *= 0.8; // Israeli news gets priority, world news still appears

  const sources = [...members]
    .sort((a, b) => Date.parse(a.publishedAt) - Date.parse(b.publishedAt))
    .map((m) => ({
      source: m.sourceId, name: m.sourceName, title: m.title, url: m.link, publishedAt: m.publishedAt,
      description: (m.description || '').slice(0, 400),
      kind: m.kind, international: !!sourceById[m.sourceId]?.international,
    }));

  return {
    id: cluster.id,
    version: hashString(members.map((m) => m.id).sort().join('|')),
    category: cc.category,
    categoryLabel: CATEGORIES[cc.category].label,
    subtopic: cc.subtopic,
    subtopicLabel: cc.subtopic ? ECONOMY_SUBTOPICS[cc.subtopic].label : null,
    headline: headline.text,
    headlineSource: headline.from.sourceName,
    summary: summary.text,
    summaryParts: summary.parts,
    summaryBy: 'extract',
    lang,
    label,
    labelText: LABELS[label],
    sourceCount: n,
    differences,
    publishedAt: new Date(earliest).toISOString(),
    updatedAt: new Date(latest).toISOString(),
    sources,
    numbers: [...numbersIn(members.map((m) => `${m.title} ${m.description || ''}`).join(' '))],
    titleTokens: [...new Set(members.flatMap((m) => m.titleTokens))],
    scores: {
      importance: +importance.toFixed(3), impact: +impact.toFixed(3), severity: +severity.toFixed(3),
      reliability: +reliability.toFixed(3), recency: +recency.toFixed(3), total: +total.toFixed(4),
    },
    ageHours: +ageH.toFixed(2),
  };
}

// Compare a story with what was shown before and decide whether it changed materially.
export function materialChange(story, prev) {
  if (!prev) return { status: 'new' };
  const newSources = story.sources.filter((s) => !prev.sources.includes(s.source)).map((s) => s.name);
  const prevNums = new Set(prev.numbers || []);
  const newNumbers = story.numbers.filter((x) => !prevNums.has(x));
  const prevTok = new Set(prev.titleTokens || []);
  const newTok = story.titleTokens.filter((t) => !prevTok.has(t));
  const sevJump = story.scores.severity - (prev.severity || 0) >= 0.2;
  const material = sevJump || (newSources.length > 0 && newNumbers.length > 0) || newTok.length >= 4;
  if (!material) return { status: 'seen' };
  let note = 'התפתחות חדשה';
  if (newSources.length) note = `התפתחות: מקורות חדשים מדווחים (${[...new Set(newSources)].join(', ')})`;
  else if (sevJump) note = 'התפתחות: האירוע החמיר';
  return { status: 'updated', note };
}

export function selectTop(stories, { max = TOP_MAX, min = TOP_MIN, perCategory = PER_CATEGORY_MAX, floor = 0.3 } = {}) {
  const sorted = [...stories].sort((a, b) => b.scores.final - a.scores.final);
  const out = [];
  const perCat = {};
  for (const s of sorted) {
    if (out.length >= max) break;
    if ((perCat[s.category] || 0) >= perCategory) continue;
    if (out.length >= min && s.scores.final < floor) break;
    out.push(s);
    perCat[s.category] = (perCat[s.category] || 0) + 1;
  }
  return out;
}

export function isFlash(story) {
  return story.scores.severity >= 0.8 && story.ageHours < 3 && story.scores.reliability >= 0.7 && story.label !== 'claim';
}

export function isPushWorthy(story) {
  return story.scores.severity >= 0.8
    && (story.sourceCount >= 2 || story.label === 'official')
    && (story.label === 'fact' || story.label === 'official')
    && story.ageHours < 2;
}
