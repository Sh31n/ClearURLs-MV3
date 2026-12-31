const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { loadOriginal } = require('./original.cjs');

const addonRoot = path.resolve(__dirname, '../..');
const catalog = JSON.parse(fs.readFileSync(path.join(__dirname, '../fixtures/rules.json'), 'utf8'));
const readAddonSource = file => fs.readFileSync(path.join(addonRoot, file), 'utf8');

const engineFiles = ['core_js/utils/Multimap.js', 'core_js/utils/URLHashParams.js',
  'core_js/utils/decodeRedirectTarget.js', 'external_js/ip-range-check.js', 'core_js/tools.js',
  'core_js/badgedHandler.js', 'clearurls.js', 'core_js/pureCleaning.js', 'core_js/extra_rules.js',
  'core_js/disabled_sites.js', 'core_js/own_rules.js', 'core_js/url_report.js', 'core_js/historyListener.js', 'core_js/bypass.js', 'core_js/rule_compiler.js'];

function createContext({ settings = {}, globals = {}, extraRules = false } = {}) {
  const event = { addListener() {} };
  const scripts = [];
  const storage = {
    dataHash: 'fixture', globalStatus: true, historyListenerEnabled: true,
    statisticsStatus: false, loggingStatus: false, referralMarketing: true, badgedStatus: false,
    localHostsSkipping: false, disabledSites: [], ownRules: [], types: ['main_frame'], pingRequestTypes: [],
    ...settings,
  };
  const context = vm.createContext({
    URL, URLSearchParams, TextEncoder, TextDecoder, atob, btoa, storage,
    console: { log() {}, warn() {}, error(...args) { throw new Error(args.join(' ')); } },
    ready: Promise.resolve(),
    browser: {
      i18n: { getMessage: key => key },
      webRequest: { onResponseStarted: event, onCompleted: event },
      action: { setBadgeText: async () => {}, getBadgeText: async () => '' },
      runtime: { getURL: value => `chrome-extension://test/${value}` },
      scripting: { executeScript(details) { scripts.push(details); return Promise.resolve(); } },
      tabs: { onRemoved: event, onUpdated: event },
    },
    saveOnDisk() {}, deferSaveOnDisk() {},
    ...globals,
  });
  for (const file of engineFiles) vm.runInContext(readAddonSource(file), context, { filename: file });
  // Most tests are about the catalog alone.
  if (!extraRules) vm.runInContext('EXTRA_RULES.providers = {};', context);
  return { context, scripts };
}

async function loadAddon({
  rules = catalog, settings = {}, pollute = false, extraRules = false,
  readSource, expectedProviderNames = Object.keys(rules.providers),
} = {}) {
  // Older versions are Manifest V2.
  if (readSource) return loadOriginal({ rules, settings, pollute, readSource, expectedProviderNames });

  const { context, scripts } = createContext({ settings, extraRules });
  if (pollute) vm.runInContext('Object.prototype.getOrDefault = function () {};', context);
  vm.runInContext(`storage.ClearURLsData = JSON.parse(${JSON.stringify(JSON.stringify(rules))}); start();`, context);

  const names = Array.from(vm.runInContext('providers.map(provider => provider.getName())', context));
  if (!extraRules) assert.deepEqual(names, expectedProviderNames, 'load all expected providers');
  return {
    context, scripts, names,
    clean: url => context.pureCleaning(url, true),
    request: (url, type = 'main_frame') =>
      JSON.parse(JSON.stringify(context.clearUrl({ url, type, method: 'GET', tabId: 1 }))),
    history(url) {
      scripts.length = 0;
      context.historyCleaner({ url, tabId: 1, frameId: 0 });
      return scripts;
    },
  };
}

module.exports = { loadAddon, createContext, catalog };
