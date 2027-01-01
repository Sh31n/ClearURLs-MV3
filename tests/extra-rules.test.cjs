const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { loadAddon, createContext } = require('./helpers/addon.cjs');

// The rules of this version together with the catalog that is delivered with it.
const rules = JSON.parse(fs.readFileSync(path.join(__dirname, '../rules/data.minify.json'), 'utf8'));
const load = settings => loadAddon({ rules, extraRules: true, settings });
const T = encodeURIComponent('https://example.com/a?b=1&c=2');
const target = 'https://example.com/a?b=1&c=2';

test('all patterns are valid, and each has a site', async () => {
  const { context } = await load();
  const providers = vm.runInContext('EXTRA_RULES.providers', context);
  for (const [name, provider] of Object.entries(providers)) {
    assert.ok(new RegExp(provider.urlPattern), name);
    for (const key of ['rules', 'referralMarketing', 'exceptions', 'redirections']) {
      for (const rule of provider[key] ?? []) assert.ok(new RegExp(rule), rule);
    }
    for (const rule of provider.redirectRules ?? []) {
      assert.ok(vm.runInContext('compileDeclaredRedirect', context)(rule), `${name}: ${rule.id}`);
    }
  }
});

test('wrappers of large sites are opened', async () => {
  const { clean } = await load();
  const base64 = Buffer.from(target).toString('base64url');
  for (const url of [
    `https://steamcommunity.com/linkfilter/?u=${T}`, `https://steamcommunity.com/linkfilter/?url=${T}`,
    `https://l.threads.com/?u=${T}&e=AT0`, `https://l.threads.net/?e=1&u=${T}`,
    `https://www.bing.com/ck/a?!&&p=ab&ptn=3&ver=2&hsh=4&fclid=1&u=a1${base64}&ntb=1`,
    `https://forum.donanimhaber.com/ExternalLinkRedirect?module=pgcforum&messageId=1&url=${T}`,
    `https://disq.us/url?url=${T}%3AQl8fabcdefghijklmnopqrstuvw&cuid=1`, `https://disq.us/url?url=${T}:Ql8fabcdefghijklmnopqrstuvw&cuid=1`,
    `https://disq.us/?url=${T}`, `https://link.zhihu.com/?target=${T}`, `https://link.csdn.net/?target=${T}`,
    `https://www.douban.com/link2/?url=${T}`, `https://link.juejin.cn/?target=${T}`, `https://links.jianshu.com/go?to=${T}`,
    `https://www.jianshu.com/go-wild?ac=2&url=${T}`, `https://gitee.com/link?target=${T}`, `https://weibo.cn/sinaurl?u=${T}`,
    `https://www.tiktok.com/link/v2?aid=1988&lang=en&scene=bio_url&target=${T}`,
    `https://www.tiktok.com/link/v2?aid=1988&target=example.com%2Fa%3Fb%3D1%26c%3D2`,
    `https://vk.com/away.php?rh=1&to=${T}`, `https://m.vk.com/away.php?to=${T}`, `https://vk.ru/away.php?to=${T}&cc_key=`,
    `https://ok.ru/dk?cmd=logExternal&st.cmd=logExternal&st.link=${T}&st.name=x`, `https://t.me/iv?url=${T}&rhash=1`,
    `https://search.app/?link=${T}&utm_campaign=x`, `https://medium.com/r/?url=${T}`,
    'https://example-com.cdn.ampproject.org/c/s/example.com/a?b=1&c=2',
    `https://mailchimp.com/mctx/clicks?url=${T}&h=1`, `https://engage.squarespace-mail.com/r?m=1&u=${T}&w=2`,
    `https://email.stripe.com/CL0/${T}/1/0100018f-ab12-1/x=1`, `https://click.redditmail.com/CL0/${T}/1/0100018f-ab12-1/x=1`,
  ]) assert.equal(clean(url), target, url);

  assert.equal(clean('https://www.amazon.com.tr/sspa/click?ie=UTF8&spc=MTo&url=%2FX%2Fdp%2FB01%2Fref%3Dsr_1_1_sspa%3Fkeywords%3Da%26hvadid%3D1&aref=x'),
    'https://www.amazon.com.tr/X/dp/B01');
  assert.equal(clean('https://www.amazon.co.uk/-/en/gp/slredirect/picassoRedirect.html/ref=pa_sp?ie=UTF8&url=%2FX%2Fdp%2FB01'),
    'https://www.amazon.co.uk/X/dp/B01');
});

