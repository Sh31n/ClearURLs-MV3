// The add-on before the change to Manifest V3, read from the git history. The tests compare with it.
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const addonRoot = path.resolve(__dirname, '../..');
const catalog = JSON.parse(fs.readFileSync(path.join(__dirname, '../fixtures/rules.json'), 'utf8'));

const ORIGINAL = '5fdc21e'; // ClearURLs 1.28.0
const readAddonSource = file => execFileSync('git', ['show', `${ORIGINAL}:${file}`], { cwd: addonRoot, encoding: 'utf8' });

async function loadAddon({
  rules = catalog, settings = {}, pollute = false,
  readSource = readAddonSource, expectedProviderNames = Object.keys(rules.providers),
} = {}) {
  let requestListener;
  let historyListener;
  let resolveReady;
  let rejectReady;
  const ready = new Promise((resolve, reject) => { resolveReady = resolve; rejectReady = reject; });
  const scripts = [];
  const storage = {
    dataHash: 'fixture', globalStatus: true, historyListenerEnabled: true,
    statisticsStatus: false, loggingStatus: false, referralMarketing: true,
    localHostsSkipping: false, types: ['main_frame'], pingRequestTypes: [],
    ...settings,
  };
  const context = vm.createContext({
    URL, URLSearchParams, TextEncoder, TextDecoder, atob, btoa,
    console: { log() {}, error(...args) { rejectReady(new Error(args.join(' '))); } },
    storage,
    fetch: async () => ({ status: 200, text: async () => 'fixture' }),
    chrome: { runtime: { getPlatformInfo(callback) { callback({ os: 'mac' }); } } },
    browser: {
      i18n: { getMessage: key => key },
      webRequest: { onBeforeRequest: { addListener(fn) { requestListener = fn; } } },
      webNavigation: { onHistoryStateUpdated: { addListener(fn) { historyListener = fn; } } },
      browserAction: { setBadgeText: async () => {} },
      runtime: { getURL: value => `moz-extension://test/${value}` },
      tabs: {
        executeScript(tabId, details) { scripts.push({ tabId, ...details }); return Promise.resolve(); },
        update: async () => {}, onUpdated: { addListener() {} },
      },
    },
    getData: key => storage[key],
    storeHashStatus(code) { if (code === 1) resolveReady(); },
    saveOnDisk() {}, deferSaveOnDisk() {},
  });
  const manifest = JSON.parse(readSource('manifest.json'));
  const modules = manifest.background.scripts.filter(file =>
    file.startsWith('core_js/utils/') || [
      'core_js/tools.js', 'core_js/badgedHandler.js', 'core_js/pureCleaning.js',
      'core_js/historyListener.js', 'clearurls.js', 'external_js/ip-range-check.js',
    ].includes(file));
  for (const file of modules) {
    vm.runInContext(readSource(file), context, { filename: file });
  }
  if (pollute) {
    vm.runInContext('Object.prototype.getOrDefault = function () {};', context);
  }
  vm.runInContext(`storage.ClearURLsData = JSON.parse(${JSON.stringify(JSON.stringify(rules))}); start(); historyListenerStart();`, context);
  await ready;
  const names = Array.from(vm.runInContext('providers.map(provider => provider.getName())', context));
  assert.deepEqual(names, expectedProviderNames, 'load all expected providers');
  return {
    context, scripts, names,
    clean: url => context.pureCleaning(url, true),
    request: (url, type = 'xmlhttprequest') =>
      JSON.parse(JSON.stringify(requestListener({ url, type, method: 'GET', tabId: 1 }))),
    history(url) {
      scripts.length = 0;
      historyListener({ url, tabId: 1, frameId: 0 });
      return scripts;
    },
  };
}

module.exports = { loadOriginal: loadAddon, catalog };
