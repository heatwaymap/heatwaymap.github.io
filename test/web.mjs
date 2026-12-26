// The installed app, served locally: offline use and files shared from other apps. Build first.
import { chromium } from 'playwright-core';
import { createServer } from 'node:http';
import { existsSync, readFileSync } from 'node:fs';
const types = { html: 'text/html', js: 'text/javascript', png: 'image/png', webmanifest: 'application/manifest+json' };
const server = createServer((q, r) => { const f = 'dist' + (q.url.split('?')[0] === '/' ? '/index.html' : q.url.split('?')[0]); if (q.method !== 'GET' || !existsSync(f)) { r.writeHead(404); return r.end(); } r.writeHead(200, { 'content-type': types[f.split('.').pop()] ?? '' }); r.end(readFileSync(f)); });
await new Promise(ok => server.listen(0, 'localhost', ok));
const home = `http://localhost:${server.address().port}/`;
const check = (what, ok, got = '') => { console.log(ok ? 'ok  ' : 'FAIL', what, ok ? '' : got); if (!ok) process.exitCode = 1; };
const browser = await chromium.launch({ executablePath: process.env.CHROME ?? '/usr/bin/google-chrome', args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const ctx = await browser.newContext({ viewport: { width: 1100, height: 700 } });
let mapRequests = 0;
// A tiny stand-in for the map service, which also answers the service worker
const json = v => ({ contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(v) });
await ctx.route('https://tiles.openfreemap.org/**', r => {
  mapRequests++; const u = r.request().url();
  if (u.endsWith('/styles/positron')) return r.fulfill(json({ version: 8, sources: { m: { type: 'vector', url: 'https://tiles.openfreemap.org/planet' } }, layers: [{ id: 'bg', type: 'background', paint: { 'background-color': '#ddeeff' } }, { id: 'roads', type: 'line', source: 'm', 'source-layer': 'transportation' }] }));
  if (u.endsWith('/planet')) return r.fulfill(json({ tiles: ['https://tiles.openfreemap.org/planet/1/{z}/{x}/{y}.pbf'], minzoom: 0, maxzoom: 14 }));
  return r.fulfill({ body: Buffer.alloc(0), headers: { 'access-control-allow-origin': '*' } });
});
const ready = p => p.waitForSelector('body[data-ready]', { timeout: 20000 });
const page = await ctx.newPage(); page.on('pageerror', e => { console.log('PAGE ERROR', e.message); process.exitCode = 1; });
await page.goto(home); await ready(page);
await page.evaluate(() => navigator.serviceWorker.ready); await page.waitForFunction(() => navigator.serviceWorker.controller);
const gpx = (name, lat) => `<gpx><trk><name>${name}</name><trkseg>${Array.from({ length: 50 }, (_, i) => `<trkpt lat="${lat}" lon="${1.9 + i / 200}"><time>${new Date(Date.UTC(2025, 0, 1, 10, i)).toISOString()}</time></trkpt>`).join('')}</trkseg></trk></gpx>`;
// What Android does when a file is shared to the app: a form post
const share = (name, type, text) => page.evaluate(([name, type, text]) => { const d = new DataTransfer(); d.items.add(new File([text], name, { type })); const f = Object.assign(document.createElement('form'), { method: 'post', enctype: 'multipart/form-data', action: './share' }); const i = Object.assign(document.createElement('input'), { type: 'file', name: 'files', files: d.files }); f.append(i); document.body.append(f); f.submit(); }, [name, type, text]);
const imported = () => page.waitForSelector('#summary:not([hidden])', { timeout: 20000 });
await share('ride.gpx', 'application/gpx+xml', gpx('Shared', 47.9)); await page.waitForURL(home); await imported();
check('I2: a shared GPX file adds the trip', (await page.textContent('#summary h2')) === '1 trip added' && (await page.locator('#list li').count()) === 1);
await share('document', 'application/octet-stream', gpx('No name', 47.91)); await page.waitForTimeout(500); await page.waitForURL(home); await imported();
check('I2: also when it arrives without a proper name', (await page.locator('#list li').count()) === 2, await page.textContent('#summary'));
await page.reload(); await ready(page); check('a shared file is imported once', await page.isHidden('#summary'));
await page.waitForTimeout(1500); const shot = await page.locator('#map').screenshot();
await page.close();
server.close(); server.closeAllConnections(); await ctx.unroute('https://tiles.openfreemap.org/**'); await ctx.route('https://tiles.openfreemap.org/**', r => r.abort()); await ctx.setOffline(true);
const off = await ctx.newPage(); await off.goto(home); await ready(off); await off.waitForTimeout(1500);
check('D3: the app opens offline with its trips', (await off.locator('#list li').count()) === 2);
check('D3: and shows the same map and heat', (await off.isHidden('#noBaseMap')) && shot.equals(await off.locator('#map').screenshot()));
console.log(`(${mapRequests} map requests were seen)`);
const cdp = await ctx.newCDPSession(off); const m = await cdp.send('Page.getAppManifest'); check('the manifest has no errors', m.errors.length === 0 && m.url.endsWith('manifest.webmanifest'), JSON.stringify(m.errors));
await browser.close();
