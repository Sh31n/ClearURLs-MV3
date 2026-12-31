const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const { loadAddon, createContext } = require('./helpers/addon.cjs');

const root = path.join(__dirname, '..');
const bundled = JSON.parse(fs.readFileSync(path.join(root, 'rules/data.minify.json'), 'utf8'));
const load = options => loadAddon({ rules: bundled, extraRules: true, ...options });
const plain = value => JSON.parse(JSON.stringify(value));

test('signed URLs: nothing is removed', async () => {
  const { clean, request, history } = await load();
  for (const url of [
    'https://bucket.s3.amazonaws.com/a.zip?X-Amz-Date=1&utm_source=2&X-Amz-Signature=abc',
    'https://a.blob.core.windows.net/a?sig=x%3D&utm_source=1',
    'https://a.example/?fbclid=1&HMAC=2#utm_source=3',
    'https://www.amazon.com/dp/B0/ref=sr_1?signature=1&th=1',
  ]) {
    assert.equal(clean(url), url);
    assert.deepEqual(request(url), {});
    assert.equal(history(url).length, 0);
  }
});

test('signed URLs: similar names and empty values do not count', async () => {
  const { clean } = await load();
  for (const [url, expected] of [
    ['https://a.example/?sig=&utm_source=1', 'https://a.example/?sig='],
    ['https://a.example/?sig&utm_source=1', 'https://a.example/?sig'],
    ['https://a.example/?design=1&signature_id=2&utm_source=1', 'https://a.example/?design=1&signature_id=2'],
    ['https://a.example/sig=1?utm_source=1', 'https://a.example/sig=1'],
    ['https://a.example/?utm_source=1#sig=1', 'https://a.example/#sig=1'],
    ['https://a.example/?q=a%26sig=1&utm_source=1', 'https://a.example/?q=a%26sig=1'],
  ]) assert.equal(clean(url), expected);
});

test('signed URLs: wrappers are opened and domains are blocked', async () => {
  const { clean, request } = await load({ settings: { domainBlocking: true, types: ['main_frame', 'image'] } });
  assert.equal(clean('https://www.google.com/url?q=https%3A%2F%2Fb.example%2F%3Futm_source%3D1&sig=2'), 'https://b.example/');
  assert.equal(clean('https://www.google.com/url?q=https%3A%2F%2Fb.example%2F%3Futm_source%3D1%26sig%3D2'), 'https://b.example/?utm_source=1&sig=2');
  assert.deepEqual(request('https://fls-na.amazon.com/x?sig=1', 'image'), { cancel: true });
});

test('extra rules: names are removed, neighbours stay', async () => {
  const { clean } = await load();
  for (const [url, expected] of [
    ['https://a.example/?ttclid=1&gbraid=2&wbraid=3&gad_source=4&gad_campaignid=5&gclsrc=6&ysclid=7&id=8', 'https://a.example/?id=8'],
    ['https://a.example/?hsa_acc=1&hsa_x=2&_hsmi=3&at_medium=4&at_home=5&pk_campaign=6&pk_id=7&_bhlid=8', 'https://a.example/?hsa_x=2&at_home=5&pk_id=7'],
    ['https://www.instagram.com/p/1/?igsi=1&stkn=2&exln=3&img_index=4', 'https://www.instagram.com/p/1/?img_index=4'],
    ['https://www.threads.com/@a/post/1?xmt=1&a=2', 'https://www.threads.com/@a/post/1?a=2'],
    ['https://www.tiktok.com/@a/video/1?is_from_webapp=1&sender_device=pc&lang=tr', 'https://www.tiktok.com/@a/video/1?lang=tr'],
    ['https://x.com/a/status/1?s=20&t=abc&cxt=1&lang=tr', 'https://x.com/a/status/1?lang=tr'],
    ['https://x.com/i/redirect?url=1&t=2&s=3', 'https://x.com/i/redirect?url=1&t=2&s=3'],
    ['https://netflix.com/a?s=20&t=abc', 'https://netflix.com/a?s=20&t=abc'],
    ['https://www.youtube.com/watch?v=1&embeds_referring_euri=2&source_ve_path=3&t=4s', 'https://www.youtube.com/watch?v=1&t=4s'],
    ['https://www.trendyol.com/a-p-1?boutiqueId=1&merchantId=2&tyutm_source=3&adjust_t=4', 'https://www.trendyol.com/a-p-1?boutiqueId=1&merchantId=2'],
    ['https://www.hepsiburada.com/a-p-1?magaza=1&wt_gl=2&wt_inf=3', 'https://www.hepsiburada.com/a-p-1?magaza=1'],
    ['https://www.temu.com/a.html?goods_id=1&_x_ads_channel=2&_x_sessn_id=3&refer_page_name=4', 'https://www.temu.com/a.html?goods_id=1'],
  ]) assert.equal(clean(url), expected);
});

