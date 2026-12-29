#!/usr/bin/env node
/**
 * Regenerate the Open Graph share card `public/og.png` (SPEC §7.9, Q10).
 *
 * Usage (dev-time only — never run by `npm run build`):
 *   cd frontend
 *   node scripts/generate-og.mjs        # or: npm run og:generate
 *
 * Requirements:
 *   - Node >= 22 (global fetch + WebSocket; the repo pins Node 26 via .nvmrc)
 *   - Google Chrome or Chromium installed locally (override with CHROME_PATH)
 *
 * What it does:
 *   1. starts a private Vite dev server (ephemeral port) serving og.html, which
 *      mounts the REAL ChartWheel component (src/og.tsx) with the deterministic
 *      demo chart fixture from src/api/mocks.ts — no backend needed;
 *   2. launches headless Chrome with a throwaway profile and connects over CDP;
 *   3. waits for window.__OG_READY__ + document.fonts.ready, captures the page
 *      at exactly 1200x630 (deviceScaleFactor 1) and writes public/og.png;
 *   4. verifies the PNG header is 1200x630 and the file is under 500 KB.
 *
 * The script never draws or edits wheel geometry — it only screenshots the
 * real component. Re-run it after intentional UI/palette changes.
 */
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer as createNetServer } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const OUT_FILE = join(ROOT, 'public', 'og.png');
const WIDTH = 1200;
const HEIGHT = 630;
const MAX_BYTES = 500 * 1024;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function findChrome() {
  const candidates = [
    process.env.CHROME_PATH,
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
    '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser',
    '/usr/bin/google-chrome',
    '/usr/bin/google-chrome-stable',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    '/snap/bin/chromium',
  ].filter(Boolean);
  for (const candidate of candidates) {
    if (existsSync(candidate)) return candidate;
  }
  throw new Error(
    'No Chrome/Chromium binary found. Install Google Chrome or set CHROME_PATH=/path/to/chrome.',
  );
}

function freePort() {
  return new Promise((resolvePort, reject) => {
    const srv = createNetServer();
    srv.once('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const address = srv.address();
      const port = typeof address === 'object' && address ? address.port : 0;
      srv.close(() => resolvePort(port));
    });
  });
}

async function waitForHttp(url, timeoutMs, label) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(url);
      if (res.ok || res.status === 404) return;
    } catch {
      // not up yet
    }
    await sleep(150);
  }
  throw new Error(`Timed out waiting for ${label} at ${url}`);
}

function connectCdp(wsUrl) {
  return new Promise((resolveConn, rejectConn) => {
    const ws = new WebSocket(wsUrl);
    let nextId = 0;
    const pending = new Map();
    ws.addEventListener('open', () => {
      resolveConn({
        send(method, params = {}) {
          nextId += 1;
          const id = nextId;
          return new Promise((res, rej) => {
            pending.set(id, { res, rej });
            ws.send(JSON.stringify({ id, method, params }));
          });
        },
        close() {
          try {
            ws.close();
          } catch {
            // ignore
          }
        },
      });
    });
    ws.addEventListener('error', (err) =>
      rejectConn(new Error(`CDP socket error: ${err?.message ?? err}`)),
    );
    ws.addEventListener('message', (event) => {
      const msg = JSON.parse(String(event.data));
      if (msg.id && pending.has(msg.id)) {
        const { res, rej } = pending.get(msg.id);
        pending.delete(msg.id);
        if (msg.error) rej(new Error(String(msg.error.message ?? 'CDP error')));
        else res(msg.result);
      }
    });
  });
}

function pngSize(buffer) {
  const signature = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  for (let i = 0; i < signature.length; i += 1) {
    if (buffer[i] !== signature[i]) throw new Error('Output is not a PNG file');
  }
  return { width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20) };
}

let viteServer = null;
let chrome = null;
let chromeProfile = null;
let cdp = null;

