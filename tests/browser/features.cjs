// Tests everything around the network rules in the browser. Argument: names of the groups, default all.
const { startBrowser } = require('./browser.cjs');
const assert = require('node:assert/strict');
const fs = require('node:fs');

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const until = async (get, expected, ms = 10000) => {
  let value;
  for (const end = Date.now() + ms; Date.now() < end; await sleep(50)) {
    value = await get();
    try { assert.deepEqual(value, expected); return; } catch { /* again */ }
  }
  assert.deepEqual(value, expected);
};
let failed = 0;
async function check(name, test) {
  try { await test(); console.log('ok  ', name); } catch (error) { failed++; console.log('FAIL', name, '\n    ', String(error.message || error).split('\n').slice(0, 14).join('\n     ')); }
}
const storage = (b, key) => b.run(async key => (await chrome.storage.local.get(key))[key], key);
const badge = (b, url) => b.run(async url => {
  const tab = (await chrome.tabs.query({})).find(tab => tab.url?.startsWith(url));
  return tab ? chrome.action.getBadgeText({ tabId: tab.id }) : 'no tab';
}, url);

const stopWorker = async b => {
  const session = await b.context.newCDPSession(b.ui);
  await session.send('ServiceWorker.enable');
  await session.send('ServiceWorker.stopAllWorkers');
  await sleep(300);
};