test('extra rules: affiliate click numbers follow the referral setting', async () => {
  const url = 'https://a.example/?irclickid=1&cjevent=2&id=3';
  assert.equal((await load()).clean(url), url);
  assert.equal((await load({ settings: { referralMarketing: false } })).clean(url), 'https://a.example/?id=3');
});

test('extra rules: exceptions for pages that the catalog breaks', async () => {
  for (const referralMarketing of [true, false]) {
    const { clean } = await load({ settings: { referralMarketing } });
    for (const url of [
      'https://www.facebook.com/download/1/a.pdf?av=1&eav=2&paipv=0&ext=3&hash=4',
      'https://www.amazon.sa/spr/returns/contract/1?ref_=orc',
      'https://www.amazon.de/-/en/spr/returns/contract/1?ref_=orc',
      'https://www.ssa.gov/myaccount?utm_source=de&utm_medium=sms&utm_id=1',
    ]) assert.equal(clean(url), url);
    assert.equal(clean('https://www.facebook.com/a?eav=2'), 'https://www.facebook.com/a');
    assert.equal(clean('https://www.amazon.sa/dp/1?ref_=orc'), 'https://www.amazon.sa/dp/1');
    assert.equal(clean('https://www.ssa.gov/a?utm_source=de'), 'https://www.ssa.gov/a');
  }
});

test('extra rules: every expression is valid, the catalog in the storage is not changed', async () => {
  const { context, names } = await load();
  const extra = plain(vm.runInContext('EXTRA_RULES.providers', context));
  for (const provider of Object.values(extra)) {
    for (const rule of [provider.urlPattern, ...(provider.rules || []), ...(provider.exceptions || []), ...(provider.referralMarketing || [])]) new RegExp(rule);
  }
  assert.deepEqual(plain(context.storage.ClearURLsData), bundled);
  assert.equal(new Set(names).size, names.length);
  // Names are not mistyped: these extend the catalog.
  for (const name of ['amazon', 'ebay', 'facebook', 'instagram', 'LinkedIn', 'vk.com', 'youtube', 'bing']) assert.ok(name in extra && name in bundled.providers, name);
});

test('extra rules: they are used after an update of the catalog, also without the known names', async () => {
  const { context, clean } = await load();
  vm.runInContext(`storage.ClearURLsData = {providers: {globalRules: {urlPattern: ".*", rules: ["newtracker"]}}}; start();`, context);
  assert.equal(clean('https://www.instagram.com/?newtracker=1&ttclid=2&igsi=3&a=4'), 'https://www.instagram.com/?a=4');
});

test('sites: names', () => {
  const { context } = createContext();
  for (const [text, site] of [
    ['https://www.Example.com:8080/a?b#c', 'example.com'], ['example.com', 'example.com'], ['m.example.com', 'm.example.com'],
    ['https://www.com/', 'www.com'], ['http://192.168.1.5/', '192.168.1.5'], ['https://müller.de/', 'xn--mller-kva.de'],
    ['chrome://extensions', null], ['chrome-extension://abc/x.html', null], ['', null], ['a b', null], ['about:blank', null],
  ]) assert.equal(context.getSite(text), site, text);
  assert.deepEqual(plain(context.toSiteList(['b.example', 'www.a.example', 'https://b.example/x', 5, null, 'a b'])), ['a.example', 'b.example']);
  for (const wrong of [undefined, null, 'a.example', { a: 1 }]) assert.deepEqual(plain(context.toSiteList(wrong)), []);
});