try {
  const chromePath = findChrome();
  const vitePort = await freePort();
  viteServer = await createServer({
    root: ROOT,
    logLevel: 'error',
    server: { host: '127.0.0.1', port: vitePort, strictPort: true },
  });
  await viteServer.listen();
  const pageUrl = `http://127.0.0.1:${vitePort}/og.html`;

  const debugPort = await freePort();
  chromeProfile = mkdtempSync(join(tmpdir(), 'astrolabio-og-'));
  chrome = spawn(
    chromePath,
    [
      '--headless=new',
      '--disable-gpu',
      '--hide-scrollbars',
      '--no-first-run',
      '--no-default-browser-check',
      '--mute-audio',
      `--remote-debugging-port=${debugPort}`,
      `--user-data-dir=${chromeProfile}`,
      `--window-size=${WIDTH},${HEIGHT}`,
      'about:blank',
    ],
    { stdio: 'ignore' },
  );

  await waitForHttp(`http://127.0.0.1:${debugPort}/json/version`, 15000, 'headless Chrome');
  const targets = await (await fetch(`http://127.0.0.1:${debugPort}/json/list`)).json();
  const target = targets.find((t) => t.type === 'page');
  if (!target?.webSocketDebuggerUrl) throw new Error('No headless Chrome page target found');
  cdp = await connectCdp(target.webSocketDebuggerUrl);

  await cdp.send('Page.enable');
  await cdp.send('Runtime.enable');
  await cdp.send('Emulation.setDeviceMetricsOverride', {
    width: WIDTH,
    height: HEIGHT,
    deviceScaleFactor: 1,
    mobile: false,
  });
  await cdp.send('Page.navigate', { url: pageUrl });

  // Wait for the real ChartWheel to mount + two animation frames (window.__OG_READY__).
  const deadline = Date.now() + 30000;
  let ready = false;
  while (Date.now() < deadline) {
    const probe = await cdp.send('Runtime.evaluate', {
      expression: "Boolean(window.__OG_READY__) && document.fonts.status === 'loaded'",
      returnByValue: true,
    });
    if (probe?.result?.value === true) {
      ready = true;
      break;
    }
    await sleep(150);
  }
  if (!ready) throw new Error('Timed out waiting for og.html to finish rendering ChartWheel');
  await cdp.send('Runtime.evaluate', {
    expression:
      'document.fonts.ready.then(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(true)))))',
    awaitPromise: true,
    returnByValue: true,
  });

  const shot = await cdp.send('Page.captureScreenshot', { format: 'png' });
  const png = Buffer.from(shot.data, 'base64');
  const size = pngSize(png);
  if (size.width !== WIDTH || size.height !== HEIGHT) {
    throw new Error(
      `Unexpected capture size ${size.width}x${size.height} (expected ${WIDTH}x${HEIGHT})`,
    );
  }
  if (png.length >= MAX_BYTES) {
    throw new Error(`PNG is ${png.length} bytes — over the 500 KB budget`);
  }
  mkdirSync(dirname(OUT_FILE), { recursive: true });
  writeFileSync(OUT_FILE, png);
  // Sanity check the written file (also re-reads the PNG header).
  const written = readFileSync(OUT_FILE);
  const writtenSize = pngSize(written);
  console.log(
    `Wrote ${OUT_FILE} — ${writtenSize.width}x${writtenSize.height}, ${(written.length / 1024).toFixed(1)} KB`,
  );
} finally {
  try {
    cdp?.close();
  } catch {
    // ignore
  }
  if (chrome && chrome.exitCode === null) {
    chrome.kill('SIGTERM');
    await Promise.race([new Promise((r) => chrome.once('exit', r)), sleep(3000)]);
    if (chrome.exitCode === null) chrome.kill('SIGKILL');
  }
  if (viteServer) {
    try {
      await viteServer.close();
    } catch {
      // ignore
    }
  }
  if (chromeProfile) {
    try {
      rmSync(chromeProfile, { recursive: true, force: true });
    } catch {
      // ignore
    }
  }
}
