// Groups articles from different outlets that report the same event.
// Similarity = cosine over TF-IDF vectors (headline words count twice), plus a guard that
// the headlines share at least two meaningful words, so a shared place name alone never merges two events.
import { tokenize, tokenizeVariants, hashString } from './text.js';

export const CLUSTER_WINDOW_HOURS = 36;
export const SIM_THRESHOLD = 0.2;
export const SIM_STRONG = 0.42;
export const SIM_WEAK = 0.13;

function vectorOf(item) {
  const v = new Map();
  const add = (words, w) => {
    for (const vars of words) for (const t of vars) v.set(t, (v.get(t) || 0) + w / vars.length);
  };
  add(item.titleWords, 2);
  add(item.descWords.slice(0, 60), 1);
  return v;
}

function weigh(v, idf) {
  const out = new Map();
  let norm = 0;
  for (const [t, tf] of v) {
    const w = (tf >= 1 ? 1 + Math.log(tf) : tf) * (idf.get(t) || 1);
    out.set(t, w);
    norm += w * w;
  }
  return { w: out, norm: Math.sqrt(norm) || 1 };
}

export function cosine(a, b) {
  let dot = 0;
  const [small, big] = a.w.size < b.w.size ? [a, b] : [b, a];
  for (const [t, w] of small.w) {
    const o = big.w.get(t);
    if (o) dot += w * o;
  }
  return dot / (a.norm * b.norm);
}

// Number of words in a that also appear (in any reading) in b.
function sharedWords(aw, bw) {
  const s = new Set(bw.flat());
  const seen = new Set();
  let n = 0;
  for (const vars of aw) {
    const k = vars[vars.length - 1];
    if (seen.has(k)) continue;
    if (vars.some((t) => s.has(t))) { n++; seen.add(k); }
  }
  return n;
}
const sharedTitle = (a, b) => sharedWords(a.titleWords, b.titleWords);
const sharedAll = (a, b) => sharedWords([...a.titleWords, ...a.descWords], [...b.titleWords, ...b.descWords]);

export function prepareItems(items) {
  for (const it of items) {
    it.titleTokens = tokenize(it.title);
    it.titleWords = tokenizeVariants(it.title);
    it.descWords = tokenizeVariants(it.description || '');
  }
  const df = new Map();
  for (const it of items) for (const t of new Set([...it.titleWords.flat(), ...it.descWords.flat()])) df.set(t, (df.get(t) || 0) + 1);
  const n = items.length || 1;
  const idf = new Map();
  for (const [t, d] of df) idf.set(t, Math.log(1 + n / d));
  for (const it of items) it.vec = weigh(vectorOf(it), idf);
  return items;
}

export function similarity(a, b) {
  if (a.lang !== b.lang) return 0;
  return cosine(a.vec, b.vec);
}

function canJoin(item, cluster) {
  let best = 0;
  for (const m of cluster.items) {
    const dt = Math.abs(Date.parse(item.publishedAt) - Date.parse(m.publishedAt)) / 3.6e6;
    if (dt > CLUSTER_WINDOW_HOURS) continue;
    const s = similarity(item, m);
    if (!s) continue;
    const st = sharedTitle(item, m);
    const sa = sharedAll(item, m);
    // Two pieces from the same outlet join only when they are very close (a follow-up on the same event).
    const same = m.sourceId === item.sourceId;
    const ok = same
      ? s >= SIM_STRONG + 0.1 && st >= 2
      : (s >= SIM_STRONG && st >= 1) || (s >= SIM_THRESHOLD && (st >= 2 || sa >= 4)) || (s >= SIM_WEAK && st >= 2 && sa >= 3);
    if (ok && s > best) best = s;
  }
  return best;
}

// items must already be prepared and carry {id, sourceId, lang, publishedAt}.
export function clusterItems(items, previous = {}) {
  const sorted = [...items].sort((a, b) => Date.parse(a.publishedAt) - Date.parse(b.publishedAt));
  const clusters = [];
  for (const it of sorted) {
    let best = null;
    let bestSim = 0;
    for (const c of clusters) {
      const s = canJoin(it, c);
      if (s > bestSim) { bestSim = s; best = c; }
    }
    if (best) best.items.push(it);
    else clusters.push({ items: [it] });
  }
  // Keep cluster ids stable between runs: reuse the id of the earlier cluster that holds most of the members.
  const owner = new Map();
  for (const [cid, memberIds] of Object.entries(previous)) for (const mid of memberIds) owner.set(mid, cid);
  const used = new Set();
  for (const c of clusters) {
    const votes = new Map();
    for (const m of c.items) {
      const o = owner.get(m.id);
      if (o) votes.set(o, (votes.get(o) || 0) + 1);
    }
    const pick = [...votes.entries()].sort((a, b) => b[1] - a[1]).find(([cid]) => !used.has(cid));
    c.id = pick ? pick[0] : 'c' + hashString(c.items[0].id);
    used.add(c.id);
  }
  return clusters;
}