test('sites: switching off and on', () => {
  const { context } = createContext();
  const change = (url, enabled) => { context.storage.disabledSites = context.changeSite(url, enabled); return plain(context.storage.disabledSites); };
  assert.deepEqual(change('https://www.a.example/x', false), ['a.example']);
  assert.deepEqual(change('https://m.a.example/', false), ['a.example']);
  assert.equal(context.isSiteDisabled('https://m.a.example/'), true);
  assert.equal(context.isSiteDisabled('https://ba.example/'), false);
  assert.deepEqual(change('https://b.example/', false), ['a.example', 'b.example']);
  assert.deepEqual(plain(context.getSiteStatus('https://m.a.example/')), { site: 'm.a.example', enabled: false });
  assert.deepEqual(change('https://m.a.example/', true), ['b.example']);
  assert.deepEqual(change('chrome://extensions', false), ['b.example']);
  assert.equal(context.getSiteStatus('chrome://extensions'), null);
});

test('sites: which requests belong to a page', async () => {
  const { context } = createContext({ settings: { disabledSites: ['off.example'] } });
  context.browser.tabs.get = async id => ({ url: id === 1 ? 'https://www.off.example/' : 'https://on.example/' });
  const part = details => context.isPartOfDisabledSite(details);
  assert.equal(part({ type: 'main_frame', url: 'https://off.example/', tabId: 2 }), true);
  assert.equal(part({ type: 'main_frame', url: 'https://on.example/', initiator: 'https://off.example', tabId: 1 }), false);
  assert.equal(part({ type: 'image', url: 'https://cdn.example/', initiator: 'https://off.example', tabId: -1 }), true);
  assert.equal(part({ type: 'image', url: 'https://off.example/', initiator: 'https://on.example', tabId: -1 }), false);
  assert.equal(await part({ type: 'image', url: 'https://cdn.example/', initiator: 'https://frame.example', tabId: 1 }), true);
  assert.equal(await part({ type: 'image', url: 'https://off.example/', initiator: 'https://on.example', tabId: 2 }), false);
  assert.equal(await part({ type: 'sub_frame', frameId: 3, url: 'https://frame.example/', tabId: 1 }), true);
});

test('permissions: nothing that shows a warning besides the access to all sites', () => {
  const { permissions, optional_permissions, host_permissions } = JSON.parse(fs.readFileSync(path.join(root, 'manifest.json'), 'utf8'));
  assert.deepEqual(permissions, ['contextMenus', 'declarativeNetRequestWithHostAccess', 'scripting', 'storage', 'unlimitedStorage', 'webRequest']);
  assert.equal(optional_permissions, undefined);
  assert.deepEqual(host_permissions, ['<all_urls>']);
  for (const file of [...fs.readdirSync(path.join(root, 'core_js')).filter(name => name.endsWith('.js')).map(name => 'core_js/' + name), 'clearurls.js']) {
    assert.doesNotMatch(fs.readFileSync(path.join(root, file), 'utf8'), /\b(?:webNavigation|downloads)\./, file);
  }
});

test('address: new pages, changes by a script and jumps inside of a page', () => {
  const { context } = createContext();
  const change = url => context.getAddressChange(1, url);
  const load = url => { vm.runInContext('loadedAddresses', context).set(1, url); return change(url); };
  assert.equal(load('https://a.example/one#x'), 'loaded');
  assert.equal(change('https://a.example/one#x'), null, 'a frame was loaded');
  assert.equal(change('https://a.example/one#y'), null, 'a jump');
  assert.equal(change('https://a.example/one?a=1#y'), 'changed');
  assert.equal(change('https://a.example/two'), 'changed');
  assert.equal(load('https://a.example/two'), 'loaded', 'reload');
  assert.equal(context.getAddressChange(2, 'https://a.example/two'), 'changed', 'another tab');
});

