#!/usr/bin/env node
// One collection run: fetch every feed, classify, cluster, rank, write web/data/news.json.
// Usage:
//   node collector/run.js                        live run (what the scheduled job does)
//   node collector/run.js --fixtures tests/fixtures/feeds --now 2026-12-16T05:30:00Z --no-push
// Options:
//   --out <dir>        output folder (default web/data)
//   --state <path|url> previous state.json (a file path or the deployed site's URL)
//   --fixtures <dir>   read feeds from <dir>/<sourceId>.xml instead of the network
//   --now <iso>        pretend the current time is <iso> (tests)
//   --no-push / --no-ai
import { readFile, writeFile, mkdir, readdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { SOURCES, NOT_CONNECTED } from './sources.js';
import { fetchFeed, decodeBody } from './fetch.js';
import { parseFeed } from './rss.js';
import { exclusionReason, itemKind, categorize, aboutIsrael } from './classify.js';
import { prepareItems, clusterItems } from './cluster.js';
import { analyze, materialChange, selectTop, isFlash, isPushWorthy, WEIGHTS } from './rank.js';
import { canonicalUrl, hashString } from './text.js';
import { aiSummaries } from './ai.js';
import { unclearLine } from './summarize.js';
import { sendPushes } from './push.js';

const ITEM_MAX_AGE_H = 36;
const SEEN_PENALTY = 0.6;
const SEEN_PENALTY_AFTER_H = 4;

function args(argv) {
  const a = { out: 'web/data', state: null, fixtures: null, now: null, push: true, ai: true };
  for (let i = 2; i < argv.length; i++) {
    const k = argv[i];
    if (k === '--out') a.out = argv[++i];
    else if (k === '--state') a.state = argv[++i];
    else if (k === '--fixtures') a.fixtures = argv[++i];
    else if (k === '--now') a.now = argv[++i];
    else if (k === '--no-push') a.push = false;
    else if (k === '--no-ai') a.ai = false;
  }
  return a;
}

async function loadState(where) {
  const empty = { version: 1, feeds: {}, clusters: {}, shown: {}, items: {} };
  if (!where) return empty;
  try {
    if (/^https?:/.test(where)) {
      const res = await fetch(where, { signal: AbortSignal.timeout(15000), headers: { 'Cache-Control': 'no-cache' } });
      if (!res.ok) return empty;
      return { ...empty, ...(await res.json()) };
    }
    if (!existsSync(where)) return empty;
    return { ...empty, ...JSON.parse(await readFile(where, 'utf8')) };
  } catch {
    return empty;
  }
}

async function collect(opts, state, log) {
  const items = [];
  const status = [];
  const tasks = [];
  for (const src of SOURCES) {
    for (const url of src.feeds) tasks.push({ src, url });
  }
  let i = 0;
  async function worker() {
    while (i < tasks.length) {
      const { src, url } = tasks[i++];
      const key = url;
      const st = { source: src.id, url, ok: false, items: 0 };
      try {
        let text;
        if (opts.fixtures) {
          const file = path.join(opts.fixtures, `${src.id}.xml`);
          if (src.feeds[0] !== url) { st.skipped = true; status.push(st); continue; } // one fixture per source
          if (!existsSync(file)) { st.error = 'no fixture'; status.push(st); continue; }
          text = decodeBody(await readFile(file));
        } else {
          const cache = state.feeds[key] || {};
          const res = await fetchFeed(url, cache);
          if (res.notModified) {
            st.ok = true; st.notModified = true; status.push(st);
            for (const it of cache.lastItems || []) items.push({ ...it, sourceId: src.id });
            continue;
          }
          text = res.text;
          state.feeds[key] = { etag: res.etag, lastModified: res.lastModified };
        }
        const parsed = parseFeed(text).map((it) => ({ ...it, link: canonicalUrl(it.link) }));
        st.ok = true;
        st.items = parsed.length;
        if (!opts.fixtures) state.feeds[key].lastItems = parsed.slice(0, 80);
        for (const it of parsed) items.push({ ...it, sourceId: src.id });
      } catch (e) {
        st.error = e.status ? `HTTP ${e.status}` : (e.name === 'TimeoutError' ? 'timeout' : e.message);
        log(`feed ${src.id} ${url}: ${st.error}`);
      }
      status.push(st);
    }
  }
  await Promise.all(Array.from({ length: 4 }, worker));
  return { items, status };
}

const POOL_MAX = 40;
const POOL_PER_CATEGORY = 12;

export async function run(opts, env = process.env, log = console.log) {
  const now = opts.now ? Date.parse(opts.now) : Date.now();
  const state = await loadState(opts.state);
  const sourceById = Object.fromEntries(SOURCES.map((s) => [s.id, s]));
  const { items: raw, status } = await collect(opts, state, log);

  // De-duplicate (same link, or same outlet + same headline) and keep recent items only.
  const byKey = new Map();
  const stats = { fetched: raw.length, duplicates: 0, old: 0, undated: 0, excluded: {}, outOfScope: 0 };
  for (const r of raw) {
    if (!r.publishedAt) { stats.undated++; continue; }
    const t = Date.parse(r.publishedAt);
    if (now - t > ITEM_MAX_AGE_H * 3.6e6) { stats.old++; continue; }
    if (t - now > 2 * 3.6e6) { stats.undated++; continue; } // dated in the future: untrusted
    const key = r.link || `${r.sourceId}|${r.title}`;
    const alt = `${r.sourceId}|${r.title}`;
    if (byKey.has(key) || byKey.has(alt)) { stats.duplicates++; continue; }
    const src = sourceById[r.sourceId];
    const item = {
      ...r,
      id: hashString(key),
      sourceName: src.name,
      lang: src.lang,
    };
    byKey.set(key, item);
    byKey.set(alt, item);
  }
  const unique = [...new Set(byKey.values())];

  const kept = [];
  for (const it of unique) {
    const src = sourceById[it.sourceId];
    const why = exclusionReason(it, src);
    if (why) { stats.excluded[why] = (stats.excluded[why] || 0) + 1; continue; }
    it.kind = itemKind(it, src);
    // Only news: opinion pieces and analysis/commentary are left out entirely.
    if (it.kind === 'opinion' || it.kind === 'analysis') { stats.excluded[it.kind] = (stats.excluded[it.kind] || 0) + 1; continue; }
    it.cat = categorize(it);
    kept.push(it);
  }

  prepareItems(kept);
  const prevClusters = Object.fromEntries(Object.entries(state.clusters).map(([k, v]) => [k, v.members]));
  const clusters = clusterItems(kept, prevClusters);

  let stories = [];
  for (const c of clusters) {
    if (!c.items.some((m) => m.cat)) { stats.outOfScope += c.items.length; continue; }
    const s = analyze(c, now, sourceById);
    if (!s) continue;
    const ch = materialChange(s, state.shown[s.id]);
    s.status = ch.status;
    if (ch.note) s.updateNote = ch.note;
    const prev = state.shown[s.id];
    let final = s.scores.total;
    // Already shown and nothing material changed for a while: make room for new stories.
    if (prev && ch.status === 'seen' && now - Date.parse(prev.changedAt || prev.firstShown) > SEEN_PENALTY_AFTER_H * 3.6e6) final *= SEEN_PENALTY;
    // English-only stories (no Hebrew outlet) would show an untranslated line, so they are left out.
    if (!/[א-ת]/.test(s.headline)) continue;
    // News about Israel only.
    if (!aboutIsrael(s.sources.map((x) => `${x.title} ${x.description || ''}`).join(' \n '))) continue;
    // A line that does not say who did what (only a quote, or a few words) is left out.
    if (unclearLine(s.headline)) continue;
    s.scores.final = +final.toFixed(4);
    s.flash = isFlash(s);
    stories.push(s);
  }

  // The phone shows only what you have not seen yet (up to 5), so the collector publishes a wider
  // ranked pool: a story you already read never takes the place of a new one.
  const top = selectTop(stories, { max: POOL_MAX, perCategory: POOL_PER_CATEGORY });

  if (opts.ai) await aiSummaries(top, state, env, log, now);

  // Remember what was shown.
  for (const s of top) {
    const prev = state.shown[s.id];
    state.shown[s.id] = {
      firstShown: prev?.firstShown || new Date(now).toISOString(),
      changedAt: !prev || s.status === 'updated' ? new Date(now).toISOString() : prev.changedAt,
      sources: [...new Set(s.sources.map((x) => x.source))],
      numbers: s.numbers,
      titleTokens: s.titleTokens,
      severity: s.scores.severity,
    };
  }
  // Persist cluster membership for stable ids; forget anything older than 72h.
  const cutoff = now - 72 * 3.6e6;
  const newClusters = {};
  for (const c of clusters) {
    const latest = Math.max(...c.items.map((m) => Date.parse(m.publishedAt)));
    if (latest > cutoff) newClusters[c.id] = { members: c.items.map((m) => m.id), latest: new Date(latest).toISOString() };
  }
  for (const [k, v] of Object.entries(state.clusters)) if (!newClusters[k] && Date.parse(v.latest) > cutoff) newClusters[k] = v;
  state.clusters = newClusters;
  for (const [k, v] of Object.entries(state.shown)) if (Date.parse(v.changedAt || v.firstShown) < cutoff) delete state.shown[k];

  let push = { sent: 0 };
  if (opts.push) push = await sendPushes(top.filter(isPushWorthy), state, env, log, now);

  const sourceStatus = SOURCES.map((s) => {
    const rows = status.filter((x) => x.source === s.id && !x.skipped);
    return {
      id: s.id, name: s.name, lang: s.lang, international: !!s.international, official: !!s.official,
      ok: rows.some((r) => r.ok), feeds: rows.length, items: rows.reduce((a, r) => a + r.items, 0),
      error: rows.every((r) => !r.ok) ? (rows.find((r) => r.error)?.error || 'no data') : null,
    };
  });

  const out = {
    app: 'Israel News Brief',
    generatedAt: new Date(now).toISOString(),
    refreshMinutes: 60,
    showMax: 5,
    mode: opts.fixtures ? 'fixtures' : 'live',
    weights: WEIGHTS,
    stats: { ...stats, candidates: kept.length, clusters: clusters.length, stories: stories.length, shown: top.length, pushSent: push.sent || 0 },
    sources: sourceStatus,
    notConnected: NOT_CONNECTED,
    // The app shows one dry line per story. Summaries and article text are not published; the
    // source URLs stay in the data for checking but are not shown.
    stories: top.map(({ numbers, titleTokens, summary, summaryParts, summaryBy, updateNote, ...s }) => ({
      ...s,
      sources: s.sources.map(({ source, name, url, publishedAt, international }) => ({ source, name, url, publishedAt, international })),
    })),
  };

  await mkdir(opts.out, { recursive: true });
  await writeFile(path.join(opts.out, 'news.json'), JSON.stringify(out, null, 1));
  await writeFile(path.join(opts.out, 'state.json'), JSON.stringify(state));
  return out;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const opts = args(process.argv);
  run(opts).then((out) => {
    const ok = out.sources.filter((s) => s.ok).length;
    console.log(`Israel News Brief: ${out.stories.length} stories from ${ok}/${out.sources.length} sources (${out.stats.fetched} articles fetched).`);
    if (ok === 0) process.exitCode = 1;
  }).catch((e) => { console.error(e); process.exitCode = 1; });
}
