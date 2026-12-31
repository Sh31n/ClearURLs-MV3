const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const list = directory => fs.readdirSync(path.join(root, directory), { withFileTypes: true }).flatMap(entry =>
  entry.isDirectory() ? list(`${directory}/${entry.name}`) : `${directory}/${entry.name}`);
const read = file => fs.readFileSync(path.join(root, file), 'utf8');

const code = ['manifest.json', 'background.js', 'clearurls.js', ...list('core_js').filter(file => file.endsWith('.js')), ...list('html'),
  ...list('css').filter(file => !file.includes('.min.'))];
const sources = code.map(read).join('\n');

test('every file that is delivered is used, and every file that is named exists', () => {
  const pages = ['popup', 'log', 'settings', 'cleaningTool', 'siteBlockedAlert', 'redirect'].map(name => `html/${name}.html`);
  assert.deepEqual(list('html').sort(), pages.sort());

  const files = ['core_js', 'external_js', 'css', 'img'].flatMap(list).filter(file => !file.endsWith('.d.ts'));
  // The name of the two icons for the toolbar is put together in tools.js.
  const isNamed = file => sources.includes(file) || (/clearurls_(?:gray_)?128x128\.png$/.test(file) && sources.includes(path.basename(file, '.png')));
  assert.deepEqual(files.filter(file => !isNamed(file)), []);

  const named = new Set(sources.match(/(?<![\w/])(?:core_js|external_js|css|img|html)\/[\w./-]+\.(?:js|css|png|svg|html)/g));
  assert.deepEqual([...named].filter(file => !fs.existsSync(path.join(root, file))), []);
});

test('every text is used, and every text that is used exists', () => {
  const texts = Object.keys(JSON.parse(read('_locales/en/messages.json')));
  // Names that are put together: tooltips, themes of the popup, reasons in the cleaning tool.
  const isUsed = name => sources.includes(`__MSG_${name}__`) || new RegExp(`(?<!\\w)${name}(?!\\w)`).test(sources) || /^(?:popup_html_theme_(?:dark|light)|report_(?:opened|blocked))$/.test(name) ||
    (name.endsWith('_title') && new RegExp(`injectText\\([^)]*"${name.slice(0, -6)}"`).test(sources));
  assert.deepEqual(texts.filter(name => !isUsed(name)), []);

  const used = [...sources.matchAll(/translate\(\s*["']([\w]+)["']\s*[,)]/g)].map(match => match[1]);
  assert.ok(used.length > 50);
  assert.deepEqual([...new Set(used)].filter(name => !texts.includes(name)), []);
});