test('address: a frame that still shows its old page is tried again, a page is not', async () => {
  for (const [frameId, tries] of [[0, 1], [3, 4]]) {
    let calls = 0;
    const { context } = createContext({ globals: { setTimeout: fn => setImmediate(fn) } });
    vm.runInContext("storage.ClearURLsData = { providers: { a: { urlPattern: '.*', rules: ['utm_source'] } } }; start();", context);
    context.browser.scripting.executeScript = async () => { calls++; return [{ result: false }]; };
    context.historyCleaner({ url: 'https://a.example/#utm_source=1', tabId: 1, frameId });
    for (let i = 0; i < 20; i++) await new Promise(setImmediate);
    assert.equal(calls, tries);
  }
});

test('badge: the number of the browser is increased, the one of a page waits for its address', async () => {
  let text = '';
  const { context } = createContext({ settings: { badgedStatus: true } });
  Object.assign(context.browser.action, { getBadgeText: async () => text, setBadgeText: async details => { text = details.text; } });
  const wait = async () => { for (let i = 0; i < 20; i++) await new Promise(setImmediate); };
  for (let i = 0; i < 3; i++) context.increaseBadged(true, null), context.changeBadge(1, 1);
  await wait();
  assert.equal(text, '3');
  vm.runInContext('increaseCleanedCounter = () => {}', context);
  context.increaseBadged(false, { type: 'main_frame', tabId: 1, url: 'https://b.example/?utm_source=1' });
  context.handlePageRequest(1, 'https://b.example/#x');
  context.handlePageAddress(1, 'https://a.example/other', false);
  await wait();
  assert.equal(text, '3', 'the old page changed its address meanwhile');
  text = ''; // a new page
  context.handlePageAddress(1, 'https://b.example/#y', false);
  context.handlePageAddress(1, 'https://b.example/#y', true);
  await wait();
  assert.equal(text, '1');
  context.storage.badgedStatus = false;
  context.changeBadge(1, 1);
  await wait();
  assert.equal(text, '');
});

test('bypass: only for one URL in one tab', () => {
  const { context } = createContext();
  const { addRules: [rule], removeRuleIds } = plain(context.getBypass('https://a.example/?u=zz|#x', 7));
  assert.deepEqual(removeRuleIds, [rule.id]);
  assert.deepEqual(rule.condition, { urlFilter: '|https://a.example/?u=zz*', tabIds: [7], resourceTypes: ['main_frame'] });
  assert.equal(rule.priority, vm.runInContext('DNR_PRIORITY.bypass', context));
});

test('texts of the new parts exist', () => {
  const messages = JSON.parse(fs.readFileSync(path.join(root, '_locales/en/messages.json'), 'utf8'));
  for (const key of ['popup_html_configs_switch_site', 'disabled_sites', 'disabled_sites_empty', 'list_remove',
    'redirect_html_target', 'redirect_html_original',
    'popup_html_cleaning_tool', 'popup_html_settings', 'popup_html_theme_dark', 'popup_html_theme_light', 'popup_html_statistics_reset_confirm',
    'statistics_since', 'statistics_since_before', 'statistics_paused']) assert.ok(messages[key].message, key);
});

// The page for redirections, with a clock of our own.
async function openRedirectPage(search, answers) {
  const timers = [];
  const element = () => ({ listeners: {}, addEventListener(name, fn) { this.listeners[name] = fn; } });
  const elements = { link: element(), message: element() };
  const opened = [];
  const sessionRules = [];
  let asked = 0;
  const window = { location: { href: 'chrome-extension://test/html/redirect.html' + search, replace: url => opened.push(url), assign: url => opened.push('link ' + url) } };
  window.top = window;
  const document = { getElementById: id => elements[id], body: { hidden: true } };
  const context = vm.createContext({
    URL, window, document, console: { warn() {} }, setTimeout: (fn, delay) => timers.push([delay, fn]),
    chrome: {
      i18n: { getMessage: key => key }, tabs: { getCurrent: async () => ({ id: 5 }) },
      declarativeNetRequest: { updateSessionRules: async rules => { sessionRules.push(plain(rules)); } },
      runtime: { sendMessage: () => { const answer = answers[Math.min(asked++, answers.length - 1)]; return answer instanceof Error ? Promise.reject(answer) : Promise.resolve(answer); } },
    },
  });
  for (const file of ['core_js/bypass.js', 'core_js/pages/redirect.js']) vm.runInContext(fs.readFileSync(path.join(root, file), 'utf8'), context);
  for (const [, fn] of timers.sort((a, b) => a[0] - b[0])) { fn(); await new Promise(setImmediate); }
  return { opened, elements, document, sessionRules, asked: () => asked };
}

