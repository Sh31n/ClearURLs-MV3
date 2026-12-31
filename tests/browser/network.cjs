// Compares the network rules in the browser with the original add-on: the same URL has to reach the server.
// The original gets the extra rules of this version as part of its catalog. It does not know signed URLs.
const { startBrowser } = require('./browser.cjs');
const { loadOriginal } = require('../helpers/original.cjs');
const { createContext } = require('../helpers/addon.cjs');
const fs = require('node:fs');
const path = require('node:path');

const bundled = JSON.parse(fs.readFileSync(path.join(__dirname, '../../rules/data.minify.json'), 'utf8'));
const { context: tools } = createContext({ extraRules: true });
const catalog = JSON.parse(JSON.stringify({ providers: tools.withExtraRules(bundled.providers) }));
const [part = 0, parts = 1] = (process.argv[2] || '0/1').split('/').map(Number);
const TARGET = 'https://target.example/p%20q?a=1&b=2';
// For redirections in frames, images and scripts. The rules decode them one character at a time, and
// only once, as the site itself does. The original goes on as long as something is left to decode.
const EMBEDDED_TARGETS = ['https://target.example', 'https://target.example/%25/a+b/%C3%A9%2Fc?x=1%2B2&y=@,;$:#z=1&utm_source=2',
  'https://target.example/\u00fc \u0131?q=a b&utm_source=1&a=2', 'https://l.facebook.com/l.php?u=https%3A%2F%2Ftarget.example%2Ftwice%3Fa%3D1'];

