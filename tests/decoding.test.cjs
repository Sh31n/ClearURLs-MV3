const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const { createContext } = require('./helpers/addon.cjs');

// Redirections in frames, images and scripts. Does what the browser does with the rules: the one with the
// highest priority, again and again.
const { context } = createContext();
const evaluate = code => vm.runInContext(code, context);
const compile = rules => Array.from(rules, rule => ({ ...rule, expression: new RegExp(rule.regexFilter, 'i'),
  replacement: rule.regexSubstitution.replace(/\$/g, '$$$$').replace(/\\(\d)/g, '$$$1') }))
  .sort((a, b) => b.priority - a.priority);
const decoding = compile(evaluate('getDecodingRules()'));
const characters = evaluate('DECODED_CHARACTERS');
const skipped = Array.from(evaluate('getSkippedInFrames()'), filter => new RegExp(filter.replace(/\*/g, '.*'), 'i'));

function follow(url, rules = decoding) {
  for (let steps = 0; ; steps++) {
    const rule = rules.find(({ expression, requestDomains }) => expression.test(url) &&
      (!requestDomains || requestDomains.some(host => ('.' + new URL(url).hostname).endsWith('.' + host))));
    if (!rule) return { url, steps };
    assert.ok(steps < 300, 'does not end: ' + url);
    url = url.replace(rule.expression, rule.replacement);
  }
}
const decode = text => follow('https://b.example/~clearurls~' + text);

test('each character of the target is decoded once', () => {
  const texts = ['', 'a/b/c?x=1&y=2', '%2F%252F%25', 'a%2Fb/%3D=%26&%', '%%%%%%%%%', 'a@b:c;d,e+f$g', '/'.repeat(40), '&='.repeat(30),
    'x?u=https%3A%2F%2Fc.example%2F%3Fa%3D%2525', '%23/%2523', 'a/b#c=1&d', '%2F#%2F', '#', 'a#%25'];
  for (const text of texts) assert.equal(decode(encodeURIComponent(text)).url, 'https://b.example/' + text, text);

  let seed = 1;
  const random = n => (seed = seed * 16807 % 2147483647) % n;
  const letters = [...Object.keys(characters), 'a', '2', 'F', '5', '3', 'D', '%2', '%25', '%3A'];
  for (let i = 0; i < 3000; i++) {
    const text = Array.from({ length: random(40) }, () => letters[random(letters.length)]).join('');
    assert.equal(decode(encodeURIComponent(text)).url, 'https://b.example/' + text);
    assert.equal(decode(encodeURIComponent(text + '#' + text)).url, 'https://b.example/' + text + '#' + text);
  }
});

test('other escaped characters stay and need no step, and a second "#" stays escaped', () => {
  assert.deepEqual(decode('%C3%A9%20%22%5B%zz'), { url: 'https://b.example/%C3%A9%20%22%5B%zz', steps: 1 });
  assert.equal(decode('a%23b%23c%23d%2Fe').url, 'https://b.example/a#b%23c%23d/e');
});

test('a frame never needs more than 17 steps', () => {
  const isSkipped = text => skipped.some(regex => regex.test('https://a.example/?u=' + text));
  const all = [];
  let steps = 1 + 1; // "#", and the last one
  for (const [char, { inFrames }] of Object.entries(characters)) {
    const some = Array.from({ length: inFrames + 1 }, (_, n) => encodeURIComponent(char).repeat(n));
    const most = Math.max(...some.map(text => decode(text).steps - 1));
    all.push(some.find(text => decode(text).steps - 1 === most));
    steps += most;
    assert.equal(isSkipped(some[inFrames]), false, char);
    assert.equal(isSkipped(some[inFrames] + encodeURIComponent(char)), true, char);
  }
  assert.ok(steps <= 17, String(steps));
  assert.equal(decode(all.join('') + '%23').steps, steps, 'the steps of the characters add up');
  assert.equal(isSkipped('%C3%A9%20'.repeat(100)), false, 'characters that stay escaped do not count');
});

test('targets in one parameter, as the whole query, in the path and with a checksum', async () => {
  const rules = compile(await vm.runInContext(`getEmbeddedRedirections([
    "^https?:\\\\/\\\\/(?:[a-z0-9-]+\\\\.)*?one\\\\.com\\\\/.*?url=([^&]*)", "^https?:\\\\/\\\\/href\\\\.li\\\\/\\\\?(http.+)",
    "^https?:\\\\/\\\\/(?:[a-z0-9-]+\\\\.)*?links\\\\.gov\\\\.com.*\\\\/track\\\\?.*(https?:\\\\/\\\\/.*)",
    "^https?:\\\\/\\\\/(?:[a-z0-9-]+\\\\.)*?awstrack\\\\.me\\\\/.*\\\\/(https?.*?)\\\\/", "^https?:\\\\/\\\\/(?:[a-z0-9-]+\\\\.)*?disq\\\\.us\\\\/.*?url=([^&]*)%3A"
  ], async () => true)`, context)).map(rule => ({ ...rule, priority: 0 }));
  const all = decoding.concat(rules);
  const T = encodeURIComponent('https://b.example/c/d?e=1&f=2');
  for (const [url, target = 'https://b.example/c/d?e=1&f=2'] of [
    [`https://a.one.com/x?url=${T}&z=1`],
    [`https://href.li/?${T}`],
    ['https://href.li/?https://b.example/c/d?e=1&f=2'],
    ['https://href.li/?https://b.example?e=1&f=2', 'https://b.example/?e=1&f=2'],
    ['https://href.li/?https://b.example', 'https://b.example/'],
    ['https://links.gov.com/track?type=click&enid=1&&&https://b.example/c/d?e=1&f=2'],
    ['https://x.r.eu-west-1.awstrack.me/L0/https:%2F%2Fb.example%2Fc%2Fd%3Fe=1%26f=2/1/0100-000/sig=3'],
    [`https://x.awstrack.me/L0/${T}/1/abc=1`],
    [`https://disq.us/url?url=${T}%3Ahash-_1&cuid=2`],
    ['https://disq.us/url?url=https%3A%2F%2Fb.example%3Ahash&cuid=2', 'https://b.example/'],
    ['https://href.li/?ftp://b.example/', 'https://href.li/?ftp://b.example/'],
  ]) assert.equal(follow(url, all).url, target);
});