test('redirect page: opens the target once', async () => {
  const page = await openRedirectPage('?u=https://w.example/?u=x', [{ response: 'https://b.example/' }]);
  assert.deepEqual(page.opened, ['https://b.example/']);
  assert.equal(page.asked(), 1);
  assert.equal(page.elements.link.href, 'https://b.example/');
});

test('redirect page: asks again after an error, no answer or an empty answer', async () => {
  for (const first of [new Error('closed'), undefined, {}, { response: 'javascript:alert(1)' }]) {
    const page = await openRedirectPage('?u=https://w.example/', [first, { response: 'https://b.example/' }]);
    assert.deepEqual(page.opened, ['https://b.example/']);
    assert.equal(page.asked(), 2);
  }
});

test('redirect page: shows a link if there is never an answer', async () => {
  const page = await openRedirectPage('?u=https://w.example/?u=<b>&a=1', [{}]);
  assert.deepEqual([page.opened, page.asked(), page.document.body.hidden], [[], 3, false]);
  assert.equal(page.elements.link.href, 'https://w.example/?u=<b>&a=1');
  assert.equal(page.elements.link.textContent, 'https://w.example/?u=<b>&a=1');
  let prevented = false;
  await page.elements.link.listeners.click({ preventDefault() { prevented = true; } });
  assert.equal(prevented, true);
  assert.deepEqual(page.opened, ['link https://w.example/?u=<b>&a=1']);
  assert.deepEqual(page.sessionRules[0].addRules[0].condition.tabIds, [5]);
});

test('redirect page: accepts only http and https', async () => {
  for (const search of ['', '?u=', '?u=javascript:alert(1)', '?u=data:text/html,x', '?u=httpsx://a', '?u=//a.example']) {
    const page = await openRedirectPage(search, [{ response: 'https://b.example/' }]);
    assert.deepEqual([page.opened, page.asked(), page.document.body.hidden], [[], 0, true], search);
  }
});

test('own rules: valid and wrong entries', () => {
  const { context } = createContext();
  const list = plain(context.toOwnRuleList([' ref ', 'REF', 'a.b@https://www.Example.com:8080/x?y', 'utm_x @ m.example.com', 'x[0]', '$y@localhost',
    '', '@a.example', 'a b', 'a&b', 'a=b', 'a#b', '.*(', 'a@com', 'a@', 'a@x y', 'a@b@c.example', 'ş', 'a'.repeat(81), 7, null, { a: 1 }, 'a%20']));
  assert.deepEqual(list, ['$y@localhost', 'a.b@example.com', 'ref', 'utm_x@m.example.com', 'x[0]']);
  assert.deepEqual(plain(context.toOwnRuleList('ref')), []);
  assert.equal(context.toOwnRuleList(Array.from({ length: 300 }, (_, i) => 'n' + i)).length, 200);
});

test('own rules: cleaned on the right sites only, names are no expressions', async () => {
  const { clean } = await load({ settings: { ownRules: ['foo.x', 'bar@shop.example', 'x[0]', 'keywords@trendyol.com'] } });
  assert.equal(clean('https://a.example/?foo.x=1&fooxx=2&FOO.X=3&bar=4&x[0]=5&x%5B0%5D=6#foo.x=7'), 'https://a.example/?fooxx=2&bar=4');
  assert.equal(clean('https://shop.example/?bar=1&a=2'), 'https://shop.example/?a=2');
  assert.equal(clean('https://m.shop.example:8080/?Bar=1&a=2'), 'https://m.shop.example:8080/?a=2');
  assert.equal(clean('https://notshop.example/?bar=1'), 'https://notshop.example/?bar=1');
  assert.equal(clean('https://shop.example.org/?bar=1'), 'https://shop.example.org/?bar=1');
  assert.equal(clean('https://www.trendyol.com/x?keywords=1&tyutm_a=2&b=3'), 'https://www.trendyol.com/x?b=3');
  assert.equal(clean('https://shop.example/?bar=1&sig=2'), 'https://shop.example/?bar=1&sig=2');
});

