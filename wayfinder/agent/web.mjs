import { lookup } from 'node:dns/promises';
import { BlockList, isIP } from 'node:net';
import { get } from 'node:https';

export class Blocked extends Error {}
export class Retry extends Error {}

const privateRanges = new BlockList();
for (const [prefix, bits] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8],
  ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24],
  ['192.88.99.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15],
  ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 3]
]) privateRanges.addSubnet(prefix, bits);
export function publicAddress(ip) {
  return isIP(ip) === 4 && !privateRanges.check(ip);
}

export function publicURL(input) {
  if (typeof input !== 'string' || input.length > 2048 || /[\u0000-\u001f\\]/.test(input))
    throw new Blocked('Invalid source address.');
  let u;
  try { u = new URL(input); } catch { throw new Blocked('Enter a complete https:// address.'); }
  if (u.protocol !== 'https:' || u.username || u.password || u.port ||
      !/^[a-z0-9.-]+\.[a-z]{2,63}$/.test(u.hostname) ||
      /(?:^|\.)(?:local|onion|internal|localhost|lan|home|arpa)$/.test(u.hostname))
    throw new Blocked('Sources must use public HTTPS hosts without credentials or custom ports.');
  u.hash = '';
  // Do not interpret words in an ordinary public search as URL actions.
  if (u.origin === 'https://html.duckduckgo.com' && u.pathname === '/html/' &&
      u.searchParams.size === 1 && u.searchParams.has('q')) return u.href;
  let path = u.pathname + u.search;
  try { for (let i=0; i<3 && path.includes('%'); i++) path = decodeURIComponent(path); }
  catch { throw new Blocked('Ambiguous link encoding.'); }
  if (/(?:^|[^a-z])(?:log[-_]?out|sign[-_]?(?:out|in|up)|login|auth|oauth|unsubscribe|subscribe|delete|remove|pay|buy|order|checkout|cart|purchase|confirm|reset|verify|redeem|accept|reject|approve|cancel|invite|activate|token|password|session|action|send|submit|transfer|revoke|access_token|signature|api[-_]?key|key|secret)(?:[^a-z]|$)/i.test(path))
    throw new Blocked('This link looks private or could change something. Open it yourself if needed.');
  return u.href;
}

export function searchURL(query) {
  if (typeof query !== 'string' || !query.trim() || query.length > 300 || /[\u0000-\u001f]/.test(query))
    throw new Blocked('Use a short, single-line search query.');
  return new URL('https://html.duckduckgo.com/html/?q=' + encodeURIComponent(query.trim())).href;
}

function request(url, address, signal) {
  return new Promise((resolve, reject) => {
    const req = get(url, {
      family: 4, agent: false, signal, lookup: (_host, _opts, cb) => cb(null, address, 4),
      headers: { Accept: 'text/html, text/plain;q=0.9', 'Accept-Encoding': 'identity',
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Safari/537.36 Wayfinder/1.0' }
    }, res => {
      const status = res.statusCode;
      if ([301,302,303,307,308].includes(status) && res.headers.location) {
        resolve({ redirect: res.headers.location });
        res.destroy();
        return;
      }
      const type = res.headers['content-type'] || '';
      if (status !== 200 || !/^(?:text\/(?:plain|html)|application\/xhtml\+xml)\b/i.test(type) ||
          res.headers['content-disposition']?.toLowerCase().includes('attachment')) {
        const Failure = [408,425,429].includes(status) || status >= 500 ? Retry : Blocked;
        reject(new Failure(status !== 200 ? 'Site responded with HTTP ' + status + '.' : 'Only HTML and plain text can be read.'));
        res.destroy();
        return;
      }
      const parts = [];
      let length = 0;
      res.on('data', chunk => {
        length += chunk.length;
        if (length > 4 * 1024 * 1024) {
          reject(new Blocked('Page exceeds the 4 MB safety limit.'));
          res.destroy();
        } else parts.push(chunk);
      });
      res.on('error', reject);
      res.on('end', () => {
        const charset = type.match(/charset=["']?([\w-]+)/i)?.[1] || 'utf-8';
        let decoder;
        try { decoder = new TextDecoder(charset); } catch { decoder = new TextDecoder(); }
        resolve({html: decoder.decode(Buffer.concat(parts)), plain: /^text\/plain/i.test(type)});
      });
    });
    req.on('error', reject);
  });
}

// Resolve and pin every hop. No ambient proxy, browser profile, referrer, cookies or auth.
export async function readPage(input, signal, {resolve = lookup, download = request} = {}) {
  const timeout = AbortSignal.any([signal, AbortSignal.timeout(30000)]);
  let url = publicURL(input);
  for (let i=0; i<6; i++) {
    timeout.throwIfAborted();
    const { address } = await resolve(new URL(url).hostname, {family:4});
    if (!publicAddress(address)) throw new Blocked('Private and reserved network addresses are unavailable.');
    const result = await download(url, address, timeout);
    if (!result.redirect) return {...result, url};
    url = publicURL(new URL(result.redirect, url).href);
  }
  throw new Blocked('Too many redirects.');
}
