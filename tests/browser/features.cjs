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

const groups = {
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
    await check('the badge starts again on a new page', async () => {
      await page.goto('https://b.example/');
      await sleep(300);
      assert.equal(await badge(b, 'https://b.example/'), '');
    });
    await b.send('getBrowser'); // opens a page of the add-on
    await check('counters are saved and survive a stop of the service worker', async () => {
      await page.goto('https://c.example/?gclid=1');
      await until(() => badge(b, 'https://c.example/'), '1');
      await sleep(3500);
      const before = await storage(b, 'cleanedCounter');
      assert.equal(before, 4);
      await b.send('getBrowser');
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

  async interface(b) {
    await b.send('getBrowser');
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

    await check('popup shows the values and switches the filter', async () => {
      const popup = await openPage('popup.html');
      await popup.setViewportSize({ width: 420, height: 640 });
      if (process.env.SHOTS) await popup.screenshot({ path: process.env.SHOTS + '/popup.png' });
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
      const toggle = async name => { const old = (await b.send('getData', name)).response; await settings.evaluate(name => document.getElementById(name).click(), name); await until(async () => (await b.send('getData', name)).response, !old); await b.send('getBrowser'); };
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
      await b.send('getBrowser');
      fs.rmSync(file);
      assert.equal(await served('https://a.example/?mtm_zz=1&imported=2'), 'https://a.example/?mtm_zz=1');
      assert.equal(await storage(b, 'cleanedCounter'), 1234);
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
      assert.deepEqual(await serve(small), ['hash_status_code_2', 1]);
      assert.equal(await served('https://a.example/?mtm_zz=1&newtracker=2'), 'https://a.example/?mtm_zz=1');
      assert.deepEqual(await serve(small), ['hash_status_code_1', 1]);
    });
    await check('no errors in the pages of the add-on', async () => assert.deepEqual(errors, []));
  },
};

(async () => {
  const names = process.argv.slice(2).length ? process.argv.slice(2) : Object.keys(groups);
  await Promise.all(names.map(async name => {
    const b = await startBrowser({ page: (url, response) => {
      const to = url.startsWith('https://redirect.example/') && new URL(url).searchParams.get('to');
      if (to) { response.statusCode = 302; response.setHeader('location', to); return ''; }
      return '<!doctype html><title>test</title><body>ok';
    } });
    try { await groups[name](b); } catch (error) { failed++; console.log('FAIL', name, error); }
    await b.stop();
  }));
  console.log(failed ? `${failed} failed` : 'all passed');
  process.exit(failed ? 1 : 0);
})();
