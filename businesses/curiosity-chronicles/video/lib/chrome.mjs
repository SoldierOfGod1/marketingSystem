/**
 * Renders HTML pages to PNG frames with one headless Chrome, driven over the
 * DevTools protocol. One browser for every frame: starting Chrome per frame
 * takes a minute or more on this laptop.
 */
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const CHROME = [
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome',
].find((p) => existsSync(p));

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

/** `scale` multiplies the pixels, not the layout: 1080×1920 at 2 gives 2160×3840. */
export async function openRenderer(width, height, scale = 1) {
  if (!CHROME) throw new Error('Chrome or Edge is needed to render frames.');
  const profile = mkdtempSync(join(tmpdir(), 'cc-video-'));
  const proc = spawn(CHROME, [
    '--headless=new', '--disable-gpu', '--hide-scrollbars', '--no-first-run', '--no-default-browser-check',
    '--remote-debugging-port=0', `--user-data-dir=${profile}`, 'about:blank',
  ], { stdio: 'ignore' });

  // Chrome writes the port it chose into the profile once it is listening.
  const portFile = join(profile, 'DevToolsActivePort');
  // On Windows the file can be locked while Chrome is still writing it.
  const ready = () => { try { return readFileSync(portFile, 'utf8').includes('\n'); } catch { return false; } };
  for (let i = 0; !existsSync(portFile) || !ready(); i++) {
    if (i > 600) throw new Error('Chrome did not start within 60 seconds');
    await wait(100);
  }
  const port = readFileSync(portFile, 'utf8').split('\n')[0].trim();
  const target = await (await fetch(`http://127.0.0.1:${port}/json/new?about:blank`, { method: 'PUT' })).json();

  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((ok, fail) => { ws.onopen = ok; ws.onerror = fail; });
  let nextId = 0;
  const pending = new Map(), listeners = new Map();
  ws.onmessage = ({ data }) => {
    const msg = JSON.parse(data);
    if (msg.id && pending.has(msg.id)) {
      const { ok, fail } = pending.get(msg.id);
      pending.delete(msg.id);
      msg.error ? fail(new Error(msg.error.message)) : ok(msg.result);
    } else if (msg.method && listeners.has(msg.method)) {
      listeners.get(msg.method)();
      listeners.delete(msg.method);
    }
  };
  const send = (method, params = {}) => new Promise((ok, fail) => {
    const id = ++nextId;
    pending.set(id, { ok, fail });
    ws.send(JSON.stringify({ id, method, params }));
  });
  const once = (method) => new Promise((ok) => listeners.set(method, ok));

  await send('Page.enable');
  await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: scale, mobile: false });
  await send('Emulation.setDefaultBackgroundColorOverride', { color: { r: 0, g: 0, b: 0, a: 0 } });

  return {
    /** Load an HTML file and return its PNG bytes once fonts and images are in; `clip` crops, in CSS px. */
    async shoot(htmlFile, clip) {
      const loaded = once('Page.loadEventFired');
      await send('Page.navigate', { url: pathToFileURL(htmlFile).href });
      await loaded;
      await send('Runtime.evaluate', {
        expression: 'Promise.all([document.fonts.ready, ...[...document.images].map(i => i.decode().catch(() => 0))])',
        awaitPromise: true,
      });
      const { data } = await send('Page.captureScreenshot', { format: 'png', ...(clip ? { clip: { ...clip, scale: 1 } } : {}) });
      return Buffer.from(data, 'base64');
    },
    async close() {
      try { await send('Browser.close'); } catch { /* already gone */ }
      ws.close();
      proc.kill();
      await wait(300);
      // Chrome's crash reporter can hold a file a moment longer on Windows; a
      // leftover temp profile is harmless, a failed Short is not.
      try {
        rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
      } catch (err) {
        console.warn(`  note: could not remove temp profile ${profile} (${err.code})`);
      }
    },
  };
}