(async () => {
  const original = await loadOriginal({ rules: catalog,
    settings: { domainBlocking: true, localHostsSkipping: true, types: ['xmlhttprequest', 'main_frame'] } });
  const sample = pattern => Array.from(tools.getSamplesOrNone(pattern));
  const isURL = url => { try { const { hostname, protocol } = new URL(url); return /^http/.test(protocol) && /^[^.]/.test(hostname); } catch { return false; } };

  const fetches = new Map(); // URL -> kind
  const pages = new Map();
  const targets = new Map(); // redirection in a frame, an image or a script -> target
  const put = (kind, url) => {
    // A page with https cannot fetch http. The rules make no difference between them.
    url = url.replace(/^http:/, 'https:');
    if (isURL(url)) fetches.set(new URL(url).href.split('#')[0], kind);
  };
  const add = (base, query) => base + (base.includes('?') ? '&' : '?') + query;

  Object.entries(catalog.providers).forEach(([name, provider], index) => {
    if (index % parts !== part) return;
    const isGlobal = provider.urlPattern === '.*';
    const hosts = (isGlobal ? ['https://example.org'] : sample(provider.urlPattern)).filter(isURL).slice(0, 4);
    const names = [];
    for (const rule of provider.rules || []) {
      const list = Array.from(tools.listMatches(tools.parseRegExp(rule)) || []);
      const some = list.length ? [list[0], list[list.length >> 1], list.at(-1)] : sample(rule);
      for (const value of new Set(some)) names.push(value.replace(/[[\]$ ]/g, encodeURIComponent));
    }
    hosts.forEach((host, h) => {
      const base = host.includes('?') || /\/[^/]+$/.test(host.slice(8)) ? host : host + '/path';
      names.forEach((field, i) => {
        if (h > 1 && i % 4) return;
        const other = names[(i * 7 + 3) % names.length];
        put('site', add(base, `keep=1&${field}=v%20w&z=a+b`));
        put('site', add(base, `${field}=v`));
        put('site', add(base, `${field}=v&${other}=2&keep=/x?y&utm_source=q`));
        put(isGlobal ? 'site' : 'case', add(base, `keep=1&${field.toUpperCase()}=v`));
        put(isGlobal ? 'site' : 'valueless', add(base, `page&${field}=v&keep=1`));
      });
      for (const raw of provider.rawRules || []) for (const s of sample(raw)) put('raw', host + '/a' + s + (s.includes('?') ? '' : '?b=1'));
      names.forEach((field, i) => { if (h === 0 && i % 5 === 0) put('signed', add(base, `${field}=v&utm_source=1&X-Amz-Signature=ab&z=1`)); });
      put('clean', add(base, 'a&b=&&c=%zz&d=%C3%A9&q=a%26b+c'));
    });
    for (const exception of provider.exceptions || []) {
      for (const url of sample(exception).filter(isURL)) {
        const own = names.length ? names[url.length % names.length] : 'x';
        put('exception', add(url, `a=1&utm_source=2&${own}=3&fbclid=4&b=5`));
      }
    }
    for (const redirection of provider.redirections || []) {
      const marked = redirection.replace(/\((?!\?)[^()]*(?:\([^()]*\)[^()]*)*\)(?=[^()]*$)/, 'TARGETMARK');
      const prefix = marked.startsWith('^') || marked.startsWith('http') ? '' : provider.urlPattern + '/';
      // "host.*url=" needs something in between to be a URL.
      const urls = sample((prefix + marked).replace(/\.\*\??(?=[^/]*TARGETMARK)/, '/x?y=1&')).filter(url => isURL(url) && url.includes('TARGETMARK'));
      if (!urls.length) console.log('no sample for', name, redirection);
      for (const url of urls.slice(0, 2)) {
        for (const target of [encodeURIComponent(TARGET), 'zz']) {
          const wrapped = url.replace('TARGETMARK', target);
          if (!isURL(wrapped)) continue;
          pages.set(new URL(wrapped).href, name);
          for (const other of target === 'zz' ? [] : [TARGET, ...EMBEDDED_TARGETS]) {
            const embedded = url.replace('TARGETMARK', encodeURIComponent(other));
            put('embedded', embedded);
            targets.set(new URL(embedded.replace(/^http:/, 'https:')).href.split('#')[0], new URL(other).href);
          }
        }
      }
    }
    if (provider.completeProvider) for (const host of hosts) { put('block', host + '/a?b=1'); put('block', host + '/a?b=1&sig=2'); pages.set(host + '/a?b=1', name); pages.set(host + '/a?b=1&sig=2', name); }
  });

  const expectedFetch = url => {
    if (tools.isSignedURL(url)) {
      const { cancel, redirectUrl } = original.request(url);
      return cancel || redirectUrl === 'javascript:void(0)' ? 'blocked' : url;
    }
    for (let i = 0; i < 100; i++) {
      const result = original.request(url);
      if (result.cancel || result.redirectUrl === 'javascript:void(0)') return 'blocked';
      if (!result.redirectUrl) break;
      url = result.redirectUrl;
    }
    return new URL(url).href.split('#')[0];
  };

  const browser = await startBrowser();
  const page = await browser.context.newPage();
  // Late start-up work of the browser can abort the first page.
  for (let i = 0; i < 20 && !page.url().startsWith('https://start'); i++) await page.goto('https://start.example/').catch(() => {});
  const started = Date.now();
  const list = [...fetches.keys()];
  const results = await page.evaluate(async list => {
    const results = new Array(list.length);
    let next = 0;
    await Promise.all(Array.from({ length: 24 }, async () => {
      while (next < list.length) {
        const i = next++;
        results[i] = await fetch(list[i], { cache: 'no-store' }).then(r => r.url, () => 'blocked');
      }
    }));
    return results;
  }, list);

  const count = {};
  const wrong = [];
  const limits = new Set();
  list.forEach((url, i) => {
    const kind = fetches.get(url);
    const expected = expectedFetch(targets.get(url) ?? url);
    // Known limit: sites with an exception that depends on a parameter.
    // A target without "https://", in Base64 or with more than one parameter is only read for pages.
    const isLeft = results[i].split('?')[0] === url.split('?')[0] && !expected.startsWith(new URL(url).origin);
    const limit = kind === 'exception' || isLeft;
    const state = expected === results[i] ? 'same'
      : limit && (isLeft || results[i].startsWith(expected.split('?')[0]) && results[i].length > expected.length) ? 'known limit' : 'DIFFERENT';
    if (isLeft && state === 'known limit') limits.add(url.slice(0, 90));
    (count[kind] ??= {})[state] = (count[kind][state] || 0) + 1;
    if (state === 'DIFFERENT') wrong.push(`${kind}\n  url      ${url}\n  original ${expected}\n  browser  ${results[i]}`);
  });

  for (const [url, name] of pages) {
    browser.requests.length = 0;
    const clean = original.clean(url);
    const blocked = original.request(url, 'main_frame').cancel && clean === url;
    const expected = blocked ? 'blocked page' : new URL(clean).href;
    await page.goto(url).catch(() => {});
    if (!blocked) await page.waitForURL(u => u.protocol !== 'chrome-extension:', { timeout: 10000 }).catch(() => {});
    const actual = page.url().includes('/html/siteBlockedAlert.html?source=' + url) ? 'blocked page' : page.url();
    const leaked = clean !== url && new URL(clean).origin !== new URL(url).origin && browser.requests.some(r => new URL(r.url).origin === new URL(url).origin);
    // The browser itself opens some hosts with https only, such as medium.com.
    const isSame = actual === expected || actual === expected.replace(/^http:/, 'https:');
    const state = isSame && !leaked ? 'same' : 'DIFFERENT';
    (count.page ??= {})[state] = (count.page[state] || 0) + 1;
    if (state === 'DIFFERENT') wrong.push(`page ${name}\n  url      ${url}\n  original ${expected}\n  browser  ${actual}${leaked ? ' LEAKED' : ''}`);
  }

  console.log(`part ${part}/${parts}:`, list.length, 'requests,', pages.size, 'pages,', Math.round((Date.now() - started) / 1000), 's', JSON.stringify(count));
  if (process.env.LIMITS) console.log([...limits].join('\n'));
  fs.writeFileSync(process.env.OUT || path.join(require('node:os').tmpdir(), `clearurls-network-${part}.txt`), wrong.join('\n'));
  if (!process.env.OUT) console.log(wrong.slice(0, 10).join('\n'));
  await browser.stop();
})().catch(error => { console.error(error); process.exit(1); });
