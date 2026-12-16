// Decides, for each article: is it in scope, what kind it is (news / official / analysis / opinion /
// marketing), which of the five categories it belongs to, and whether it reads as an unverified claim.
import { normalizeText } from './text.js';
import {
  CATEGORIES, ECONOMY_SUBTOPICS, CLAIM_MARKERS, ANALYSIS_MARKERS, ISRAEL_MARKERS, FOREIGN_MARKERS,
} from './lexicon.js';

const HEB_PREFIX = '(?:[ובהלמשכ]{0,3})';

function termRegex(term) {
  const end = term.endsWith('$');
  const t = normalizeText(end ? term.slice(0, -1) : term).toLowerCase();
  const esc = t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '[\\s-]+');
  const isHeb = /[א-ת]/.test(t[0]);
  const start = isHeb ? `(?<![א-ת0-9a-z])${HEB_PREFIX}` : '(?<![a-z0-9א-ת])';
  const tail = end ? '(?![א-תa-z0-9])' : '';
  return new RegExp(start + esc + tail, 'g');
}

const cache = new Map();
export function compile(list) {
  if (cache.has(list)) return cache.get(list);
  const compiled = list.map((e) => (Array.isArray(e) ? { re: termRegex(e[0]), w: e[1], term: e[0] } : { re: termRegex(e), w: 1, term: e }));
  cache.set(list, compiled);
  return compiled;
}

export function prep(text) {
  return normalizeText(text || '').toLowerCase();
}

// Sum of weights of matched terms (each term counted once).
export function scoreTerms(text, list) {
  let s = 0;
  const hits = [];
  for (const { re, w, term } of compile(list)) {
    re.lastIndex = 0;
    if (re.test(text)) { s += w; hits.push(term); }
  }
  return { score: s, hits };
}

export function maxTerm(text, list) {
  let best = 0;
  for (const { re, w } of compile(list)) {
    re.lastIndex = 0;
    if (w > best && re.test(text)) best = w;
  }
  return best;
}

// Sections that are outside the five areas or are not news.
const EXCLUDED_URL = [
  /\/(sport|sports|spor|ספורט|culture|tarbut|entertainment|celebs|gallery|photoblog|blogs?|lifestyle|food|travel|tourism|viral|real-estate-marketing|influencers?|family|magazine-gallery|horoscope|games|tv-guide|tv-review|music|books|literature|fashion|digital-gaming|car|cars|auto)\b/i,
  /ty-article-(opinion|review)/i,
  /\/opinions?\//i,
  /\/(promo|sponsored|commercial|shivuk|marketing|paid)\b/i,
  /\/news\/opinions\//i,
];