test('report: what was removed, by which rule, and what is left', async () => {
  const { context } = await load({ settings: { ownRules: ['foo', 'bar@a.example'] } });
  const explain = url => plain(context.explainCleaning(url));
  assert.deepEqual(explain(' https://www.a.example/?utm_source=1&foo=2&bar=3&id=4&id=5&q=#ttclid=6&top=7 '), {
    url: 'https://www.a.example/?utm_source=1&foo=2&bar=3&id=4&id=5&q=#ttclid=6&top=7',
    cleaned: 'https://www.a.example/?id=4&id=5&q=#top=7', site: 'a.example', isSigned: false,
    steps: [
      { type: 'removed', text: 'utm_source=1', rule: '(?:%3F)?utm(?:_[a-z_]*)?', source: 'global' },
      { type: 'removed', text: 'foo=2', rule: 'foo', source: 'own' },
      { type: 'removed', text: 'ttclid=6', rule: 'ttclid', source: 'global' },
      { type: 'removed', text: 'bar=3', rule: 'bar', source: 'own' },
    ],
    remaining: [{ name: 'id', value: '5', canBeRule: true }, { name: 'q', value: '', canBeRule: true }, { name: 'top', value: '7', canBeRule: true }],
  });
  const wrapped = explain('https://www.google.com/url?q=https%3A%2F%2Fb.example%2F%3Futm_source%3D1');
  assert.equal(wrapped.cleaned, 'https://b.example/');
  assert.deepEqual(wrapped.steps.map(step => step.type), ['opened', 'removed']);
  assert.equal(explain('https://www.amazon.com/dp/B01/ref=sr_1?psc=1').steps[0].text, '/ref=sr_1');
  assert.equal(explain('https://a.example/?sig=1&utm_source=2').isSigned, true);
  assert.equal(explain('https://a.example/?a%20b=1').remaining[0].canBeRule, false);
  for (const text of ['', 'not a URL', 'ftp://a.example/', 'https://', 'javascript:alert(1)']) assert.equal(explain(text), null);
  // The report and the tool agree for every example of the catalog.
  for (const url of ['https://www.youtube.com/watch?v=1&feature=share&si=2#t=3', 'https://m.facebook.com/a?fbclid=1&__tn__=2&id=3']) {
    assert.equal(explain(url).cleaned, context.pureCleaning(url, true));
  }
});

test('network rules: names of a site are split into rules without changing the rest of a URL', async () => {
  const { context } = createContext();
  // Expressions of the browser and of this test mean the same. A small limit forces all ways to split.
  const apply = (rules, url) => {
    for (let i = 0; i < 50; i++) {
      const rule = rules.find(rule => new RegExp(rule.regexFilter, 'i').test(url));
      if (!rule) return url;
      const groups = new RegExp(rule.regexFilter, 'i').exec(url);
      url = rule.regexSubstitution.replace(/\\(\d)/g, (_, n) => groups[n] ?? '');
    }
    throw new Error('endless: ' + url);
  };
  for (const limit of [105, 130, 220, 2000]) {
    const rules = await context.packNames('https?:\\/\\/(?:[a-z0-9-]+\\.)*?a(?:\\.[a-z]{2,}){1,}[^?#]*',
      ['ref', 'x(?:one|two|three|four)', 'long_name_[a-z]*', 'src', 'b\\.c'], async regex => regex.length <= limit);
    assert.ok(rules.every(rule => rule.regexFilter.length <= limit));
    for (const [query, expected] of [
      ['?ref=1', ''], ['?ref', ''], ['?page&REF=1', '?page'], ['?ref=1&page', '?page'], ['?a=1&ref=2&xone=3&src&b=?ref=1&xtwo=1', '?a=1&b=?ref=1'],
      ['?a=1&&ref=2&', '?a=1&&'], ['?ref=1#ref=2', '#ref=2'], ['?a=1&long_name_q=2#x', '?a=1#x'], ['?refs=1&aref=2&bxc=3', '?refs=1&aref=2&bxc=3'],
      ['?b.c=1&xfour=2&xthree=3&a', '?a'], ['?a=b&c=/x?ref=1', '?a=b&c=/x?ref=1'], ['/ref=1', '/ref=1'],
    ]) assert.equal(apply(rules, 'https://www.a.co.uk/p' + query), 'https://www.a.co.uk/p' + expected, `limit ${limit}: ${query}`);
    assert.equal(apply(rules, 'https://ba.com/?ref=1'), 'https://ba.com/?ref=1');
  }
});