test('wrappers without a usable target stay', async () => {
  const { clean } = await load();
  for (const url of [
    'https://www.bing.com/ck/a?!&&p=ab&u=a1L3NlYXJjaD9xPXdpa2k&ntb=1', 'https://disq.us/p/2vt2qs2',
    'https://vk.com/away.php?rh=1-2', 'https://www.tiktok.com/link/v2?target=javascript%3Aalert(1)',
    'https://steamcommunity.com/linkfilter/?u=javascript%3Aalert(1)', 'https://medium.com/r/?x=1',
    'https://www.amazon.com/sspa/click?url=https%3A%2F%2Fevil.example%2F',
  ]) assert.equal(clean(url), url);
});

test('an Amazon link cannot lead to another site', async () => {
  const { clean } = await load();
  for (const path of ['%2F%2Fevil.example%2F', '%2F%40evil.example%2F', '%2F%5Cevil.example']) {
    assert.match(clean(`https://www.amazon.com/sspa/click?url=${path}`), /^https:\/\/www\.amazon\.com\//);
  }
});

const dirty = [
  ['https://www.trendyol.com/marka/urun-p-1?boutiqueId=61&merchantId=2&link_userID=9&tyutm_source=x', 'https://www.trendyol.com/marka/urun-p-1?boutiqueId=61&merchantId=2'],
  ['https://www.hepsiburada.com/urun-p-1?magaza=Satici&wt_gl=1&url_src=a&ftid=b', 'https://www.hepsiburada.com/urun-p-1?magaza=Satici'],
  ['https://www.hepsiburada.com/kampanyalar/a?markalar=bingo%2cpapia&trackingId=1&trackingId=2', 'https://www.hepsiburada.com/kampanyalar/a?markalar=bingo%2cpapia'],
  ['https://www.n11.com/urun/a-1?magaza=b&adBidding=true', 'https://www.n11.com/urun/a-1?magaza=b'],
  ['https://www.n11.com/arama?promotions=1&referer=home', 'https://www.n11.com/arama?promotions=1'],
  ['https://www.n11.com/arama?q=telefon&pfx=1&adj_t=2', 'https://www.n11.com/arama?q=telefon'],
  ['https://www.obilet.com/seferler/349-356?ref=homepage', 'https://www.obilet.com/seferler/349-356'],
  ['https://www.amazon.com.tr/dp/B01?crid=M&dib=eyJ&dib_tag=se&keywords=kulak&hvadid=1&hvpos=2&hydadcr=3&linkId=4&psc=1', 'https://www.amazon.com.tr/dp/B01?psc=1'],
  ['https://youtu.be/abc?si=x&t=10', 'https://youtu.be/abc?t=10'],
  ['https://open.spotify.com/track/1?si=x&pi=y&dlsi=z&context=spotify%3Aalbum', 'https://open.spotify.com/track/1?context=spotify%3Aalbum'],
  ['https://www.instagram.com/p/1/?igsh=x&ig_rid=y&img_index=2', 'https://www.instagram.com/p/1/?img_index=2'],
  ['https://www.facebook.com/photo?fbid=1&set=a.2&rdid=x&share_url=y', 'https://www.facebook.com/photo?fbid=1&set=a.2'],
  ['https://www.facebook.com/NASA/?nav_ref=a&nav_source=b&sk=about', 'https://www.facebook.com/NASA/?sk=about'],
  ['https://www.linkedin.com/posts/a?utm_source=share&rcm=x', 'https://www.linkedin.com/posts/a'],
  ['https://www.tumblr.com/a/1?source=share', 'https://www.tumblr.com/a/1'],
  ['https://www.tiktok.com/@a/video/1?_r=1&share_region=TR&social_share_type=0', 'https://www.tiktok.com/@a/video/1'],
  ['https://soundcloud.com/a/b?ref=clipboard&p=a&c=1&si=x&utm_source=clipboard', 'https://soundcloud.com/a/b'],
  ['https://www.nytimes.com/a.html?unlocked_article_code=1&smid=url-share', 'https://www.nytimes.com/a.html?unlocked_article_code=1'],
  ['https://www.bbc.co.uk/news/1?ocid=a&at_medium=b&ns_mchannel=c&at_ptr_name=d', 'https://www.bbc.co.uk/news/1'],
  ['https://www.instagram.com/reel/1/?xtok=x&ndid=y&img_index=2', 'https://www.instagram.com/reel/1/?img_index=2'],
  ['https://www.paypal.com/us/home?ppid=a&cnac=US&rsta=en_US&unptid=b&unp_tpcid=c&pgrp=d&link_ref=e&token=1', 'https://www.paypal.com/us/home?token=1'],
  ['https://www.playstation.com/en-us/ps5/?emcid=a&x=1', 'https://www.playstation.com/en-us/ps5/?x=1'],
  ['https://www.uber.com/us/en/ride/?uclick_id=a&x=1', 'https://www.uber.com/us/en/ride/?x=1'],
  ['https://www.wired.co.uk/article/a?mbid=a&bxid=b&cndid=c&esrc=d&hasha=e&hashb=f&hashc=g&page=2', 'https://www.wired.co.uk/article/a?page=2'],
  ['https://www.google.com.tr/search?client=firefox-b-d&q=a&start=10', 'https://www.google.com.tr/search?q=a&start=10'],
  ['https://shopee.co.id/a-i.1.2?sp_atk=x&xptdk=y', 'https://shopee.co.id/a-i.1.2'],
  ['https://a.example/?id=7&epik=a&s_kwcid=b&ef_id=c&sccid=d&rdt_cid=e&_kx=f&bsft_eid=g&utm_custom1=h&cm_mmca12=i&elqTrackId=j', 'https://a.example/?id=7'],
];
test('tracking of single sites and of advertising systems is removed', async () => {
  const { clean } = await load();
  for (const [url, expected] of dirty) assert.equal(clean(url), expected);
});

test('affiliate networks only if the user does not allow them', async () => {
  const url = 'https://shop.example/p?id=1&awc=1_2&sscid=x&tduid=y&ranSiteID=z&dub_id=w';
  assert.equal((await load({ referralMarketing: true })).clean(url), url);
  assert.equal((await load({ referralMarketing: false })).clean(url), 'https://shop.example/p?id=1');
});

test('logins, signed URLs, searches, shares and shop pages stay as they are', async () => {
  const { clean } = await load({ referralMarketing: false });
  for (const url of [
    'https://accounts.google.com/o/oauth2/v2/auth?client_id=1.apps&redirect_uri=https%3A%2F%2Fb.example%2Fcb&response_type=code&scope=openid%20email&state=xyz&nonce=n&access_type=offline&prompt=consent&code_challenge=c&code_challenge_method=S256',
    'https://accounts.google.com/v3/signin/identifier?continue=https%3A%2F%2Fmail.google.com%2F&flowName=GlifWebSignIn&flowEntry=ServiceLogin&ifkv=x&dsh=S1',
    'https://login.microsoftonline.com/common/oauth2/v2.0/authorize?client_id=1&response_type=code&redirect_uri=https%3A%2F%2Fb.example&scope=openid&state=1&nonce=2',
    'https://login.live.com/oauth20_authorize.srf?client_id=1&scope=openid&response_type=code&redirect_uri=x&state=1',
    'https://github.com/login/oauth/authorize?client_id=1&redirect_uri=x&scope=user&state=1',
    'https://www.facebook.com/v19.0/dialog/oauth?client_id=1&redirect_uri=https%3A%2F%2Fb.example&state=1&scope=email',
    'https://www.linkedin.com/oauth/v2/authorization?response_type=code&client_id=1&redirect_uri=x&state=1&scope=openid',
    'https://x.com/i/oauth2/authorize?response_type=code&client_id=1&redirect_uri=x&scope=a&state=1&code_challenge=c&code_challenge_method=plain',
    'https://www.tiktok.com/v2/auth/authorize/?client_key=1&scope=a&response_type=code&redirect_uri=x&state=1',
    'https://accounts.spotify.com/authorize?client_id=1&response_type=code&redirect_uri=x&scope=a&state=1',
    'https://appleid.apple.com/auth/authorize?client_id=1&redirect_uri=x&response_type=code&state=1&scope=name',
    'https://www.amazon.com/ap/signin?openid.pape.max_auth_age=0&openid.return_to=https%3A%2F%2Fwww.amazon.com%2F&openid.assoc_handle=usflex&openid.mode=checkid_setup',
    'https://www.paypal.com/checkoutnow?token=EC-1&fundingSource=paypal&sessionID=1',
    'https://slack.com/oauth/v2/authorize?client_id=1&scope=a&state=b&redirect_uri=c',
    'https://b.example/cb?code=1&state=2&scope=a&session_state=3&iss=x',
    'https://s3.example/f?X-Amz-Signature=abc&utm_source=1', 'https://b.example/f?sig=abc&epik=1',
    'https://www.google.com/search?q=a+b&tbm=isch', 'https://www.google.com/search?q=a&start=10&sa=N',
    'https://business.facebook.com/business/loginpage/?next=https%3A%2F%2Fbusiness.facebook.com%2F&config_ref=a&context_ref=1', 'https://translate.google.com/translate?u=https%3A%2F%2Fb.example&sl=tr&tl=en&client=search', 'https://www.bing.com/search?q=a&first=11', 'https://duckduckgo.com/?q=a&ia=web',
    'https://yandex.com.tr/search/?text=a', 'https://www.youtube.com/results?search_query=a', 'https://x.com/search?q=a&f=live',
    'https://www.trendyol.com/sr?q=a&wc=1&sst=BEST_SELLER', 'https://www.hepsiburada.com/ara?q=a&siralama=coksatan',
    'https://www.sahibinden.com/arama?query_text=a&price_min=1&sorting=date_desc',
    'https://www.enuygun.com/ucak-bileti/arama/istanbul-ankara/?gidis=08.02.2027&donus=19.02.2027&yetiskin=1',
    'https://www.tumblr.com/share/photo?source=https%3A%2F%2Fb.example%2Fa.jpg&caption=x',
    'https://www.youtube.com/watch?v=1&list=2&index=3&t=4s', 'https://www.wsj.com/a?st=abc',
    'https://www.reddit.com/search/?q=a&type=posts&sort=new', 'https://www.tiktok.com/search?q=a&t=1',
    'https://b.example/list?page=2&sort=price&from=2026-01-01&to=2026-02-01&source=a&cid=3&c=4&t=5&id=6',
  ]) assert.equal(clean(url), url);
});

test('two sites that overlap have an order, so that the browser uses the rules of both', () => {
  const { context } = createContext({ extraRules: true });
  const providers = Object.entries(context.withExtraRules(rules.providers))
    .filter(([, provider]) => provider.urlPattern !== '.*' && !provider.completeProvider && provider.rules?.length)
    .map(([name, { urlPattern }]) => ({ name, expression: new RegExp(urlPattern, 'i'), samples: Array.from(context.getSamplesOrNone(urlPattern)) }));
  const isInside = (a, b) => a.samples.every(sample => b.expression.test(sample));
  const wrong = [];
  for (const a of providers) for (const b of providers) {
    if (a !== b && a.samples.some(sample => b.expression.test(sample)) && !isInside(a, b) && !isInside(b, a)) wrong.push(`${a.name} | ${b.name}`);
  }
  assert.deepEqual(wrong, []);
});
