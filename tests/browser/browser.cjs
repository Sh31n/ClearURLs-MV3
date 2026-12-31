// Starts Chromium with the add-on. All host names lead to a server on this computer.
// CHROME=path uses another browser, NODE_PATH must contain playwright, openssl must be in PATH.
const { chromium } = require('playwright');
const { execFileSync } = require('node:child_process');
const http = require('node:http');
const https = require('node:https');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const extension = path.resolve(process.env.EXTENSION || path.join(__dirname, '../..'));
const listen = server => new Promise(resolve => server.listen(0, '127.0.0.1', () => resolve(server.address().port)));

async function startBrowser({ page = () => '<!doctype html><title>test</title><body>ok' } = {}) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'clearurls-mv3-'));
  const key = path.join(directory, 'key.pem');
  const cert = path.join(directory, 'cert.pem');
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', key, '-out', cert,
    '-days', '2', '-subj', '/CN=test'], { stdio: 'ignore', env: { ...process.env, MSYS_NO_PATHCONV: '1' } });

  const requests = [];
  const handler = secure => (request, response) => {
    const url = `http${secure ? 's' : ''}://${request.headers.host}${request.url}`;
    if (!/favicon|\/dns-query|wpad/.test(request.url)) requests.push({ url, method: request.method, headers: request.headers });
    // The rule server is not available, so that the rules of the repository are used.
    if (request.headers.host === 'rules2.clearurls.xyz') { response.statusCode = 404; response.end(); return; }
    response.setHeader('access-control-allow-origin', '*');
    response.setHeader('content-type', 'text/html; charset=utf-8');
    response.setHeader('etag', '"abc"');
    const answer = page(url, response);
    if (answer !== null) response.end(answer);
  };
  const plain = http.createServer(handler(false));
  const secure = https.createServer({ key: fs.readFileSync(key), cert: fs.readFileSync(cert) }, handler(true));
  const [plainPort, securePort] = await Promise.all([listen(plain), listen(secure)]);

  const context = await chromium.launchPersistentContext(path.join(directory, 'profile'), {
    headless: false,
    executablePath: process.env.CHROME || undefined,
    channel: process.env.CHROME ? undefined : 'chromium',
    ignoreHTTPSErrors: true,
    args: ['--headless=new', '--no-first-run', `--disable-extensions-except=${extension}`, `--load-extension=${extension}`,
      `--host-resolver-rules=MAP *:443 127.0.0.1:${securePort}, MAP *:80 127.0.0.1:${plainPort}`,
      '--ignore-certificate-errors', '--disable-features=HttpsUpgrades,HttpsFirstBalancedModeAutoEnable'],
  });
  const worker = context.serviceWorkers()[0] || await context.waitForEvent('serviceworker', { timeout: 20000 });
  const run = (fn, ...args) => worker.evaluate(fn, ...args);

  // The installation is finished when the network rules are saved.
  for (let i = 0; i < 200; i++) {
    if (await run(async () => typeof ready !== 'undefined' && Boolean((await chrome.storage.local.get('networkRules')).networkRules))) break;
    await new Promise(resolve => setTimeout(resolve, 100));
  }

  // A content blocker of the browser can hold back the first page.
  const first = await context.newPage();
  for (let i = 0; i < 20 && first.url() === 'about:blank'; i++) await first.goto('https://first.example/').catch(() => {});
  await first.close();
  requests.length = 0;
  await run(() => { storage.totalCounter = 0; storage.cleanedCounter = 0; });

  return {
    context, worker, run, requests,
    async send(name, ...params) { // like a page of the add-on
      const id = await run(() => chrome.runtime.id);
      if (!this.ui) { this.ui = await context.newPage(); await this.ui.goto(`chrome-extension://${id}/html/cleaningTool.html`); }
      return this.ui.evaluate(([fn, params]) => chrome.runtime.sendMessage({ function: fn, params }), [name, params]);
    },
    async stop() {
      await context.close();
      plain.close(); secure.close();
      fs.rmSync(directory, { recursive: true, force: true, maxRetries: 5 });
    },
  };
}

module.exports = { startBrowser, extension };
