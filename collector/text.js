// Text utilities: entity decoding, HTML stripping, Hebrew-aware normalisation and tokenising.
// Pure functions, no dependencies.

const NAMED = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ndash: '–', mdash: '—',
  hellip: '…', laquo: '«', raquo: '»', lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”',
  bull: '•', middot: '·', shy: '', zwnj: '', zwj: '', lrm: '', rlm: '', times: '×',
  copy: '©', reg: '®', trade: '™', euro: '€', pound: '£', deg: '°', frac12: '½',
};

export function decodeEntities(s) {
  if (!s) return '';
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z][a-z0-9]*);/gi, (m, code) => {
    if (code[0] === '#') {
      const n = code[1] === 'x' || code[1] === 'X' ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10);
      if (!Number.isFinite(n) || n <= 0 || n > 0x10ffff) return m;
      try { return String.fromCodePoint(n); } catch { return m; }
    }
    const v = NAMED[code.toLowerCase()];
    return v === undefined ? m : v;
  });
}

export function stripHtml(html) {
  if (!html) return '';
  let s = String(html)
    .replace(/<(script|style|figure|figcaption)\b[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<br\s*\/?>/gi, ' ')
    .replace(/<\/(p|div|li|h\d)>/gi, ' ')
    .replace(/<[^>]+>/g, ' ');
  // Entities may be escaped twice in some feeds (e.g. Globes: &amp;#8226;) - decode until stable.
  for (let i = 0; i < 3; i++) {
    const d = decodeEntities(s);
    if (d === s) break;
    s = d;
  }
  return cleanSpaces(s);
}

export function cleanSpaces(s) {
  return String(s || '')
    .replace(/[‎‏‪-‮⁦-⁩﻿]/g, '')
    .replace(/[\s ]+/g, ' ')
    .trim();
}

// Unify Hebrew punctuation and quotes so the same word written differently compares equal.
export function normalizeText(s) {
  return cleanSpaces(s)
    .replace(/[֑-ׇ]/g, '') // niqqud and cantillation
    .replace(/[״“”„]/g, '"')
    .replace(/[׳‘’`]/g, "'")
    .replace(/[–—]/g, '-');
}

const FINALS = { 'ם': 'מ', 'ן': 'נ', 'ץ': 'צ', 'ף': 'פ', 'ך': 'כ' };
const PREFIXES = new Set(['ו', 'ה', 'ב', 'ל', 'מ', 'ש', 'כ']);

export const STOPWORDS = new Set([
  // Hebrew function words
  'של', 'את', 'על', 'עם', 'זה', 'זו', 'זאת', 'הוא', 'היא', 'הם', 'הן', 'אני', 'אנחנו', 'אתה', 'את', 'לא', 'כן',
  'גם', 'אך', 'אבל', 'או', 'כי', 'אם', 'כל', 'יש', 'אין', 'היה', 'היתה', 'הייתה', 'היו', 'יהיה', 'תהיה', 'אחרי', 'לפני',
  'בין', 'עד', 'מול', 'אל', 'כך', 'כמו', 'רק', 'עוד', 'כבר', 'מה', 'מי', 'למה', 'איך', 'האם', 'אשר', 'שלא', 'בו', 'בה',
  'לו', 'לה', 'להם', 'אותו', 'אותה', 'אותם', 'שלו', 'שלה', 'שלהם', 'יותר', 'פחות', 'מאוד', 'אחד', 'אחת', 'שני', 'שתי',
  'היום', 'אתמול', 'מחר', 'הלילה', 'הבוקר', 'כעת', 'עכשיו', 'נגד', 'בעקבות', 'במהלך', 'לאחר', 'תוך', 'ללא', 'בלי', 'אולם',
  'אלא', 'לכן', 'וגם', 'ואת', 'ועל', 'שם', 'פה', 'כאן', 'אלה', 'אלו', 'ידי', 'כדי', 'בשל', 'לפי', 'זהו', 'זוהי',
  'צפו', 'וידאו', 'תיעוד', 'פרסום', 'ראשון', 'בלעדי', 'חשיפה', 'עדכון', 'פרטים', 'חדשים', 'חדש', 'חדשה',
  // English function words
  'the', 'a', 'an', 'of', 'to', 'in', 'on', 'for', 'and', 'or', 'but', 'with', 'at', 'by', 'from', 'as', 'is', 'are', 'was',
  'were', 'be', 'been', 'it', 'its', 'this', 'that', 'these', 'those', 'he', 'she', 'they', 'his', 'her', 'their', 'not',
  'will', 'would', 'after', 'before', 'over', 'into', 'about', 'says', 'said', 'new', 'report', 'amid', 'than', 'has', 'have',
  'had', 'who', 'what', 'how', 'why', 'up', 'out', 'more', 'no',
]);

// Reduce a Hebrew word to a rough matching key: strip up to two one-letter prefixes,
// drop vowel letters (vav/yod) inside the word and unify final letters.
// Used only for similarity between headlines, never shown to users.
export function hebrewKey(word) {
  // Vowel letters first, so "שריפה" and "שרפה" give the same key; then up to three one-letter
  // prefixes while the word stays 5+ letters long; finally unify final letters.
  let w = devowel(word);
  let strips = 0;
  while (w.length >= 5 && strips < 3 && PREFIXES.has(w[0])) { w = w.slice(1); strips++; }
  return w.replace(/[םןץףך]/g, (c) => FINALS[c]);
}

function devowel(word) {
  return word.length > 2 ? word[0] + word.slice(1, -1).replace(/[וי]/g, '') + word.slice(-1) : word;
}

// All plausible keys of a Hebrew word: as written, and with one or two leading prefix letters
// removed. Hebrew glues prepositions to words ("בקריית" = "in Kiryat"), and a letter like ב or ש
// can be either a prefix or part of the word, so matching tries every reading.
export function hebrewVariants(word) {
  const out = new Set();
  let w = word;
  for (let i = 0; i <= 3; i++) {
    const d = devowel(w).replace(/[םןץףך]/g, (c) => FINALS[c]);
    if (d.length >= 2) out.add(d);
    // plural and adjective endings: -ים/-ות/-ה/-י (vowels already removed, so -ים is -מ)
    if (d.length >= 4 && /[מתהי]$/.test(d)) out.add(d.slice(0, -1));
    if (w.length < 4 || !PREFIXES.has(w[0])) break;
    w = w.slice(1);
  }
  return [...out];
}

const HEB = /[א-ת]/;

export function tokenize(text) {
  const norm = normalizeText(text).toLowerCase()
    // acronyms like צה"ל / רה"מ: remove the inner quote so they stay one token
    .replace(/([א-ת])["']([א-ת])/g, '$1$2');
  const raw = norm.split(/[^0-9a-zא-ת]+/).filter(Boolean);
  const out = [];
  for (const t of raw) {
    if (STOPWORDS.has(t)) continue;
    if (HEB.test(t)) {
      if (t.length < 2) continue;
      const k = hebrewKey(t);
      if (k.length < 2 || STOPWORDS.has(k)) continue;
      out.push(k);
    } else if (/^\d/.test(t)) {
      out.push(t); // numbers help match the same event
    } else {
      if (t.length < 3) continue;
      out.push(t.replace(/(ies|es|s)$/,'')); // crude English plural folding
    }
  }
  return out;
}

// Like tokenize, but returns one array of keys per word (all readings of that word).
export function tokenizeVariants(text) {
  const norm = normalizeText(text).toLowerCase().replace(/([א-ת])["']([א-ת])/g, '$1$2');
  const raw = norm.split(/[^0-9a-zא-ת]+/).filter(Boolean);
  const out = [];
  for (const t of raw) {
    if (STOPWORDS.has(t)) continue;
    if (HEB.test(t)) {
      if (t.length < 2) continue;
      const v = hebrewVariants(t).filter((k) => !STOPWORDS.has(k) && k.length >= 2);
      if (v.length) out.push(v);
    } else if (/^\d/.test(t)) out.push([t]);
    else if (t.length >= 3) out.push([t.replace(/(ies|es|s)$/, '')]);
  }
  return out;
}

export function splitSentences(text) {
  const s = cleanSpaces(text);
  if (!s) return [];
  const parts = s.split(/(?<=[.!?…])\s+(?=[^\s])|\s+[•■]\s+|\s+\|\s+/);
  return parts.map((p) => p.trim()).filter((p) => p.length > 1);
}

export function hashString(s) {
  // FNV-1a 32-bit, hex. Stable ids for items and clusters.
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, '0');
}

export function canonicalUrl(u) {
  try {
    const url = new URL(u.trim());
    url.hash = '';
    for (const k of [...url.searchParams.keys()]) {
      if (/^(utm_|fbclid|gclid|ref$|ocid|partner)/i.test(k)) url.searchParams.delete(k);
    }
    url.protocol = 'https:';
    return url.toString();
  } catch {
    return (u || '').trim();
  }
}