test('network rules: conditions without a regular expression', () => {
  const { context } = createContext();
  const simple = pattern => plain(context.getSimpleCondition(pattern));
  assert.deepEqual(simple('^https?:\\/\\/(?:[a-z0-9-]+\\.)*?github\\.com'), { requestDomains: ['github.com'] });
  assert.deepEqual(simple('^https?:\\/\\/api\\.taiga\\.io'), { requestDomains: ['api.taiga.io'] });
  assert.deepEqual(simple('^https?:\\/\\/(?:[a-z0-9-]+\\.)*?matrix\\.org\\/_matrix\\/'), { urlFilter: '||matrix.org/_matrix/', isUrlFilterCaseSensitive: false });
  for (const pattern of ['^https?:\\/\\/x\\.com\\/i', '^https?:\\/\\/(?:[a-z0-9-]+\\.)*?a(?:\\.[a-z]{2,}){1,}', '^https?:\\/\\/a\\.b\\.com\\/x.*', '.*', '^wss?:\\/\\/a\\.b\\.com', '^https?:\\/\\/a\\.b\\.com\\/x\\?']) {
    assert.equal(simple(pattern), null, pattern);
  }
  const hosts = pattern => plain(context.getPatternHosts(pattern));
  assert.deepEqual(hosts('^https?:\\/\\/(?:[a-z0-9-]+\\.)*?(youtube\\.com|youtu\\.be)'), ['youtube.com', 'youtu.be']);
  assert.deepEqual(hosts('^https?:\\/\\/(?:[a-z0-9-]+\\.)*?twitter.com\\/'), ['twitter.com']);
  for (const pattern of ['^https?:\\/\\/vk\\.com', '^https?:\\/\\/(?:[a-z0-9-]+\\.)*?a\\.com\\/b', '^https?:\\/\\/(?:[a-z0-9-]+\\.)*?google(?:\\.[a-z]{2,}){1,}']) assert.equal(hosts(pattern), null, pattern);
});

test('a frame can only report an address of its own origin', async () => {
  const { context, scripts } = createContext();
  await context.handleFrameAddress('https://b.example/', { url: 'https://b.example/x', tab: { id: 1 }, frameId: 2 });
  vm.runInContext(`storage.ClearURLsData = {providers: {globalRules: {urlPattern: ".*", rules: ["utm_source"]}}}; start();`, context);
  const sender = { url: 'https://b.example/x', tab: { id: 1, url: 'https://a.example/' }, frameId: 2 };
  for (const [url, from] of [['https://c.example/?utm_source=1', sender], [7, sender], ['x', sender], [undefined, sender],
    ['https://b.example/?utm_source=1', { ...sender, frameId: 0 }], ['https://b.example/?utm_source=1', { ...sender, tab: undefined }]]) {
    await context.handleFrameAddress(url, from);
  }
  assert.equal(scripts.length, 0);
  await context.handleFrameAddress('https://b.example/y?utm_source=1', sender);
  assert.deepEqual(plain(scripts[0].args), ['https://b.example/y?utm_source=1', 'https://b.example/y']);
  assert.deepEqual(plain(scripts[0].target), { tabId: 1, frameIds: [2] });
});