const groups = {
  async state(b) {
    const page = await b.context.newPage();
    await b.send('getData', 'theme'); // opens a page of the add-on
    const id = new URL(b.ui.url()).host;
    const count = () => b.ui.evaluate(async () => [(await chrome.declarativeNetRequest.getDynamicRules()).length,
      (await chrome.scripting.getRegisteredContentScripts()).length]);

    await check('lost network rules and scripts are made again at the next start of the service worker', async () => {
      const all = await count();
      assert.ok(all[0] > 700 && all[1] === 5, all.join());
      for (const lost of [Infinity, 1]) {
        await b.ui.evaluate(async lost => {
          const ids = (await chrome.declarativeNetRequest.getDynamicRules()).map(rule => rule.id).slice(0, lost);
          await chrome.declarativeNetRequest.updateDynamicRules({ removeRuleIds: ids });
          const scripts = (await chrome.scripting.getRegisteredContentScripts()).map(script => script.id).slice(0, lost);
          await chrome.scripting.unregisterContentScripts({ ids: scripts });
        }, lost);
        assert.notDeepEqual(await count(), all);
        await stopWorker(b);
        await page.goto('https://a.example/start'); // any request starts the service worker
        await until(count, all, 30000);
        await page.goto('https://a.example/?utm_source=1&a=2');
        assert.equal(page.url(), 'https://a.example/?a=2');
      }
    });
    await check('a start of the service worker does not make the rules again', async () => {
      const ms = await b.ui.evaluate(async () => {
        const start = performance.now();
        await chrome.declarativeNetRequest.getDynamicRules();
        return performance.now() - start;
      });
      console.log('     reading all rules:', Math.round(ms), 'ms');
      let changes = 0;
      await stopWorker(b);
      await b.ui.evaluate(() => { window.changes = 0; chrome.storage.onChanged.addListener(c => { if (c.networkRules) window.changes++; }); });
      await page.goto('https://a.example/start');
      await sleep(1500);
      changes = await b.ui.evaluate(() => window.changes);
      assert.equal(changes, 0);
    });
    await check('a web page cannot find the add-on by its pages', async () => {
      await page.goto('https://a.example/');
      const look = file => page.evaluate(async url => {
        const fetched = await fetch(url).then(response => response.status, () => 'closed');
        const image = await new Promise(resolve => { const i = new Image(); i.onload = () => resolve('open'); i.onerror = () => resolve('closed'); i.src = url; });
        const frame = document.createElement('iframe');
        frame.src = url;
        await new Promise(resolve => { frame.onload = resolve; document.body.append(frame); });
        return [fetched, image, frame.contentWindow.length];
      }, file);
      const missing = await look(`chrome-extension://${'a'.repeat(32)}/html/redirect.html`);
      for (const file of ['html/redirect.html', 'html/siteBlockedAlert.html', 'html/popup.html', 'manifest.json', 'img/clearurls.svg']) {
        assert.deepEqual(await look(`chrome-extension://${id}/${file}`), missing, file);
      }
      assert.equal(page.frames().some(frame => /redirect|Blocked/.test(frame.url())), false);
    });
    await check('the page for blocked sites can be reloaded, and opened with back and forward', async () => {
      await page.goto('https://a.example/one');
      const blocked = 'https://test.clearurls.xyz/void/block.svg?a=1';
      await page.goto(blocked).catch(() => {});
      const isOpen = async () => [page.url().endsWith('/html/siteBlockedAlert.html?source=' + blocked), await page.getAttribute('#page', 'href')];
      await until(isOpen, [true, blocked]);
      await page.reload();
      await until(isOpen, [true, blocked]);
      await page.goBack();
      assert.equal(page.url(), 'https://a.example/one');
      await page.goForward();
      await until(isOpen, [true, blocked]);
    });
    await check('the network rules do not depend on the address of this session', async () => {
      const pages = await b.ui.evaluate(async () => (await chrome.declarativeNetRequest.getDynamicRules())
        .map(rule => rule.action.redirect?.regexSubstitution).filter(text => text?.startsWith('chrome-extension:')));
      assert.ok(pages.length > 5);
      assert.deepEqual([...new Set(pages.map(text => new URL(text).host))], [id]);
    });
  },
  async pages(b) {
    const page = await b.context.newPage();
    const open = async url => { b.requests.length = 0; await page.goto(url).catch(() => {}); };

    await check('address: tracking behind # is removed and the state is kept', async () => {
      await open('https://a.example/x?id=1#part&utm_source=2');
      await until(() => page.url(), 'https://a.example/x?id=1#part');
    });
    await check('address: escaped names and upper case are cleaned after loading', async () => {
      await open('https://www.youtube.com/watch?v=1&FEATURE=share&utm%5Fsource=2');
      await until(() => page.url(), 'https://www.youtube.com/watch?v=1');
    });
    await check('address: a single-page app adds tracking', async () => {
      await open('https://a.example/start');
      await page.evaluate(() => history.pushState({ a: 1 }, '', '/next?utm_source=1&q=2'));
      await until(() => page.url(), 'https://a.example/next?q=2');
      assert.deepEqual(await page.evaluate(() => history.state), { a: 1 });
    });
    await check('address: a jump inside of the page is left alone, a reload is cleaned', async () => {
      await open('https://a.example/start');
      await sleep(200);
      await page.evaluate(() => { location.hash = 'utm_source=1&b=2'; });
      await sleep(400);
      assert.equal(page.url(), 'https://a.example/start#utm_source=1&b=2');
      await page.reload();
      await until(() => page.url(), 'https://a.example/start#b=2');
    });
    await check('address: without the option for history changes new pages are still cleaned', async () => {
      await b.send('setData', 'historyListenerEnabled', false);
      await open('https://a.example/x#part&utm_source=2');
      await until(() => page.url(), 'https://a.example/x#part');
      await page.evaluate(() => history.pushState(null, '', '/next?utm_source=1'));
      await sleep(400);
      assert.equal(page.url(), 'https://a.example/next?utm_source=1');
      await b.send('setData', 'historyListenerEnabled', true);
    });
    await check('redirection: the wrapper is not in the history and gets no request', async () => {
      await open('https://a.example/one');
      await page.evaluate(() => { document.body.innerHTML = '<a href="https://www.google.com/url?q=https%3A%2F%2Fb.example%2Ftwo%3Futm_source%3D1&sa=D">x</a>'; });
      b.requests.length = 0;
      await page.click('a');
      await page.waitForURL('https://b.example/two');
      assert.deepEqual(b.requests.map(r => r.url), ['https://b.example/two']);
      await page.goBack();
      assert.equal(page.url(), 'https://a.example/one');
    });
    await check('redirection: opens in a new tab', async () => {
      await open('https://a.example/one');
      await page.evaluate(() => { document.body.innerHTML = '<a target="_blank" href="https://out.reddit.com/t3?url=https%3A%2F%2Fb.example%2Ftab&token=1">x</a>'; });
      const [tab] = await Promise.all([b.context.waitForEvent('page'), page.click('a')]);
      await tab.waitForURL('https://b.example/tab');
      await tab.close();
    });
    await check('redirection: without a usable target the page itself opens', async () => {
      await open('https://www.google.com/url?q=https%3A%2F%2F&utm_source=1');
      await until(() => page.url(), 'https://www.google.com/url?q=https%3A%2F%2F');
      await until(() => b.run(async () => (await chrome.declarativeNetRequest.getSessionRules()).length), 0);
      await open('https://a.example/x?utm_source=1');
      assert.equal(page.url(), 'https://a.example/x');
    });
    await check('redirection from the server into a wrapper', async () => {
      await open('https://redirect.example/?to=' + encodeURIComponent('https://l.facebook.com/l.php?u=https%3A%2F%2Fb.example%2Ffb&h=1'));
      await page.waitForURL('https://b.example/fb', { timeout: 4000 });
      assert.equal(b.requests.some(r => r.url.startsWith('https://l.facebook.com')), false);
    });
    await check('blocked domain: page, link and image', async () => {
      await open('https://test.clearurls.xyz/void/block.svg?a=1#z');
      assert.match(page.url(), /siteBlockedAlert\.html\?source=https:\/\/test\.clearurls\.xyz\/void\/block\.svg\?a=1#z$/);
      await until(() => page.getAttribute('#page', 'href'), 'https://test.clearurls.xyz/void/block.svg?a=1#z');
      await open('https://a.example/');
      assert.equal(await page.evaluate(() => fetch('https://test.clearurls.xyz/void/block.svg').then(() => 'loaded', () => 'blocked')), 'blocked');
    });
    await check('more than 20 scattered tracking fields', async () => {
      const query = Array.from({ length: 30 }, (_, i) => `k${i}=1&utm_${'abcdefghijklmnopqrstuvwxyzabcdef'[i]}=1`).join('&');
      await open('https://many.example/?' + query);
      await until(() => page.url(), 'https://many.example/?' + Array.from({ length: 30 }, (_, i) => `k${i}=1`).join('&'));
    });
    await check('POST keeps method and body', async () => {
      await open('https://a.example/');
      b.requests.length = 0;
      await page.evaluate(() => fetch('/send?utm_source=1&a=1', { method: 'POST', body: 'x' }));
      assert.deepEqual(b.requests.map(r => [r.method, r.url]), [['POST', 'https://a.example/send?a=1']]);
    });
    await check('frames are cleaned', async () => {
      await open('https://a.example/');
      b.requests.length = 0;
      await page.evaluate(() => { document.body.innerHTML = '<iframe src="https://b.example/f?fbclid=1&a=1"></iframe>'; });
      await until(() => b.requests.map(r => r.url), ['https://b.example/f?a=1']);
      for (let i = 0; i < 10; i++) {
        await page.evaluate(i => { document.body.innerHTML = `<iframe src="https://b.example/f${i}?a=1&UTM%5Fsource=3#utm_source=2&x=1"></iframe>`; }, i);
        await until(() => page.frames()[1]?.url(), `https://b.example/f${i}?a=1#x=1`, 4000);
      }
    });
    await check('frames: a script changes the address without a request', async () => {
      await open('https://a.example/');
      await page.evaluate(() => { document.body.innerHTML = '<iframe src="https://b.example/f"></iframe>'; });
      await until(() => page.frames()[1]?.url(), 'https://b.example/f');
      await page.frames()[1].waitForLoadState();
      await page.frames()[1].evaluate(() => history.pushState({ a: 1 }, '', '/n?utm_source=1&q=1'));
      await until(() => page.frames()[1].url(), 'https://b.example/n?q=1');
      assert.deepEqual(await page.frames()[1].evaluate(() => history.state), { a: 1 });
      await page.frames()[1].evaluate(() => history.replaceState(null, '', '/r?utm_source=1#part'));
      await until(() => page.frames()[1].url(), 'https://b.example/r#part');
      await page.frames()[1].evaluate(() => { location.hash = 'utm_source=1'; });
      await sleep(400);
      assert.equal(page.frames()[1].url(), 'https://b.example/r#utm_source=1', 'a jump inside of the page');
      await b.send('setData', 'historyListenerEnabled', false);
      await page.frames()[1].evaluate(() => history.pushState(null, '', '/n?utm_source=2'));
      await sleep(400);
      assert.equal(page.frames()[1].url(), 'https://b.example/n?utm_source=2');
      await b.send('setData', 'historyListenerEnabled', true);
    });
    await check('address: the first script of a page does not see tracking behind #', async () => {
      for (let i = 0; i < 15; i++) {
        await open(`https://early.example/${i}#part=1&utm_source=2&xtor=RSS-1`);
        assert.equal(await page.evaluate(() => window.seen), '#part=1');
      }
      await open('https://early.example/x#fbclid=1');
      assert.equal(await page.evaluate(() => window.seen), '');
      assert.equal(page.url(), 'https://early.example/x');
      for (const url of ['https://early.example/?sig=1#utm_source=1', 'https://early.example/#/route?utm_source=1', 'https://early.example/#access_token=1&state=2']) {
        await open(url);
        assert.equal(page.url(), url);
      }
    });
    await check('redirection in a frame, an image, a script and a request: the wrapper gets no request', async () => {
      const wrap = target => 'https://www.google.com/url?sa=D&q=' + encodeURIComponent(target);
      await open('https://csp.example/');
      const all = async url => {
        b.requests.length = 0;
        await page.evaluate(async url => {
          document.body.innerHTML = '';
          for (const [name, more] of [['iframe'], ['iframe', { sandbox: '' }], ['img'], ['script']]) {
            const element = Object.assign(document.createElement(name), more, { src: url });
            await new Promise(resolve => { element.onload = element.onerror = resolve; document.body.append(element); });
          }
          await fetch(url);
        }, url);
        return b.requests.map(r => r.url);
      };
      assert.deepEqual(await all(wrap('https://b.example/a%20b/%C3%A9?x=1%2B2&utm_source=1&y=3')), Array(5).fill('https://b.example/a%20b/%C3%A9?x=1%2B2&y=3'));
      assert.deepEqual(await all(wrap('https://b.example')), Array(5).fill('https://b.example/'));
      await page.evaluate(url => { document.body.innerHTML = `<iframe src="${url}"></iframe>`; }, wrap('https://b.example/f?a=1#part=%20x&utm_source=1'));
      await until(() => page.frames()[1]?.url(), 'https://b.example/f?a=1#part=%20x');
      // Several characters at once, or the browser would stop the frame: as many as possible of each.
      const usual = 'https://b.example/' + 'x/'.repeat(10) + '@+++,,,;$::?' + 'a=1&'.repeat(8) + 'b=%25%25%25%25';
      assert.deepEqual(await all(wrap(usual + '&utm_source=1')), Array(5).fill(usual));
      // The target as the whole query, as a part of the path and in front of a checksum.
      for (const url of ['https://href.li/?https://b.example/c?d=1&e=2', 'https://a.awstrack.me/L0/https:%2F%2Fb.example%2Fc%3Fd=1%26e=2/1/0100/sig=3',
        'https://disq.us/url?url=https%3A%2F%2Fb.example%2Fc%3Fd%3D1%26e%3D2%3Ahash&cuid=1']) {
        assert.deepEqual(await all(url), Array(5).fill('https://b.example/c?d=1&e=2'), url);
      }
      // The browser stops a frame after 20 steps, so a long target goes over the wrapper as before.
      const long = wrap('https://b.example/' + 'x/'.repeat(40));
      // uBlock Origin in Helium opens the target of such a frame itself.
      const requests = await all(long);
      if (process.env.CHROME) requests[0] = long;
      assert.deepEqual([requests[0], requests[2], requests[3], requests[4]], [long, ...Array(3).fill('https://b.example/' + 'x/'.repeat(40))]);
    });
    await check('a bypass ends when its URL is a file', async () => {
      const url = 'https://www.google.com/url?q=https%3A%2F%2F&file=1';
      await open(url);
      await until(() => b.requests.map(r => r.url), [url]);
      await until(() => b.run(async () => (await chrome.declarativeNetRequest.getSessionRules()).length), 0);
    });
    await check('ping is blocked, also after switching it off and on', async () => {
      const ping = async () => { b.requests.length = 0; await page.evaluate(() => navigator.sendBeacon('https://b.example/ping?a=1')); await sleep(400); return b.requests.length; };
      assert.equal(await ping(), 0);
      await b.send('setData', 'pingBlocking', false);
      const sent = await ping();
      if (process.env.CHROME && !sent) console.log('     this browser blocks pings itself');
      else assert.equal(sent, 1);
      await b.send('setData', 'pingBlocking', true);
      assert.equal(await ping(), 0);
    });
    await check('scripts for Google and Yandex run in the page', async () => {
      await open('https://www.google.com/search?q=a');
      assert.equal(await page.evaluate(() => { window.rwt = 1; return typeof window.rwt; }), 'function');
      await page.evaluate(() => { document.body.innerHTML = '<a data-cthref="/x" href="https://b.example/">link</a>'; });
      await page.hover('a');
      assert.equal(await page.getAttribute('a', 'data-cthref'), null);
      await open('https://yandex.com/search?q=a');
      assert.equal(await page.evaluate(() => window._borschik()), false);
    });
    await check('address: a page that comes from its service worker', async () => {
      await open('https://worker.example/start');
      await page.evaluate(() => navigator.serviceWorker.register('/sw.js').then(() => navigator.serviceWorker.ready));
      await open('https://worker.example/x?a=1#utm_source=1');
      assert.equal(await page.textContent('body'), 'from the worker');
      await until(() => page.url(), 'https://worker.example/x?a=1');
    });
  },

  async counters(b) {
    const page = await b.context.newPage();
    await check('statistics and badge count the same as the original', async () => {
      await page.goto('https://a.example/x?mtm_zz=1&mtm_yy=2&id=3');
      await until(() => badge(b, 'https://a.example/x'), '1'); // one rule removed two fields
      await until(() => b.run(() => [storage.totalCounter, storage.cleanedCounter]), [4, 1]);
      await page.evaluate(() => Promise.all([fetch('/a?mtm_zz=1&mc=2'), fetch('/b?c=1')]));
      await until(() => badge(b, 'https://a.example/x'), '3');
      await until(() => b.run(() => [storage.totalCounter, storage.cleanedCounter]), [7, 3]);
    });
    await check('the badge stays when the page changes its address, and goes on', async () => {
      await page.evaluate(() => history.pushState(null, '', '/x/two'));
      await page.evaluate(() => { location.hash = 'three'; });
      await sleep(400);
      assert.equal(await badge(b, 'https://a.example/x/two'), '3');
      await page.evaluate(() => fetch('/a?mtm_zz=1'));
      await until(() => badge(b, 'https://a.example/x/two'), '4');
      await page.evaluate(() => { document.body.innerHTML = '<iframe src="https://b.example/f?mtm_zz=1"></iframe>'; });
      await until(() => badge(b, 'https://a.example/x/two'), '5');
    });
    await check('the badge counts a page behind a redirection', async () => {
      await page.goto('https://redirect.example/?to=' + encodeURIComponent('https://b.example/to?mtm_zz=1'));
      await until(() => badge(b, 'https://b.example/to'), '1');
      await b.run(() => { storage.totalCounter = 7; storage.cleanedCounter = 3; });
    });
    await check('a redirection in an image counts once, and its target as a new address', async () => {
      await page.goto('https://image.example/');
      const before = await b.run(() => [storage.totalCounter, storage.cleanedCounter]);
      await b.send('setData', 'loggingStatus', true);
      await page.evaluate(() => fetch('https://www.google.com/url?sa=D&q=' + encodeURIComponent('https://b.example/i%20j?mtm_zz=1&b=2&c=3')));
      // Two parameters and the redirection, then three parameters of the target and the two that stay.
      await until(() => b.run(([a, c]) => [storage.totalCounter - a, storage.cleanedCounter - c], before), [8, 2]);
      await until(() => badge(b, 'https://image.example/'), '2');
      const log = (await b.send('getData', 'log')).response.log;
      assert.deepEqual(log.map(e => e.after), ['https://b.example/i j?mtm_zz=1&b=2&c=3', 'https://b.example/i%20j?b=2&c=3']);
      await b.send('setData', 'loggingStatus', false);
      await b.run(() => { storage.log.log = []; });
      await b.run(() => { storage.totalCounter = 7; storage.cleanedCounter = 3; });
    });
    await check('the badge starts again on a new page', async () => {
      await page.goto('https://b.example/');
      await sleep(300);
      assert.equal(await badge(b, 'https://b.example/'), '');
    });
    await b.send('getData', 'theme'); // opens a page of the add-on
    await check('counters are saved and survive a stop of the service worker', async () => {
      await page.goto('https://c.example/?gclid=1');
      await until(() => badge(b, 'https://c.example/'), '1');
      await sleep(3500);
      const before = await storage(b, 'cleanedCounter');
      assert.equal(before, 4);
      await b.send('getData', 'theme');
      const session = await b.context.newCDPSession(b.ui);
      await session.send('ServiceWorker.enable');
      await session.send('ServiceWorker.stopAllWorkers');
      await sleep(500);
      await page.evaluate(() => fetch('/z?fbclid=2'));
      await sleep(800);
      assert.equal((await b.send('getData', 'cleanedCounter')).response, 5);
      const text = await b.ui.evaluate(async () => {
        const tab = (await chrome.tabs.query({})).find(tab => tab.url?.startsWith('https://c.example/'));
        return chrome.action.getBadgeText({ tabId: tab.id });
      });
      assert.equal(text, '2');
    });
    await check('network rules work while the service worker is stopped', async () => {
      const session = await b.context.newCDPSession(b.ui);
      await session.send('ServiceWorker.enable');
      await session.send('ServiceWorker.stopAllWorkers');
      b.requests.length = 0;
      await page.goto('https://d.example/?gclid=1&a=2');
      assert.deepEqual(b.requests.map(r => r.url), ['https://d.example/?a=2']);
    });
    await check('log: entries, page and limit', async () => {
      await b.send('setData', 'loggingStatus', true);
      await b.send('setData', 'logLimit', 3);
      await page.goto('https://e.example/?gclid=1');
      for (let i = 0; i < 4; i++) await page.evaluate(i => fetch('/' + i + '?fbclid=1'), i);
      await until(async () => (await b.send('getData', 'log')).response.log.length, 3);
      const id = new URL(b.ui.url()).host;
      const log = await b.context.newPage();
      await log.goto(`chrome-extension://${id}/html/log.html`);
      await log.waitForSelector('#logTable tbody tr');
      assert.match(await log.innerText('#logTable tbody'), /e\.example\/3\?fbclid=1/);
      if (process.env.SHOTS) await log.screenshot({ path: process.env.SHOTS + '/log.png' });
    });
  },

  async etag(b) {
    const page = await b.context.newPage();
    const log = async () => (await b.send('getData', 'log')).response.log.map(entry => entry.before).filter(url => !url.endsWith('/favicon.ico'));
    const get = path => page.evaluate(path => fetch(path, { cache: 'no-store' }).then(r => r.headers.get('etag')), path);
    const listens = () => b.run(() => chrome.webRequest.onHeadersReceived.hasListener(logETag));

    await check('ETag filter: entries in the log, only if both are on', async () => {
      await b.send('setData', 'loggingStatus', true);
      assert.equal(await listens(), false);
      await b.send('setData', 'eTagFiltering', true);
      assert.equal(await listens(), true);
      await page.goto('https://a.example/');
      await until(async () => (await log()).includes('https://a.example/'), true);
      await b.run(() => { storage.log.log = []; });
      const before = await b.run(() => storage.cleanedCounter);
      assert.equal(await get('/one'), null);
      await until(log, ['https://a.example/one']);
      assert.equal((await b.send('getData', 'log')).response.log[0].rule, 'ETag header was removed from this request');
      assert.equal(await b.run(() => storage.cleanedCounter), before, 'not in the statistics, as in the original');
      await b.send('setData', 'loggingStatus', false);
      assert.equal(await listens(), false);
      assert.equal(await get('/two'), null);
      await b.send('setData', 'loggingStatus', true);
    });
    await check('ETag filter: no entry where nothing is removed', async () => {
      await b.run(() => { storage.log.log = []; });
      await b.send('setSiteStatus', 'https://off.example/', false);
      await page.goto('https://off.example/');
      assert.equal(await get('/x'), '"abc"');
      await page.goto('http://192.168.1.5/');
      assert.equal(await get('/x'), '"abc"');
      await sleep(400);
      assert.deepEqual(await log(), []);
    });
    await check('ETag filter: goes on after a stop of the service worker', async () => {
      await page.goto('https://a.example/');
      const session = await b.context.newCDPSession(b.ui);
      await session.send('ServiceWorker.enable');
      await session.send('ServiceWorker.stopAllWorkers');
      await sleep(500);
      await get('/wakes');
      await sleep(800);
      await get('/three');
      await until(async () => (await log()).includes('https://a.example/three'), true);
    });
  },

  async interface(b) {
    await b.send('getData', 'theme');
    const id = new URL(b.ui.url()).host;
    const errors = [];
    const openPage = async name => {
      const page = await b.context.newPage();
      page.on('pageerror', error => errors.push(name + ': ' + error.message));
      page.on('console', message => message.type() === 'error' && !/Could not download|hash does not match/.test(message.text()) && errors.push(name + ': ' + message.text()));
      await page.goto(`chrome-extension://${id}/html/${name}`);
      await page.waitForFunction(() => document.getElementById('version').textContent && !document.querySelector('h5 b:empty, label:empty'));
      await sleep(700);
      return page;
    };
    const page = await b.context.newPage();
    const served = async url => { b.requests.length = 0; await page.goto(url); return b.requests.at(-1).url; };

    await check('no permission that shows a warning besides the access to all sites', async () => {
      const [permissions, apis] = await b.ui.evaluate(async () => [(await chrome.permissions.getAll()).permissions, [typeof chrome.webNavigation, typeof chrome.downloads]]);
      assert.deepEqual(permissions.sort(), ['contextMenus', 'declarativeNetRequestWithHostAccess', 'scripting', 'storage', 'unlimitedStorage', 'webRequest']);
      assert.deepEqual(apis, ['undefined', 'undefined']);
      const extensions = await b.context.newPage();
      await extensions.goto('chrome://extensions');
      const texts = await extensions.evaluate(async id => (await chrome.developerPrivate.getExtensionInfo(id)).permissions.simplePermissions.map(p => p.message), id);
      assert.deepEqual(texts, []);
      await extensions.close();
    });
    await check('popup: statistics with their date, reset with a question, theme', async () => {
      const today = await b.ui.evaluate(() => new Date().toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }));
      const text = (name, value) => b.ui.evaluate(([name, value]) => chrome.i18n.getMessage(name, value), [name, value]);
      const first = await b.run(() => JSON.parse(JSON.stringify(storage.statisticsSince)));
      assert.ok(first.exact && Date.now() - first.time < 120000);
      await b.send('setData', 'totalCounter', 1234567);
      await b.send('setData', 'cleanedCounter', 617283);
      await b.send('setData', 'statisticsSince', null); // as after an update from 1.28.1
      const popup = await openPage('popup.html');
      const digits = async id => (await popup.textContent(id)).replace(/\D/g, '');
      assert.equal(await digits('#statistics_total_elements'), '1234567');
      assert.equal(await digits('#statistics_value'), '617283');
      assert.equal(await digits('#statistics_value_global_percentage'), '500');
      assert.equal(await popup.textContent('#statistics_since'), await text('statistics_since_before', today));
      for (const gone of ['donate', 'donation_dialog', 'hashStatus', 'rules_status_head']) assert.equal(await popup.$('#' + gone), null);

      await popup.click('#reset_counter_btn');
      assert.equal(await popup.textContent('#reset_counter_btn'), await text('popup_html_statistics_reset_confirm'));
      assert.equal(await storage(b, 'totalCounter'), 1234567);
      await popup.click('#reset_counter_btn');
      await until(() => popup.textContent('#statistics_total_elements'), '0');
      assert.equal(await popup.textContent('#statistics_since'), await text('statistics_since', today));
      assert.equal(await popup.textContent('#reset_counter_btn'), await text('popup_html_statistics_reset_button'));
      const saved = await b.run(() => chrome.storage.local.get(['totalCounter', 'cleanedCounter', 'statisticsSince']));
      assert.deepEqual([saved.totalCounter, saved.cleanedCounter, saved.statisticsSince.exact], [0, 0, true]);
      assert.ok(saved.statisticsSince.time > first.time);

      await popup.evaluate(() => document.getElementById('statistics').click());
      await until(() => popup.textContent('#statistics_since'), await text('statistics_paused', await text('statistics_since', today)));
      await popup.evaluate(() => document.getElementById('statistics').click());
      await until(() => popup.textContent('#statistics_since'), await text('statistics_since', today));
      assert.equal(await popup.isVisible('#loggingPage'), false);
      await popup.evaluate(() => document.getElementById('logging').click());
      await popup.waitForSelector('#loggingPage', { state: 'visible' });
      await popup.evaluate(() => document.getElementById('logging').click());
      await popup.waitForSelector('#loggingPage', { state: 'hidden' });

      const color = () => popup.evaluate(() => getComputedStyle(document.body).backgroundColor);
      assert.equal(await color(), 'rgb(35, 34, 43)');
      await popup.click('#theme');
      await until(color, 'rgb(255, 255, 255)');
      await until(() => storage(b, 'theme'), 'light');
      await popup.close();
      const again = await openPage('popup.html');
      assert.equal(await again.evaluate(() => document.documentElement.dataset.theme), 'light');
      await again.click('#theme');
      await until(() => storage(b, 'theme'), 'dark');
      await again.close();
    });
    await check('popup: English in every browser, and fits also with everything it can show', async () => {
      assert.deepEqual(fs.readdirSync(require('node:path').join(require('./browser.cjs').extension, '_locales')), ['en']);
      await b.send('setData', 'loggingStatus', true);
      await b.send('setData', 'statisticsStatus', false);
      await b.send('setData', 'totalCounter', 123456789012);
      await b.send('setData', 'cleanedCounter', 12345678901);
      await b.send('setData', 'statisticsSince', { time: Date.UTC(2025, 11, 31, 12), exact: false });
      const popup = await b.context.newPage();
      await popup.setViewportSize({ width: 300, height: 600 });
      await popup.addInitScript(() => { chrome.tabs.query = async () => [{ url: 'https://a-long-name-of-a-website.subdomain.department.example.org/' }]; });
      await popup.goto(`chrome-extension://${id}/html/popup.html`);
      await popup.waitForSelector('#site_name:not(:empty)');
      await popup.click('#reset_counter_btn');
      assert.equal(await popup.textContent('#statistics_since'), 'paused, since before 31 Dec 2025');
      assert.equal(await popup.textContent('#statistics_total_elements'), '123,456,789,012');
      assert.equal(await popup.textContent('#statistics_value_global_percentage'), '10.0%');
      assert.equal(await popup.textContent('#reset_counter_btn'), 'Sure? Click again');
      const [height, wide, empty] = await popup.evaluate(() => [document.body.scrollHeight,
        [...document.querySelectorAll('body *')].filter(e => e.getBoundingClientRect().right > 300.5 || (e.scrollWidth > e.clientWidth + 1 && e.clientWidth)).map(e => e.id || e.className || e.tagName),
        [...document.querySelectorAll('span[id], dt, h2 small, .button')].filter(e => !e.textContent).map(e => e.id)]);
      console.log(`     highest popup: ${height} px`);
      assert.deepEqual([wide, empty], [[], []]);
      assert.ok(height <= 600);
      if (process.env.SHOTS) await popup.screenshot({ path: process.env.SHOTS + '/popup-full.png' });
      await popup.close();
      await b.send('setData', 'loggingStatus', false);
      await b.send('setData', 'statisticsStatus', true);
      await b.run(() => resetStatistics());
    });
    await check('export: settings with the date of the statistics, and log', async () => {
      await b.run(() => { storage.totalCounter = 50; storage.cleanedCounter = 5; storage.statisticsSince = { time: 1700000000000, exact: true }; saveOnExit(); });
      const save = async (name, button) => {
        const page = await openPage(name);
        const [file] = await Promise.all([page.waitForEvent('download'), page.click(button)]);
        const content = fs.readFileSync(await file.path(), 'utf8');
        await page.close();
        return [file.suggestedFilename(), JSON.parse(content), content];
      };
      const [name, settings, content] = await save('settings.html', '#export_settings_btn');
      assert.equal(name, 'ClearURLs.conf');
      assert.deepEqual([settings.totalCounter, settings.cleanedCounter, settings.statisticsSince], [50, 5, { time: 1700000000000, exact: true }]);
      assert.deepEqual((await save('log.html', '#export_log_btn')).slice(0, 2), ['ClearURLsLogExport.json', { log: [] }]);

      await b.run(() => resetStatistics());
      const file = require('node:path').join(require('node:os').tmpdir(), `ClearURLs-export-${process.pid}.conf`);
      fs.writeFileSync(file, content);
      const page = await openPage('settings.html');
      await Promise.all([page.waitForEvent('load'), page.setInputFiles('#importSettings', file)]);
      fs.rmSync(file);
      const keys = ['totalCounter', 'cleanedCounter', 'statisticsSince'];
      await until(() => b.run(async keys => { const v = await chrome.storage.local.get(keys); return keys.map(key => v[key]); }, keys), [50, 5, { time: 1700000000000, exact: true }]);
      await page.close();
    });
    await check('popup shows the values and switches the filter', async () => {
      const popup = await openPage('popup.html');
      await popup.setViewportSize({ width: 300, height: 480 });
      if (process.env.SHOTS) {
        await popup.screenshot({ path: process.env.SHOTS + '/popup-dark.png' });
        await popup.evaluate(() => { document.documentElement.dataset.theme = 'light'; });
        await sleep(300);
        await popup.screenshot({ path: process.env.SHOTS + '/popup-light.png' });
      }
      await until(() => popup.isChecked('#globalStatus'), true);
      await popup.evaluate(() => document.getElementById('globalStatus').click());
      await until(() => b.run(async () => (await chrome.declarativeNetRequest.getDynamicRules()).length), 0);
      assert.equal(await served('https://a.example/?mtm_zz=1'), 'https://a.example/?mtm_zz=1');
      assert.equal(await served('https://test.clearurls.xyz/void/index.html?url=https%3A%2F%2Fb.example%2F'), 'https://test.clearurls.xyz/void/index.html?url=https%3A%2F%2Fb.example%2F');
      await popup.evaluate(() => document.getElementById('globalStatus').click());
      await until(async () => (await b.run(async () => (await chrome.declarativeNetRequest.getDynamicRules()).length)) > 300, true);
      assert.equal(await served('https://a.example/?mtm_zz=1'), 'https://a.example/');
      await popup.close();
    });
    await check('settings: switches change the network rules', async () => {
      const settings = await openPage('settings.html');
      if (process.env.SHOTS) await settings.screenshot({ path: process.env.SHOTS + '/settings.png', fullPage: true });
      const toggle = async name => { const old = (await b.send('getData', name)).response; await settings.evaluate(name => document.getElementById(name).click(), name); await until(async () => (await b.send('getData', name)).response, !old); await b.send('getData', 'theme'); };
      const product = 'https://www.amazon.com/dp/B0?tag=ex-20&th=1';
      assert.equal(await served(product), 'https://www.amazon.com/dp/B0?tag=ex-20');
      await toggle('referralMarketing');
      assert.equal(await served(product), 'https://www.amazon.com/dp/B0');
      await toggle('referralMarketing');
      await toggle('domainBlocking');
      assert.equal(await served('https://test.clearurls.xyz/void/block.svg?a=1'), 'https://test.clearurls.xyz/void/block.svg');
      await toggle('domainBlocking');
      assert.equal(await served('http://192.168.1.5/?mtm_zz=1'), 'http://192.168.1.5/?mtm_zz=1');
      await toggle('localHostsSkipping');
      assert.equal(await served('http://192.168.1.5/?mtm_zz=1'), 'http://192.168.1.5/');
      await toggle('localHostsSkipping');
      const etag = () => page.evaluate(() => fetch('/e', { cache: 'no-store' }).then(r => r.headers.get('etag')));
      await page.goto('https://a.example/');
      assert.equal(await etag(), '"abc"');
      await toggle('eTagFiltering');
      assert.equal(await etag(), null);
      await toggle('eTagFiltering');
      await toggle('contextMenuEnabled');
      assert.equal(await b.run(() => new Promise(r => chrome.contextMenus.update('copy-link-to-clipboard', {}, () => r(!chrome.runtime.lastError)))), false);
      await toggle('contextMenuEnabled');
      assert.equal(await b.run(() => new Promise(r => chrome.contextMenus.update('copy-link-to-clipboard', {}, () => r(!chrome.runtime.lastError)))), true);
      await toggle('historyListenerEnabled');
      await page.evaluate(() => history.pushState(null, '', '/n?utm_source=1'));
      await sleep(400);
      assert.equal(page.url(), 'https://a.example/n?utm_source=1');
      await toggle('historyListenerEnabled');

      await settings.fill('#types', 'main_frame');
      await Promise.all([settings.waitForEvent('load'), settings.click('#save_settings_btn')]);
      assert.equal(await storage(b, 'types'), 'main_frame');
      await page.goto('https://a.example/?mtm_zz=1');
      assert.equal(page.url(), 'https://a.example/');
      assert.equal(await page.evaluate(() => fetch('/f?mtm_zz=1').then(r => r.url)), 'https://a.example/f?mtm_zz=1');
      await sleep(500);
      await Promise.all([settings.waitForEvent('load'), settings.click('#reset_settings_btn')]);
      await until(() => b.run(() => storage.types.length), 13);
      assert.equal(await page.evaluate(() => fetch('/f?mtm_zz=1').then(r => r.url)), 'https://a.example/f');
      await settings.close();
    });
    await check('settings: import of a file from the original add-on', async () => {
      const file = require('node:path').join(require('node:os').tmpdir(), `ClearURLs-test-${process.pid}.conf`);
      fs.writeFileSync(file, JSON.stringify({ badgedStatus: false, cleanedCounter: 1234, totalCounter: 5678, watchDogErrorCount: 0,
        types: 'main_frame,image,xmlhttprequest', dataHash: 'x', pingRequestTypes: ['ping'], referralMarketing: false,
        ClearURLsData: JSON.stringify({ providers: { one: { urlPattern: '^https?:\\/\\/a\\.example', rules: ['imported'] } } }), log: '{"log":[]}' }));
      const settings = await openPage('settings.html');
      await Promise.all([settings.waitForEvent('load'), settings.setInputFiles('#importSettings', file)]);
      await b.send('getData', 'theme');
      fs.rmSync(file);
      assert.equal(await served('https://a.example/?mtm_zz=1&imported=2'), 'https://a.example/?mtm_zz=1');
      assert.equal(await storage(b, 'cleanedCounter'), 1234);
      // The file does not say since when it counts.
      const since = await storage(b, 'statisticsSince');
      assert.equal(since.exact, false);
      assert.ok(Date.now() - since.time < 60000);
      await Promise.all([settings.waitForEvent('load'), settings.click('#reset_settings_btn')]);
      await until(async () => await served('https://a.example/?mtm_zz=1&imported=2'), 'https://a.example/?imported=2');
      await settings.close();
    });
    await check('cleaning tool', async () => {
      const tool = await openPage('cleaningTool.html');
      await tool.fill('#dirtyURLs', 'https://a.example/?utm_source=1&b=2\nnot a URL\nhttps://www.google.com/url?q=https%3A%2F%2Fb.example%2F');
      await tool.click('#cleaning_tool_btn');
      await until(() => tool.inputValue('#cleanURLs'), 'https://a.example/?b=2\nnot a URL\nhttps://b.example/');
      await tool.close();
    });
    await check('context menu copies the clean link', async () => {
      await page.goto('https://a.example/');
      await page.evaluate(() => { document.body.innerHTML = '<a href="/x">link</a>'; });
      await page.click('a', { button: 'right' });
      const result = await b.run(async () => {
        const tab = (await chrome.tabs.query({})).find(tab => tab.url === 'https://a.example/');
        const original = chrome.scripting.executeScript;
        let answer;
        const done = new Promise(resolve => { answer = resolve; });
        chrome.scripting.executeScript = details => { const p = original.call(chrome.scripting, details); p.then(r => answer([details.args[0], r[0].result])); return p; };
        chrome.contextMenus.onClicked.dispatch({ menuItemId: 'copy-link-to-clipboard', linkUrl: 'https://b.example/?gclid=1&a=1', frameId: 0 }, tab);
        const value = await done;
        chrome.scripting.executeScript = original;
        return value;
      });
      assert.deepEqual(result, ['https://b.example/?a=1', true]);
    });
    await check('other senders and functions are refused', async () => {
      assert.equal(await b.ui.evaluate(() => Promise.race([chrome.runtime.sendMessage({ function: 'eval', params: ['1'] }).then(r => r ?? null, () => null), new Promise(r => setTimeout(r, 500, null))])), null);
    });
    await check('new rules from the server are used, wrong ones are not', async () => {
      const serve = (text, hash) => b.run(async ([text, hash]) => {
        self.realFetch ??= self.fetch;
        self.fetch = async (url, options) => String(url).includes('rules2.clearurls.xyz')
          ? new Response(String(url).endsWith('.hash') ? hash ?? await sha256(text) : text) : self.realFetch(url, options);
        await checkForNewRules();
        return [storage.hashStatus, Object.keys(storage.ClearURLsData.providers).length];
      }, [text, hash]);
      const small = JSON.stringify({ providers: { globalRules: { urlPattern: '.*', rules: ['newtracker'] } } });
      assert.deepEqual(await serve(small, 'wrong'), ['hash_status_code_3', 206]);
      assert.deepEqual(await serve('{"a":1}'), ['hash_status_code_4', 206]);
      // After an error the server is asked again in an hour, not at each start of the service worker.
      assert.deepEqual(await b.run(() => {
        const wait = storage.lastRuleCheck + 24 * 3600000 - Date.now(), real = checkForNewRules, saved = storage.lastRuleCheck;
        let calls = 0;
        checkForNewRules = () => { calls++; };
        checkForNewRulesIfDue();
        storage.lastRuleCheck -= 3600000;
        checkForNewRulesIfDue();
        checkForNewRules = real;
        storage.lastRuleCheck = saved;
        return [Math.round(wait / 60000), calls];
      }), [60, 1]);
      assert.deepEqual(await serve(small), ['hash_status_code_2', 1]);
      assert.equal(await served('https://a.example/?mtm_zz=1&newtracker=2'), 'https://a.example/?mtm_zz=1');
      assert.deepEqual(await serve(small), ['hash_status_code_1', 1]);
    });
    await check('no errors in the pages of the add-on', async () => assert.deepEqual(errors, []));
  },

  async additions(b) {
    const page = await b.context.newPage();
    const open = async url => { b.requests.length = 0; await page.goto(url).catch(() => {}); };
    const served = async url => { await open(url); return b.requests.map(r => r.url); };

    // Waits for the target, or the next navigation would be mixed up with this one.
    const opens = async (url, target) => { await open(url); await page.waitForURL(target); assert.deepEqual(b.requests.map(r => r.url), [target]); };

    await check('number of rules', async () => {
      const [all, regex] = await b.run(async () => { const r = await chrome.declarativeNetRequest.getDynamicRules(); return [r.length, r.filter(x => x.condition.regexFilter).length]; });
      console.log(`     ${all} network rules, ${regex} with a regular expression`);
      // An expression that is too long for the browser is left out.
      assert.deepEqual(await b.run(async () => {
        const warnings = [];
        const warn = console.warn;
        console.warn = (...text) => warnings.push(text.join(' '));
        const options = Object.fromEntries(NETWORK_SETTINGS.map(key => [key, storage[key]]));
        try { await compileNetworkRules(options, isRegexSupported, getPageURL); } finally { console.warn = warn; }
        return warnings;
      }), []);
      assert.ok(regex < 800, `${regex} regular expressions`);
    });
    await check('the browser can use every redirection of the extra rules', async () => {
      assert.deepEqual(await b.run(async () => {
        const regexes = Object.values(EXTRA_RULES.providers).flatMap(p => compileRedirections(p.redirections, p.redirectRules)).map(r => withoutCaptures(r.expression.source) + '.*');
        const answers = await Promise.all(regexes.map(async regex => (await chrome.declarativeNetRequest.isRegexSupported({ regex, isCaseSensitive: false, requireCapturing: true })).isSupported ? null : regex));
        return answers.filter(Boolean);
      }), []);
    });
    await check('the browser has a network rule for every site and every name of the extra rules', async () => {
      assert.deepEqual(await b.run(async () => {
        const supported = async regex => (await chrome.declarativeNetRequest.isRegexSupported({ regex, isCaseSensitive: false, requireCapturing: true })).isSupported;
        const known = withExtraRules(storage.ClearURLsData.providers);
        const missing = [];
        for (const [name, extra] of Object.entries(EXTRA_RULES.providers)) {
          const pattern = known[name].urlPattern;
          const base = pattern === '.*' ? '[^?#]*' : getQueryBase(pattern);
          for (const regex of [pattern, ...(extra.exceptions || [])]) if (!(await supported(regex))) missing.push(name + ': ' + regex);
          for (const rule of [...(extra.rules || []), ...(extra.referralMarketing || [])]) {
            // Names that can be listed one by one do not need an expression.
            if (pattern !== '.*' && listMatches(parseRegExp(rule))) continue;
            if (!(await packNames(base, [asRawName(rule)], supported)).length) missing.push(name + ': ' + rule);
          }
        }
        return missing;
      }), []);
    });
    await check('wrappers of large sites, and pages of the same sites without a detour', async () => {
      const target = 'https://b.example/a?b=1', t = encodeURIComponent(target);
      for (const url of [`https://steamcommunity.com/linkfilter/?u=${t}`, `https://l.threads.com/?u=${t}&e=x`, `https://www.bing.com/ck/a?!&&p=a&u=a1${Buffer.from(target).toString('base64url')}&ntb=1`,
        `https://forum.donanimhaber.com/ExternalLinkRedirect?module=x&url=${t}`, `https://disq.us/url?url=${t}%3AQl8fabcdefghijklmnopqrstuvw&cuid=1`,
        `https://www.tiktok.com/link/v2?aid=1&target=${t}`, 
        // uBlock Origin in Helium blocks this host before anything else.
        ...(process.env.CHROME ? [] : [`https://click.redditmail.com/CL0/${t}/1/0100018f-ab-1/x=1`])]) await opens(url, target);
      await opens('https://www.amazon.com.tr/sspa/click?spc=1&url=%2FX%2Fdp%2FB01%2Fref%3Dsr_1', 'https://www.amazon.com.tr/X/dp/B01');
      const detours = [];
      page.on('framenavigated', frame => { if (frame.url().startsWith('chrome-extension:')) detours.push(frame.url()); });
      const urls = ['https://www.amazon.com/dp/B01?psc=1', 'https://steamcommunity.com/app/1', 'https://www.bing.com/search?q=a', 'https://www.tiktok.com/@a', 'https://vk.com/feed', 'https://email.stripe.com/x', 'https://t.me/a', 'https://medium.com/@a/b'];
      for (const url of urls) assert.deepEqual(await served(url), [url]);
      assert.deepEqual(detours, []);
    });
    await check('signed URLs arrive as they are, for pages and files', async () => {
      const signed = 'https://a.example/f?mtm_aa=1&mtm_bb=2&X-Goog-Signature=ab&mtm_zz=3';
      assert.deepEqual(await served(signed + '#utm_source=4'), [signed]);
      await sleep(400);
      assert.equal(page.url(), signed + '#utm_source=4');
      assert.equal(await page.evaluate(url => fetch(url).then(r => r.url), signed), signed);
      assert.deepEqual(await served('https://a.example/f?mtm_zz=1&sig='), ['https://a.example/f?sig=']);
    });
    await check('signed URLs: a blocked domain stays blocked, a wrapper is opened', async () => {
      await open('https://test.clearurls.xyz/void/block.svg?sig=1');
      assert.match(page.url(), /siteBlockedAlert/);
      await open('https://www.google.com/url?q=https%3A%2F%2Fb.example%2Fs%3Fsig%3D1%26mtm_zz%3D2&sig=3');
      await page.waitForURL('https://b.example/s?sig=1&mtm_zz=2');
    });
    await check('extra rules and exceptions', async () => {
      assert.deepEqual(await served('https://a.example/?ttclid=1&gad_source=2&hsa_kw=3&id=4'), ['https://a.example/?id=4']);
      assert.deepEqual(await served('https://www.trendyol.com/p?merchantId=1&tyutm_source=2&adjust_t=3'), ['https://www.trendyol.com/p?merchantId=1']);
      assert.deepEqual(await served('https://x.com/a/status/1?s=20&t=ab&cxt=2'), ['https://x.com/a/status/1']);
      for (const url of ['https://www.facebook.com/download/1/a.pdf?av=1&eav=2&paipv=0&hash=4', 'https://www.amazon.sa/spr/returns/contract/1?ref_=orc',
        'https://www.ssa.gov/myaccount?utm_source=de&utm_medium=sms']) assert.deepEqual(await served(url), [url]);
    });
    await check('a server that adds a needed parameter again: the page opens', async () => {
      await open('https://www.ssa.gov/myaccount');
      assert.equal(page.url(), 'https://www.ssa.gov/myaccount?utm_source=again');
      assert.equal(b.requests.length, 2);
    });
    await check('redirect page: right after a page without a target the next wrapper is opened', async () => {
      for (let i = 0; i < 12; i++) {
        await open('https://www.google.com/url?q=https%3A%2F%2F&n=' + i);
        await page.waitForURL(url => url.protocol === 'https:');
        await open('https://l.facebook.com/l.php?u=https%3A%2F%2Fb.example%2Fn' + i);
        await page.waitForURL('https://b.example/n' + i);
      }
    });
    await check('redirect page: special characters in a URL without a target', async () => {
      for (const url of ['https://www.google.com/url?q=zz|', 'https://www.google.com/url?q=zz*^|a$', 'https://www.google.com/url?q=' + 'z'.repeat(6000)]) {
        await open(url);
        await page.waitForURL(url, { timeout: 4000 });
        assert.deepEqual(b.requests.map(r => r.url), [url]);
      }
    });
    await check('redirect page: a second try after an error', async () => {
      await b.run(() => { self.realResolve = resolveRedirect; let n = 0; resolveRedirect = (...args) => n++ ? self.realResolve(...args) : Promise.reject('test'); });
      await open('https://l.facebook.com/l.php?u=https%3A%2F%2Fb.example%2Fagain');
      await page.waitForURL('https://b.example/again', { timeout: 4000 });
    });
    await check('redirect page: a link if the worker never answers', async () => {
      await b.run(() => { resolveRedirect = () => new Promise(() => {}); });
      const url = 'https://l.facebook.com/l.php?u=https%3A%2F%2Fb.example%2F%3Ca%3E&x="<img src=1>';
      await open(url);
      await page.waitForSelector('#link', { state: 'visible', timeout: 6000 });
      const href = await page.getAttribute('#link', 'href');
      assert.equal(href, new URL(url).href);
      assert.equal(await page.textContent('#link'), href);
      assert.notEqual(await page.textContent('#message'), '');
      if (process.env.SHOTS) await page.screenshot({ path: process.env.SHOTS + '/redirect.png' });
      assert.equal(b.requests.length, 0);
      await page.click('#link');
      await page.waitForURL(href);
      await b.run(() => { resolveRedirect = self.realResolve; });
      await until(() => b.run(async () => (await chrome.declarativeNetRequest.getSessionRules()).length), 0);
    });
  },

  async sites(b) {
    await b.send('getData', 'theme');
    const id = new URL(b.ui.url()).host;
    const page = await b.context.newPage();
    const load = async (url, wanted) => { b.requests.length = 0; await page.goto(url).catch(() => {}); if (wanted) await until(() => b.requests.map(r => r.url).sort(), [...wanted].sort()); return b.requests.map(r => r.url); };
    const counters = () => b.run(() => [storage.totalCounter, storage.cleanedCounter]);
    const popupFor = async url => {
      const popup = await b.context.newPage();
      await popup.addInitScript(url => { chrome.tabs.query = async () => [{ url }]; }, url);
      await popup.goto(`chrome-extension://${id}/html/popup.html`);
      await popup.waitForFunction(() => document.getElementById('configs_switch_site').textContent);
      await sleep(300);
      return popup;
    };
    const toggle = async (popup, sites) => { await popup.evaluate(() => document.getElementById('siteStatus').click()); await until(() => storage(b, 'disabledSites'), sites); await b.send('getData', 'theme'); };
    const ON = ['https://www.off.example/page?id=1', 'https://cdn.example/i', 'https://frame.example/f', 'https://deep.example/d'];
    const OFF = ['https://www.off.example/page?mtm_zz=1&id=1', 'https://cdn.example/i?mtm_zz=1', 'https://frame.example/f?mtm_zz=1', 'https://deep.example/d?mtm_zz=1'];

    await check('popup: the switch is hidden without a site', async () => {
      const popup = await popupFor('chrome://extensions/');
      assert.equal(await popup.isVisible('#site_section'), false);
      await popup.close();
    });
    await check('popup: switches the site of the page off, with everything it loads', async () => {
      await load(OFF[0], ON);
      const popup = await popupFor(OFF[0]);
      assert.equal(await popup.textContent('#site_name'), 'off.example');
      assert.equal(await popup.isChecked('#siteStatus'), true);
      await toggle(popup, ['off.example']);
      await until(() => popup.isChecked('#siteStatus'), false);
      await popup.setViewportSize({ width: 300, height: 480 });
      if (process.env.SHOTS) await popup.screenshot({ path: process.env.SHOTS + '/popup-site.png' });
      await popup.close();
      await sleep(300);
      const before = await counters();
      await load(OFF[0], OFF);
      await sleep(500);
      assert.deepEqual(await counters(), before);
      assert.equal(await badge(b, 'https://www.off.example/'), '');
    });
    await check('address bar, history, fragment, wrapper, blocked domain and ping stay alone on the site', async () => {
      await load('https://off.example/a?MTM_ZZ=1#utm_source=1');
      await sleep(400);
      assert.equal(page.url(), 'https://off.example/a?MTM_ZZ=1#utm_source=1');
      await page.evaluate(() => history.pushState(null, '', '/n?utm_source=1'));
      await sleep(400);
      assert.equal(page.url(), 'https://off.example/n?utm_source=1');
      assert.equal(await page.evaluate(() => fetch('https://test.clearurls.xyz/void/block.svg').then(() => 'loaded', () => 'blocked')), 'loaded');
      if (!process.env.CHROME) {
        b.requests.length = 0;
        await page.evaluate(() => navigator.sendBeacon('https://b.example/ping'));
        await until(() => b.requests.length, 1);
      }
      await b.send('setSiteStatus', 'https://out.reddit.com/', false);
      const wrapper = 'https://out.reddit.com/t3?url=https%3A%2F%2Fb.example%2F&mtm_zz=1';
      assert.deepEqual(await load(wrapper), [wrapper]);
      assert.equal(page.url(), wrapper);
      await b.send('setSiteStatus', 'https://out.reddit.com/', true);
      await load(wrapper);
      await page.waitForURL('https://b.example/');
    });
    await check('frames of the page: history of a frame stays alone', async () => {
      await load(OFF[0], OFF);
      const frame = page.frames().find(f => f.url().startsWith('https://frame.example'));
      await frame.evaluate(() => history.pushState(null, '', '/g?utm_source=1'));
      await sleep(600);
      assert.equal(frame.url(), 'https://frame.example/g?utm_source=1');
    });
    await check('other sites are still cleaned: links from the site, its files in other pages', async () => {
      await load('https://off.example/start');
      await page.evaluate(() => { document.body.innerHTML = '<a href="https://b.example/two?mtm_zz=1&a=1">x</a>'; });
      await page.click('a');
      await page.waitForURL('https://b.example/two?a=1');
      assert.equal(await page.evaluate(() => fetch('https://off.example/api?mtm_zz=1').then(r => r.url)), 'https://off.example/api');
      assert.deepEqual(await load('https://notoff.example/?mtm_zz=1'), ['https://notoff.example/']);
    });
    await check('it works after a stop of the service worker, and nothing is counted', async () => {
      const session = await b.context.newCDPSession(b.ui);
      await session.send('ServiceWorker.enable');
      await load(OFF[0], OFF);
      await sleep(3500); // until the counters are saved
      const before = (await b.send('getData', 'cleanedCounter')).response;
      await session.send('ServiceWorker.stopAllWorkers');
      await sleep(400);
      const frame = page.frames().find(f => f.url().startsWith('https://frame.example'));
      assert.equal(await frame.evaluate(() => fetch('https://cdn.example/z?mtm_zz=1').then(r => r.url)), 'https://cdn.example/z?mtm_zz=1');
      await sleep(600);
      assert.equal((await b.send('getData', 'cleanedCounter')).response, before);
    });
    await check('settings: list, removal, export and import', async () => {
      await b.send('setSiteStatus', 'http://192.168.1.5/', false);
      await b.send('setSiteStatus', 'https://www.second.example/', false);
      const settings = await b.context.newPage();
      await settings.goto(`chrome-extension://${id}/html/settings.html`);
      await settings.waitForSelector('#disabledSites li');
      const names = () => settings.$$eval('#disabledSites li', list => list.map(li => li.lastChild.textContent));
      await until(names, ['192.168.1.5', 'off.example', 'second.example']);
      if (process.env.SHOTS) await settings.screenshot({ path: process.env.SHOTS + '/settings-sites.png', fullPage: true });
      const exported = (await b.send('storageAsJSON')).response;
      assert.deepEqual(exported.disabledSites, ['192.168.1.5', 'off.example', 'second.example']);
      for (let left = 2; left >= 0; left--) { await settings.click('#disabledSites button'); await until(async () => (await names()).length, left); }
      assert.equal(await settings.isVisible('#disabled_sites_empty'), true);
      await b.send('getData', 'theme');
      await load(OFF[0], ON);
      const file = require('node:path').join(require('node:os').tmpdir(), `ClearURLs-sites-${process.pid}.conf`);
      fs.writeFileSync(file, JSON.stringify({ disabledSites: [...exported.disabledSites, 'https://x y/', 7, '<b>'] }));
      await Promise.all([settings.waitForEvent('load'), settings.setInputFiles('#importSettings', file)]);
      fs.rmSync(file);
      await until(names, ['192.168.1.5', 'off.example', 'second.example']);
      await b.send('getData', 'theme');
      await load(OFF[0], OFF);
      const popup = await popupFor('https://deep.off.example/');
      assert.equal(await popup.isChecked('#siteStatus'), false);
      await toggle(popup, ['192.168.1.5', 'second.example']);
      await popup.close();
      await load(OFF[0], ON);
      await settings.close();
    });
  },

  async copying(b) {
    const id = await b.run(() => chrome.runtime.id);
    const page = await b.context.newPage();
    await b.context.grantPermissions(['clipboard-read', 'clipboard-write']);
    const open = async url => { await page.goto(url); await page.waitForLoadState('load'); await sleep(150); };
    // What the browser finds in the link when it makes its menu, and what is there afterwards.
    const rightClick = async (html, { selector = 'a', before = '' } = {}) => {
      await page.evaluate(([html, before]) => {
        document.body.innerHTML = html;
        if (before) new Function(before)();
        window.seen = null;
        window.addEventListener('contextmenu', event => { window.seen = event.composedPath().find(n => n.href)?.href; }, { once: true });
      }, [html, before]);
      await page.mouse.move(0, 0);
      await page.hover(selector);
      await sleep(400);
      await page.click(selector, { button: 'right', delay: 60 });
      await sleep(50);
      return page.evaluate(selector => [window.seen, document.querySelector(selector).getAttribute('href')], selector);
    };
    const dirty = 'https://b.example/x?mtm_zz=1&a=1';
    const copied = () => page.evaluate(() => navigator.clipboard.readText());

    await check('link: the menu of the browser gets the clean address, the page keeps its link', async () => {
      await open('https://a.example/');
      assert.deepEqual(await rightClick(`<a href="${dirty}">link</a>`), ['https://b.example/x?a=1', dirty]);
      assert.deepEqual(await rightClick('<a href="/rel?mtm_zz=1">link</a>'), ['https://a.example/rel', '/rel?mtm_zz=1']);
      assert.deepEqual(await rightClick('<a href="https://www.google.com/url?q=https%3A%2F%2Fb.example%2F%3Fmtm_zz%3D1"><b>link</b></a>', { selector: 'a b' }).then(r => r[0]), 'https://b.example/');
      assert.deepEqual(await rightClick('<a href="/plain">link</a>'), ['https://a.example/plain', '/plain']);
      assert.deepEqual(await rightClick('<a href="mailto:a@b.example?subject=1">link</a>'), ['mailto:a@b.example?subject=1', 'mailto:a@b.example?subject=1']);
    });
    await check('link: signed URLs, logins and searches stay as they are', async () => {
      for (const url of ['https://s3.example/f?X-Amz-Signature=abc&utm_source=1', 'https://www.google.com/search?q=a+b',
        'https://accounts.google.com/o/oauth2/v2/auth?client_id=1&redirect_uri=https%3A%2F%2Fb.example%2Fcb&response_type=code&scope=openid&state=xyz']) {
        assert.deepEqual(await rightClick(`<a href="${url.replaceAll('&', '&amp;')}">link</a>`), [url, url]);
      }
    });
    await check('link: a site that changes its link when it is pressed, and one that stops the event', async () => {
      const before = "document.querySelector('a').addEventListener('mousedown', e => { e.currentTarget.href = 'https://l.facebook.com/l.php?u=https%3A%2F%2Fb.example%2F%3Fa%3D1&h=x'; });";
      assert.equal((await rightClick('<a href="https://b.example/?a=1">link</a>', { before }))[0], 'https://b.example/?a=1');
      await page.evaluate(() => { document.body.innerHTML = '<a href="https://b.example/?mtm_zz=1">link</a>'; document.querySelector('a').addEventListener('contextmenu', e => { window.seen = e.currentTarget.href; e.stopPropagation(); }); });
      await page.mouse.move(0, 0); await page.hover('a'); await sleep(300); await page.click('a', { button: 'right' });
      assert.equal(await page.evaluate(() => window.seen), 'https://b.example/');
    });
    await check('link: in a shadow tree and in a frame', async () => {
      await page.evaluate(() => {
        document.body.innerHTML = '<div id="host"></div>';
        document.querySelector('#host').attachShadow({ mode: 'open' }).innerHTML = '<a href="https://b.example/?mtm_zz=1">link</a>';
        window.addEventListener('contextmenu', event => { window.seen = event.composedPath().find(n => n.href).href; }, { once: true });
      });
      await page.hover('#host a'); await sleep(300); await page.click('#host a', { button: 'right' });
      assert.equal(await page.evaluate(() => window.seen), 'https://b.example/');
      await page.evaluate(() => { document.body.innerHTML = '<iframe src="https://frame.example/f"></iframe>'; });
      await sleep(800);
      const frame = page.frames().find(f => f.url().startsWith('https://frame.example/'));
      await frame.evaluate(() => { document.body.innerHTML = '<a href="https://b.example/?mtm_zz=1">link</a>'; window.addEventListener('contextmenu', () => { window.seen = document.querySelector('a').href; }); });
      await frame.hover('a'); await sleep(300); await frame.click('a', { button: 'right' });
      assert.equal(await frame.evaluate(() => window.seen), 'https://b.example/');
    });
    await check('link: a left click opens the link as before', async () => {
      await open('https://a.example/');
      await page.evaluate(() => { document.body.innerHTML = '<a href="/next?mtm_zz=1">link</a>'; document.querySelector('a').onclick = e => { e.preventDefault(); window.seen = e.currentTarget.getAttribute('href'); }; });
      await page.click('a');
      assert.equal(await page.evaluate(() => window.seen), '/next?mtm_zz=1');
    });
    const viaWriteText = text => page.evaluate(text => navigator.clipboard.writeText(text), text);
    const viaItem = (text, html) => page.evaluate(([text, html]) => {
      const data = { 'text/plain': new Blob([text], { type: 'text/plain' }) };
      if (html) data['text/html'] = new Blob([html], { type: 'text/html' });
      return navigator.clipboard.write([new ClipboardItem(data)]);
    }, [text, html]);
    const viaCommand = (text, inEvent) => page.evaluate(([text, inEvent]) => {
      const area = document.createElement('textarea');
      area.value = inEvent ? 'other' : text; document.body.append(area); area.select();
      if (inEvent) document.addEventListener('copy', e => { e.clipboardData.setData('text/plain', text); e.preventDefault(); }, { once: true });
      const done = document.execCommand('copy'); area.remove(); return done;
    }, [text, inEvent]);
    await check('share buttons: all ways to write to the clipboard', async () => {
      await open('https://www.youtube.com/');
      const text = 'Look: https://youtu.be/abc?si=xyz&t=10 and https://b.example/?mtm_zz=1', clean = 'Look: https://youtu.be/abc?t=10 and https://b.example/';
      await viaWriteText(text); assert.equal(await copied(), clean);
      await viaWriteText('nothing'); assert.equal(await copied(), 'nothing');
      await viaItem(text); assert.equal(await copied(), clean);
      await viaItem('https://youtu.be/abc?si=x&t=1', '<a href="https://youtu.be/abc?si=x&amp;t=1">v</a>');
      assert.equal(await copied(), 'https://youtu.be/abc?t=1');
      assert.match(await page.evaluate(async () => (await (await navigator.clipboard.read())[0].getType('text/html')).text()), /href="https:\/\/youtu\.be\/abc\?t=1"/);
      assert.equal(await viaCommand(text), true); await until(copied, clean);
      assert.equal(await viaCommand(text, true), true); await until(copied, clean);
      await page.evaluate(() => { document.body.innerHTML = '<input value="https://youtu.be/abc?si=typed">'; });
      await page.click('input'); await page.keyboard.press('Control+a'); await page.keyboard.press('Control+c');
      await sleep(300);
      assert.equal(await copied(), 'https://youtu.be/abc?si=typed', 'what the user copies by hand stays');
    });
    await check('share buttons: the share window of the system', async () => {
      // Stands in for the window. It is there before the add-on, as the one of the browser is.
      const other = await b.context.newPage();
      await other.addInitScript(() => { Navigator.prototype.share = async function (data) { window.shared = { own: this === navigator, ...data }; if (data?.files) window.shared.files = data.files.length; }; });
      const share = async data => { await other.evaluate(data => navigator.share(data && { ...data, ...(data.files && { files: [new File(['a'], 'a.txt')] }) }), data); return other.evaluate(() => window.shared); };
      await other.goto('https://www.youtube.com/');
      assert.deepEqual(await share({ title: 'T', url: 'https://youtu.be/abc?si=x&t=1', text: 'Look: https://b.example/?mtm_zz=1' }), { own: true, title: 'T', url: 'https://youtu.be/abc?t=1', text: 'Look: https://b.example/' });
      assert.deepEqual(await share({ url: '/watch?v=1', files: true }), { own: true, url: '/watch?v=1', files: 1 });
      assert.deepEqual(await share(undefined), { own: true });
      await other.goto('https://a.example/');
      assert.equal((await share({ url: dirty })).url, dirty, 'other sites');
      await other.close();
      await page.bringToFront();
    });
    await check('share buttons: only on the named sites', async () => {
      await open('https://a.example/');
      await viaWriteText(dirty); assert.equal(await copied(), dirty);
      for (const site of ['www.instagram.com', 'open.spotify.com', 'x.com', 'www.threads.com', 'www.linkedin.com', 'www.tumblr.com']) {
        await open(`https://${site}/`);
        await viaWriteText(dirty); assert.equal(await copied(), 'https://b.example/x?a=1', site);
      }
    });
    await check('copying works after a stop of the service worker', async () => {
      const cdp = await b.context.browser()?.newBrowserCDPSession() ?? await b.context.newCDPSession(page);
      const { targetInfos } = await cdp.send('Target.getTargets');
      const worker = targetInfos.find(t => t.type === 'service_worker' && t.url.includes(id));
      if (worker) await cdp.send('Target.closeTarget', { targetId: worker.targetId });
      await viaWriteText(dirty); assert.equal(await copied(), 'https://b.example/x?a=1');
      await open('https://a.example/');
      assert.equal((await rightClick(`<a href="${dirty}">link</a>`))[0], 'https://b.example/x?a=1');
    });
    const scripts = () => b.ui.evaluate(async () => (await chrome.scripting.getRegisteredContentScripts()).map(s => s.id).filter(id => id.startsWith('copy-')).sort().join());
    const ALL = 'copy-link,copy-share,copy-share-page';
    await check('off: main switch, option, and site', async () => {
      await b.send('setData', 'cleanCopying', true);
      const isOff = async () => {
        await sleep(5100); // an answer is used for 5 seconds
        assert.equal((await rightClick(`<a href="${dirty}">link</a>`))[0], dirty, 'page that was open');
        await open('https://www.youtube.com/');
        await viaWriteText(dirty); assert.equal(await copied(), dirty);
        assert.equal((await rightClick(`<a href="${dirty}">link</a>`))[0], dirty, 'new page');
      };
      for (const key of ['cleanCopying', 'globalStatus']) {
        await open('https://www.youtube.com/');
        assert.equal((await rightClick(`<a href="${dirty}">link</a>`))[0], 'https://b.example/x?a=1');
        await b.send('setData', key, false);
        assert.equal(await scripts(), '');
        if (key === 'globalStatus') assert.equal(await b.ui.evaluate(async () => (await chrome.scripting.getRegisteredContentScripts()).length), 0);
        await isOff();
        await b.send('setData', key, true);
        assert.equal(await scripts(), ALL);
      }
      await b.send('setSiteStatus', 'http://192.168.1.5/', false);
      await b.send('setSiteStatus', 'https://youtube.com/', false);
      assert.equal(await scripts(), ALL);
      await isOff();
      await open('https://a.example/');
      assert.equal((await rightClick(`<a href="${dirty}">link</a>`))[0], 'https://b.example/x?a=1');
      await b.send('setData', 'disabledSites', []);
    });
    await check('a script in a page can only have addresses cleaned', async () => {
      const cdp = await b.context.newCDPSession(page);
      const contexts = [];
      cdp.on('Runtime.executionContextCreated', ({ context }) => contexts.push(context));
      await cdp.send('Runtime.enable');
      await sleep(200);
      const own = contexts.find(c => c.origin.includes(id) || c.name.includes('ClearURLs'));
      assert.ok(own, 'content script is there');
      const ask = async message => (await cdp.send('Runtime.evaluate', { contextId: own.id, awaitPromise: true, returnByValue: true,
        expression: `Promise.race([chrome.runtime.sendMessage(${JSON.stringify(message)}).then(r => JSON.stringify(r) ?? 'none', () => 'refused'), new Promise(r => setTimeout(r, 1000, 'no answer'))])` })).result.value;
      assert.equal(await ask({ function: 'cleanCopiedURLs', params: [[dirty, 5]] }), '{"response":["https://b.example/x?a=1",5]}');
      assert.notEqual((await ask({ function: 'setData', params: ['globalStatus', false] })).slice(0, 2), '{"');
      assert.notEqual((await ask({ function: 'getData', params: ['disabledSites'] })).slice(0, 2), '{"');
      assert.equal((await b.send('getData', 'globalStatus')).response, true);
    });
  },

  async ownrules(b) {
    const id = await b.run(() => chrome.runtime.id);
    const page = await b.context.newPage();
    const served = async url => { b.requests.length = 0; await page.goto(url).catch(() => {}); return b.requests[b.requests.length - 1]?.url; };
    const saved = () => storage(b, 'ownRules');
    const open = async name => { const p = await b.context.newPage(); await p.goto(`chrome-extension://${id}/html/${name}`); return p; };
    const shot = (p, name) => process.env.SHOTS ? p.screenshot({ path: `${process.env.SHOTS}/${name}.png`, fullPage: true }) : null;

    await check('cleaning tool: shows what was removed and what is left, and adds rules', async () => {
      const tool = await open('cleaningTool.html');
      await tool.fill('#dirtyURLs', 'https://www.shop.example/p?utm_source=1&foo=2&id=3\nnot a URL\nhttps://b.example/?sig=1&foo=2\nhttps://www.google.com/url?q=https%3A%2F%2Fc.example%2F%3Ffoo%3D1');
      await tool.click('#cleaning_tool_btn');
      await tool.waitForSelector('.report');
      const texts = i => tool.$$eval('.report', (list, i) => [...list[i].querySelectorAll('li code')].map(e => e.textContent), i);
      assert.deepEqual(await texts(0), ['utm_source=1', 'foo=2', 'id=3']);
      assert.deepEqual(await texts(1), ['sig=1', 'foo=2']);
      assert.equal(await tool.locator('.report').nth(1).locator('button').count(), 0, 'a signed URL cannot be changed');
      assert.deepEqual(await texts(2), ['google.com', 'foo=1']);
      await shot(tool, 'tool-before');
      await tool.locator('.report').first().locator('li', { hasText: 'foo=2' }).getByText('Remove on shop.example').click();
      await until(() => tool.inputValue('#cleanURLs'), 'https://www.shop.example/p?id=3\nnot a URL\nhttps://b.example/?sig=1&foo=2\nhttps://c.example/?foo=1');
      await until(saved, ['foo@shop.example']);
      assert.match(await tool.locator('.report').first().textContent(), /foo=2 your own rule/);
      await shot(tool, 'tool-after');
      assert.equal(await served('https://m.shop.example/p?foo=1&id=2'), 'https://m.shop.example/p?id=2');
      assert.equal(await served('https://c.example/?foo=1&id=2'), 'https://c.example/?foo=1&id=2');
      const everywhere = tool.locator('.report').nth(2).getByText('Remove on all sites');
      await everywhere.click();
      await sleep(200);
      assert.deepEqual(await saved(), ['foo@shop.example'], 'asks first');
      await tool.locator('.report').nth(2).getByText('Sure? Click again').click();
      await until(saved, ['foo', 'foo@shop.example']);
      await until(() => served('https://c.example/?a&foo=1&id=2'), 'https://c.example/?a&id=2', 30000); // slow next to other browsers
      await tool.close();
    });
    await check('settings: add, wrong entry, remove', async () => {
      const settings = await open('settings.html');
      await settings.waitForSelector('#ownRules li');
      const names = () => settings.$$eval('#ownRules li', list => list.map(li => li.lastChild.textContent));
      await settings.fill('#ownRule', 'a b&c'); await settings.press('#ownRule', 'Enter');
      await settings.waitForSelector('#own_rules_wrong:not([hidden])');
      assert.deepEqual(await names(), ['foo', 'foo@shop.example']);
      await settings.fill('#ownRule', 'bar@https://www.other.example/x'); await settings.click('#own_rules_add');
      await until(names, ['bar@other.example', 'foo', 'foo@shop.example']);
      assert.equal(await settings.isVisible('#own_rules_wrong'), false);
      await shot(settings, 'settings-own');
      await settings.click('#ownRules button[aria-label="Remove foo"]');
      await until(names, ['bar@other.example', 'foo@shop.example']);
      assert.equal(await served('https://c.example/?foo=1&id=2'), 'https://c.example/?foo=1&id=2');
      await settings.close();
    });
    await check('network rules: spelling, port, path, sub-requests, site rules of the catalog next to it', async () => {
      await b.send('setData', 'ownRules', ['bar@other.example', 'x[0]@other.example', 'c.d@trendyol.com', 'mtm_own@youtube.com']);
      for (const [url, expected] of [
        ['https://other.example/?a&BAR=1&b=2&x%5B0%5D=3&bar', 'https://other.example/?a&b=2'],
        ['https://other.example/?bar=1#x', 'https://other.example/'],
        ['https://other.example/?rebar=1&bar2=2', 'https://other.example/?rebar=1&bar2=2'],
        ['https://another.example/?bar=1', 'https://another.example/?bar=1'],
        ['https://c.example/?u=https://other.example/?bar=1', 'https://c.example/?u=https://other.example/?bar=1'],
        ['https://www.trendyol.com/x?c.d=1&cxd=2&tyutm_a=3&q=4', 'https://www.trendyol.com/x?cxd=2&q=4'],
        ['https://www.youtube.com/watch?v=1&mtm_own=2&si=3', 'https://www.youtube.com/watch?v=1'],
        ['https://other.example/?sig=abc&bar=1', 'https://other.example/?sig=abc&bar=1'],
      ]) assert.equal(await served(url), expected, url);
      await served('https://c.example/');
      b.requests.length = 0;
      await page.evaluate(() => fetch('https://api.other.example/x?bar=1&k=2'));
      assert.equal(b.requests[0].url, 'https://api.other.example/x?k=2');
    });
    await check('address bar and copied links', async () => {
      await served('https://other.example/');
      await page.evaluate(() => history.pushState({}, '', '/next?bar=1&k=2#bar=3'));
      await until(() => page.url(), 'https://other.example/next?k=2');
      assert.deepEqual((await b.run(() => cleanCopiedURLs(['https://other.example/?bar=1&k=2'], 'https://a.example/'))), ['https://other.example/?k=2']);
    });
    await check('export and import, wrong entries are left out, a restart of the worker', async () => {
      const exported = (await b.send('storageAsJSON')).response;
      assert.deepEqual(exported.ownRules, ['bar@other.example', 'c.d@trendyol.com', 'mtm_own@youtube.com', 'x[0]@other.example']);
      await b.send('setData', 'ownRules', []);
      assert.equal(await served('https://other.example/?bar=1'), 'https://other.example/?bar=1');
      const settings = await open('settings.html');
      const file = require('node:path').join(require('node:os').tmpdir(), `ClearURLs-own-${process.pid}.conf`);
      fs.writeFileSync(file, JSON.stringify({ ownRules: ['.*', '(((', 'a&b', 5, null, 'bar@other.example', 'bar@OTHER.example'] }));
      await Promise.all([settings.waitForEvent('load'), settings.setInputFiles('#importSettings', file)]);
      fs.rmSync(file);
      assert.deepEqual(await saved(), ['bar@other.example']);
      assert.equal(await served('https://other.example/?bar=1&mtm_zz=2'), 'https://other.example/');
      await settings.close();
    });
    await check('200 rules fit, the others keep working', async () => {
      await b.send('setData', 'ownRules', Array.from({ length: 250 }, (_, i) => `own${i}@site${i}.example`));
      assert.equal((await saved()).length, 200);
      const [all, count] = await b.run(async () => { const r = await chrome.declarativeNetRequest.getDynamicRules(); return [r.length, r.filter(x => x.condition.regexFilter).length]; });
      console.log(`     ${all} network rules with 200 own rules, ${count} with a regular expression`);
      // The browser only limits those with an expression.
      assert.ok(count < 1000, `${count} regular expressions`);
      assert.equal(await served('https://site99.example/?own99=1&mtm_zz=2&k=3'), 'https://site99.example/?k=3');
      await b.send('setData', 'ownRules', []);
    });
  },
};

