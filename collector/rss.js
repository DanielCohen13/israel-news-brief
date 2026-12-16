// Minimal, dependency-free RSS 2.0 / Atom parser. It is tolerant of the quirks seen in
// Israeli feeds: CDATA everywhere (ynet), HTML inside descriptions, double-escaped entities (Globes),
// namespaced tags (dc:creator, media:*), and missing XML declarations (Maariv).
import { decodeEntities, stripHtml, cleanSpaces } from './text.js';

// Turn raw XML element content into a string: CDATA sections are kept as-is,
// other text has XML entities decoded. The result may still contain HTML.
function xmlText(raw) {
  if (raw == null) return '';
  let out = '';
  const re = /<!\[CDATA\[([\s\S]*?)\]\]>/g;
  let last = 0;
  let m;
  while ((m = re.exec(raw))) {
    out += decodeEntities(raw.slice(last, m.index));
    out += m[1];
    last = re.lastIndex;
  }
  out += decodeEntities(raw.slice(last));
  return out;
}

function escapeRe(s) { return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }

function tag(block, name) {
  const re = new RegExp(`<${escapeRe(name)}(?:\\s[^>]*)?>([\\s\\S]*?)</${escapeRe(name)}>`, 'i');
  const m = block.match(re);
  return m ? xmlText(m[1]) : '';
}

function allTags(block, name) {
  const re = new RegExp(`<${escapeRe(name)}(?:\\s[^>]*)?>([\\s\\S]*?)</${escapeRe(name)}>`, 'gi');
  const out = [];
  let m;
  while ((m = re.exec(block))) out.push(cleanSpaces(stripHtml(xmlText(m[1]))));
  return out.filter(Boolean);
}

function attr(block, tagName, attrName, where = null) {
  const re = new RegExp(`<${escapeRe(tagName)}\\b([^>]*)/?>`, 'gi');
  let m;
  while ((m = re.exec(block))) {
    const attrs = m[1];
    if (where && !new RegExp(where, 'i').test(attrs)) continue;
    const a = attrs.match(new RegExp(`${escapeRe(attrName)}\\s*=\\s*("([^"]*)"|'([^']*)')`, 'i'));
    if (a) return decodeEntities(a[2] ?? a[3] ?? '');
  }
  return '';
}

export function parseDate(s) {
  if (!s) return null;
  const t = Date.parse(cleanSpaces(s));
  return Number.isFinite(t) ? new Date(t) : null;
}

export function parseFeed(xml) {
  if (typeof xml !== 'string') throw new Error('feed is not text');
  // Remove comments so commented-out items are ignored.
  const doc = xml.replace(/<!--[\s\S]*?-->/g, '');
  const isAtom = /<feed\b[^>]*xmlns=["']http:\/\/www\.w3\.org\/2005\/Atom/i.test(doc) && !/<rss\b/i.test(doc);
  const blocks = doc.match(isAtom ? /<entry\b[\s\S]*?<\/entry>/gi : /<item\b[\s\S]*?<\/item>/gi) || [];
  if (!blocks.length && !/<(rss|feed|rdf:RDF)\b/i.test(doc)) throw new Error('not an RSS/Atom document');

  return blocks.map((b) => {
    const title = cleanSpaces(stripHtml(tag(b, 'title')));
    let link = cleanSpaces(tag(b, 'link'));
    if (!link || !/^https?:/i.test(link)) link = attr(b, 'link', 'href', 'rel=["\']alternate|^(?![\\s\\S]*rel=)') || attr(b, 'link', 'href');
    const guid = cleanSpaces(tag(b, 'guid') || tag(b, 'id'));
    if ((!link || !/^https?:/i.test(link)) && /^https?:/i.test(guid)) link = guid;
    const descHtml = tag(b, 'description') || tag(b, 'summary') || tag(b, 'content:encoded') || tag(b, 'content');
    const date = parseDate(tag(b, 'pubDate') || tag(b, 'published') || tag(b, 'dc:date') || tag(b, 'updated'));
    const categories = [...allTags(b, 'category'), ...allTags(b, 'tags')]
      .flatMap((c) => c.split(/\s*,\s*/)).filter(Boolean);
    const author = cleanSpaces(stripHtml(tag(b, 'dc:creator') || tag(b, 'author')));
    return {
      title,
      link: cleanSpaces(link),
      guid,
      description: stripHtml(descHtml),
      publishedAt: date ? date.toISOString() : null,
      categories,
      author,
    };
  }).filter((it) => it.title && it.link);
}
