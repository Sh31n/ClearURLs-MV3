const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const source = fs.readFileSync(path.resolve(__dirname, '../core_js/storage.js'), 'utf8');
const cachedCatalog = {
  ClearURLsData: '{"providers":{}}',
  dataHash: 'cached',
  hashStatus: 'hash_status_code_2',
};

function startWithStorage(disk, read = context => context.getData('referralMarketing')) {
  return new Promise((resolve, reject) => {
    const context = vm.createContext({
      browser: {
        storage: {
          local: {
            get: async () => ({ ...disk }),
            set: async values => Object.assign(disk, values),
          },
          onChanged: { addListener() {} },
        },
        runtime: { onInstalled: { addListener() {} }, onStartup: { addListener() {} } },
      },
      console: { log() {} },
      handleError: reject,
      isEmpty: value => Object.getOwnPropertyNames(value).length === 0,
      getBrowser: () => 'Chrome',
      translate: key => key,
      start: () => resolve(read(context)),
      isStorageAvailable: () => true,
      checkForNewRulesIfDue() {},
    });
    vm.runInContext(source, context, { filename: 'core_js/storage.js' });
  });
}

test('a fresh install enables referral marketing by default', async () => {
  assert.equal(await startWithStorage({}), true);
});

test('an upgrade without a saved preference uses the enabled default', async () => {
  assert.equal(await startWithStorage({ ...cachedCatalog }), true);
});

test('an explicit saved referral preference survives startup', async () => {
  for (const enabled of [false, true]) {
    const disk = { ...cachedCatalog, referralMarketing: enabled };
    assert.equal(await startWithStorage(disk), enabled);
  }
});

const since = context => JSON.parse(JSON.stringify(context.getData('statisticsSince')));

test('statistics: a new installation starts with its own date, which is saved', async () => {
  const disk = {};
  const before = Date.now();
  const start = await startWithStorage(disk, since);
  assert.equal(start.exact, true);
  assert.ok(start.time >= before && start.time <= Date.now());
  assert.deepEqual(JSON.parse(JSON.stringify(disk.statisticsSince)), start);
});

test('statistics: an update keeps the numbers and does not invent a date', async () => {
  const disk = { ...cachedCatalog, totalCounter: 5678, cleanedCounter: 1234 };
  const values = await startWithStorage(disk, context => [context.getData('totalCounter'), context.getData('cleanedCounter'), since(context)]);
  assert.deepEqual(values.slice(0, 2), [5678, 1234]);
  assert.equal(values[2].exact, false);
  assert.deepEqual(await startWithStorage(disk, since), values[2], 'the next start does not move it');
});

test('statistics: an update without numbers starts today', async () => {
  assert.equal((await startWithStorage({ ...cachedCatalog, totalCounter: 0, cleanedCounter: 0 }, since)).exact, true);
});

test('statistics: saved and imported dates, wrong ones, reset', async () => {
  const saved = { time: 1000, exact: true };
  const disk = { ...cachedCatalog, totalCounter: 5, cleanedCounter: 1, statisticsSince: saved };
  await startWithStorage(disk, context => {
    assert.deepEqual(since(context), saved);
    for (const wrong of [null, 7, 'x', {}, { time: 'x' }, { time: -1 }, { time: Date.now() + 1e6, exact: true }]) {
      context.setData('statisticsSince', wrong);
      assert.equal(since(context).exact, false);
      assert.ok(Math.abs(since(context).time - Date.now()) < 1000);
    }
    context.resetStatistics();
    assert.deepEqual([context.getData('totalCounter'), context.getData('cleanedCounter'), since(context).exact], [0, 0, true]);
  });
});