(async () => {
  const names = process.argv.slice(2).length ? process.argv.slice(2) : Object.keys(groups);
  await Promise.all(names.map(async name => {
    const b = await startBrowser({ page: (url, response) => {
      const to = url.startsWith('https://redirect.example/') && new URL(url).searchParams.get('to');
      if (to) { response.statusCode = 302; response.setHeader('location', to); return ''; }
      if (url.endsWith('&file=1')) { response.setHeader('content-disposition', 'attachment; filename=a.txt'); return 'x'; }
      if (url === 'https://worker.example/sw.js') {
        response.setHeader('content-type', 'text/javascript');
        return "self.onactivate = event => event.waitUntil(clients.claim()); self.onfetch = event => { if (event.request.mode === 'navigate') event.respondWith(new Response('from the worker', { headers: { 'content-type': 'text/html' } })); };";
      }
      if (url.startsWith('https://early.example/')) return '<!doctype html><script>window.seen = location.hash</script><title>test</title><body>ok';
      if (url === 'https://csp.example/') response.setHeader('content-security-policy', "default-src 'self' https://www.google.com https://b.example https://href.li https://a.awstrack.me https://disq.us");
      if (url === 'https://www.ssa.gov/myaccount') { response.statusCode = 302; response.setHeader('location', url + '?utm_source=again'); return ''; }
      if (url.startsWith('https://www.off.example/')) return '<!doctype html><title>test</title><body><img src="https://cdn.example/i?mtm_zz=1"><iframe src="https://frame.example/f?mtm_zz=1"></iframe>';
      if (url.startsWith('https://frame.example/')) return '<!doctype html><title>test</title><body><img src="https://deep.example/d?mtm_zz=1">';
      return '<!doctype html><title>test</title><body>ok';
    } });
    try { await groups[name](b); } catch (error) { failed++; console.log('FAIL', name, error); }
    await b.stop();
  }));
  console.log(failed ? `${failed} failed` : 'all passed');
  process.exit(failed ? 1 : 0);
})();
