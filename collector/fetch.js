// Polite feed fetching: one request per feed per run, a clear User-Agent, conditional GET
// (ETag / Last-Modified) and a timeout. Decodes UTF-8, UTF-16 (gov.il) and legacy charsets.

const UA = 'IsraelNewsBrief/1.0 (personal RSS reader; respects robots and feed terms)';

export function decodeBody(buf, contentType = '') {
  const bytes = new Uint8Array(buf);
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes.subarray(2));
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder('utf-16be').decode(bytes.subarray(2));
  if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) return new TextDecoder('utf-8').decode(bytes.subarray(3));
  // UTF-16 without BOM: every other byte is zero near the start.
  if (bytes.length > 4 && bytes[1] === 0 && bytes[3] === 0 && bytes[0] === 0x3c) return new TextDecoder('utf-16le').decode(bytes);
  if (bytes.length > 4 && bytes[0] === 0 && bytes[2] === 0 && bytes[1] === 0x3c) return new TextDecoder('utf-16be').decode(bytes);
  const head = new TextDecoder('latin1').decode(bytes.subarray(0, 300));
  let enc = (head.match(/encoding=["']([\w-]+)["']/i) || [])[1]
    || (contentType.match(/charset=([\w-]+)/i) || [])[1]
    || 'utf-8';
  enc = enc.toLowerCase();
  if (enc === 'utf-16') enc = 'utf-8'; // declared utf-16 but no BOM and not wide: the server re-encoded it
  try {
    return new TextDecoder(enc).decode(bytes);
  } catch {
    return new TextDecoder('utf-8').decode(bytes);
  }
}

export async function fetchFeed(url, cache = {}, { timeoutMs = 15000 } = {}) {
  const headers = { 'User-Agent': UA, Accept: 'application/rss+xml, application/atom+xml, application/xml;q=0.9, text/xml;q=0.8, */*;q=0.5' };
  if (cache.etag) headers['If-None-Match'] = cache.etag;
  if (cache.lastModified) headers['If-Modified-Since'] = cache.lastModified;
  const res = await fetch(url, { headers, redirect: 'follow', signal: AbortSignal.timeout(timeoutMs) });
  if (res.status === 304) return { notModified: true, status: 304 };
  if (!res.ok) {
    const err = new Error(`HTTP ${res.status}`);
    err.status = res.status;
    throw err;
  }
  const buf = await res.arrayBuffer();
  return {
    status: res.status,
    text: decodeBody(buf, res.headers.get('content-type') || ''),
    etag: res.headers.get('etag') || undefined,
    lastModified: res.headers.get('last-modified') || undefined,
  };
}