const OPINION_URL = [/ty-article-opinion/i, /\/opinions?\//i, /\/blogs?\//i, /\/columnists?\//i, /\/editorial/i];
const ANALYSIS_URL = [/haaretz\.co\.il\/news\/politi\//i, /ty-article-magazine/i, /\/analysis\//i];
const MARKETING_TEXT = /(בשיתוף|תוכן שיווקי|תוכן ממומן|מקודם|כתבה שיווקית|sponsored|promoted|in partnership with|advertorial)/i;
const OPINION_TAGS = /(^|\s)(דעות|דעה|טור|טורים|מאמר|opinion|op-ed|editorial|columnists?)($|\s)/i;
const SPORT_TAGS = /(^|\s)(ספורט|כדורגל|כדורסל|sport|sports|nba|nfl|football|basketball|formula 1|f1)($|\s)/i;
const CULTURE_TAGS = /(^|\s)(תרבות|בידור|טלוויזיה|מוזיקה|קולנוע|ספרות|culture|entertainment|music|film|celebrity|lifestyle)($|\s)/i;
const WEATHER = /(התחזית|תחזית מזג|מזג האוויר|גשם|שרב|weather forecast)/i;
const SEVERE_WEATHER = /(שיטפונות|הצפות|סופה|נפגעים|הרוגים|פונו|נעדרים|flood|storm)/i;

export function exclusionReason(item, source) {
  const url = item.link || '';
  const cats = (item.categories || []).join(' ');
  const text = `${item.title} ${item.description}`;
  if (MARKETING_TEXT.test(text) || MARKETING_TEXT.test(cats)) return 'marketing';
  if (EXCLUDED_URL.some((re) => re.test(url))) return OPINION_URL.some((re) => re.test(url)) ? 'opinion' : 'section';
  if (OPINION_TAGS.test(cats)) return 'opinion';
  if (SPORT_TAGS.test(cats) || CULTURE_TAGS.test(cats)) return 'section';
  if (WEATHER.test(item.title) && !SEVERE_WEATHER.test(text)) return 'weather';
  // ynet opinion columns use short titles with no description in the "yokra" id range.
  if (source?.id === 'ynet' && /\/article\/yokra/i.test(url)) {
    const words = item.title.split(/\s+/).length;
    if (words <= 4) return 'opinion';
  }
  if (source?.id === 'haaretz' && !item.description && /ty-article/.test(url) && item.title.split(/\s+/).length <= 8 && item.author) {
    // Haaretz columns arrive with an author and no standfirst.
    if (!/\/news\/(local|security|politics|law|health|world)/.test(url)) return 'opinion';
  }
  return null;
}

export function itemKind(item, source) {
  const url = item.link || '';
  const t = prep(item.title);
  if (source?.official) return 'official';
  if (OPINION_URL.some((re) => re.test(url))) return 'opinion';
  if (ANALYSIS_URL.some((re) => re.test(url))) return 'analysis';
  if (ANALYSIS_MARKERS.some((m) => t.includes(m))) return 'analysis';
  // Headlines that are a question are usually commentary ("מ-11 ל-14?" counts as news when it carries a number).
  if (/\?\s*$/.test(item.title) && !/\d/.test(item.title)) return 'analysis';
  return 'news';
}

export function claimSignals(item) {
  const text = prep(`${item.title} ${item.description}`);
  let hedges = 0;
  for (const { re } of compile(CLAIM_MARKERS)) {
    re.lastIndex = 0;
    if (re.test(text)) hedges++;
  }
  // A headline made mainly of a quotation is an attributed statement.
  const quoted = (item.title.match(/"[^"]{8,}"/g) || []).join(' ');
  const quoteShare = quoted.length / Math.max(1, item.title.length);
  const titleHedge = compile(CLAIM_MARKERS).some(({ re }) => { re.lastIndex = 0; return re.test(prep(item.title)); });
  return { hedges, quoteShare, titleHedge };
}

export function categorize(item) {
  const title = prep(item.title);
  const desc = prep(item.description);
  const scores = {};
  const hits = {};
  for (const [id, cat] of Object.entries(CATEGORIES)) {
    const a = scoreTerms(title, cat.terms);
    const b = scoreTerms(desc, cat.terms);
    scores[id] = a.score * 2 + b.score;
    hits[id] = [...new Set([...a.hits, ...b.hits])];
  }
  // Economy also counts its subtopic words.
  let sub = null;
  let subBest = 0;
  for (const [id, st] of Object.entries(ECONOMY_SUBTOPICS)) {
    const s = scoreTerms(title, st.terms).score * 2 + scoreTerms(desc, st.terms).score;
    if (s > subBest) { subBest = s; sub = id; }
  }
  scores.economy += subBest * 0.8;
  const ranked = Object.entries(scores).sort((x, y) => y[1] - x[1]);
  const [best, bestScore] = ranked[0];
  if (bestScore < 2.5) return null;
  return {
    category: best,
    secondary: ranked[1][1] >= Math.max(2.5, bestScore * 0.6) ? ranked[1][0] : null,
    subtopic: best === 'economy' && subBest >= 2 ? sub : null,
    scores,
    hits: hits[best],
  };
}

// News about Israel only: a story that names a place or leader abroad and nothing Israeli is left out.
// A story with neither (most local news) stays.
export function aboutIsrael(text) {
  const t = prep(text);
  if (scoreTerms(t, ISRAEL_MARKERS).score > 0) return true;
  return scoreTerms(t, FOREIGN_MARKERS).score === 0;
}

