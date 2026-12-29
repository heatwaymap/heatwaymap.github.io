// Drives the built page in Chromium: node test/browser.mjs [library.zip] [output folder]
import { chromium } from 'playwright-core';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdirSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { inflateSync } from 'node:zlib';
import { strToU8, unzipSync, zipSync } from 'fflate';
const [zip, out = '/tmp/shots'] = process.argv.slice(2);
mkdirSync(out, { recursive: true }); mkdirSync('/tmp/tilecache', { recursive: true });
const curl = promisify(execFile);
const page0 = pathToFileURL('dist/index.html').href;
const browser = await chromium.launch({ executablePath: process.env.CHROME ?? '/usr/bin/google-chrome', args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });

const check = (what, ok, got = '') => { console.log(ok ? 'ok  ' : 'FAIL', what, ok ? '' : got); if (!ok) process.exitCode = 1; };
const ready = page => page.waitForSelector('body[data-ready]', { timeout: 120000 });
const imported = async page => { await page.waitForSelector('#summary:not([hidden])', { timeout: 180000 }); await page.waitForFunction(() => !document.getElementById('import').disabled); };
const add = async (page, files) => { await page.evaluate(() => { document.getElementById('summary').hidden = true; }); await page.setInputFiles('#file', files); await imported(page); };
const summary = page => page.evaluate(() => [...document.querySelectorAll('#summary h2, #summary summary, #summary li')].map(e => e.textContent));

async function open(size, base, dpr = 1, ctx = null, url = page0) {
  ctx ??= await browser.newContext({ locale: 'en-IE', timezoneId: 'Europe/Dublin', viewport: size, deviceScaleFactor: dpr });
  const page = await ctx.newPage();
  page.on('pageerror', e => { console.log('PAGE ERROR', e.message); process.exitCode = 1; });
  page.on('console', m => m.type() === 'error' && console.log('console:', m.text().slice(0, 200)));
  // Map data goes through curl and a cache, so Chrome needs no proxy settings and reruns are quick
  await page.route('https://tiles.openfreemap.org/**', async r => {
    if (!base) return r.abort();
    const f = '/tmp/tilecache/' + r.request().url().replace(/\W+/g, '_');
    try {
      if (!existsSync(f)) await curl('curl', ['-sf', '--compressed', '-m', '20', '-o', f, r.request().url()]);
      await r.fulfill({ body: existsSync(f) ? readFileSync(f) : '', headers: { 'access-control-allow-origin': '*' } });
    } catch { await r.abort().catch(() => {}); }
  });
  await page.goto(url);
  await ready(page);
  await page.waitForFunction(() => window.heatwayMap?.loaded(), null, { timeout: 15000 });
  // The trip list starts folded. Most checks look inside it, so open it here
  page.startedFolded = await page.evaluate(() => { const box = document.getElementById('tripBox'), folded = !box.open; box.open = true; return folded; });
  return page;
}
const settle = page => page.evaluate(() => new Promise(r => { const m = window.heatwayMap; m.once('idle', r); m.triggerRepaint(); }));
const go = async (page, center, zoom) => { const t = Date.now(); await page.evaluate(([c, z]) => window.heatwayMap.jumpTo({ center: c, zoom: z }), [center, zoom]); await settle(page); return Date.now() - t; };
function pixel(png, x, y) { // minimal PNG reader for screenshots
  let p = 8, w = 0, type = 0; const idat = [];
  while (p < png.length) { const n = png.readUInt32BE(p), k = png.toString('latin1', p + 4, p + 8); if (k === 'IHDR') { w = png.readUInt32BE(p + 8); type = png[p + 17]; } if (k === 'IDAT') idat.push(png.subarray(p + 8, p + 8 + n)); p += 12 + n; }
  const bpp = type === 6 ? 4 : 3, raw = inflateSync(Buffer.concat(idat)), stride = w * bpp; let prev = Buffer.alloc(stride);
  for (let r = 0; ; r++) {
    const f = raw[r * (stride + 1)], row = Buffer.from(raw.subarray(r * (stride + 1) + 1, (r + 1) * (stride + 1)));
    for (let i = 0; i < stride; i++) { const a = i >= bpp ? row[i - bpp] : 0, b = prev[i], c = i >= bpp ? prev[i - bpp] : 0, q = a + b - c; const pa = Math.abs(q - a), pb = Math.abs(q - b), pc = Math.abs(q - c); row[i] += [0, a, b, (a + b) >> 1, pa <= pb && pa <= pc ? a : pb <= pc ? b : c][f]; }
    if (r === y) return [...row.subarray(x * bpp, x * bpp + 3)]; prev = row;
  }
}

if (!process.env.ONLY_LIBRARY)
// ---- Heat counting on made-up trips (M1), over a plain background
{
  const page = await open({ width: 900, height: 700 }, false);
  await page.evaluate(() => window.heatwayMap.setPaintProperty('heat', 'raster-opacity', 1));
  const line = (lat, day, laps = 1) => { const pts = []; let s = 0; for (let l = 0; l < laps; l++) for (let i = 0; i <= 20; i++) { const k = l % 2 ? 20 - i : i; pts.push(`<trkpt lat="${lat}" lon="${0.1 + k * 0.001}"><time>${new Date(Date.UTC(2025, 0, day) + s++ * 10000).toISOString()}</time></trkpt>`); } return `<gpx><trk><name>${lat}-${day}</name><trkseg>${pts.join('')}</trkseg></trk></gpx>`; };
  const cases = [[48.0, 1, 0], [48.002, 2, 1], [48.004, 3, 2], [48.006, 6, 3], [48.008, 11, 4], [48.01, 21, 5], [48.012, 40, 5]]; // lat, trips, expected colour
  const files = cases.flatMap(([lat, n]) => Array.from({ length: n }, (_, d) => ({ name: `${lat}-${d}.gpx`, mimeType: 'application/gpx+xml', buffer: Buffer.from(line(lat, d + 1)) })));
  files.push({ name: 'laps.gpx', mimeType: '', buffer: Buffer.from(line(48.014, 1, 10)) }, { name: 'copy.gpx', mimeType: '', buffer: Buffer.from(line(48.0, 1)) }, { name: 'broken.gpx', mimeType: '', buffer: Buffer.from('<gpx><trk>') }, { name: 'plan.gpx', mimeType: '', buffer: Buffer.from('<gpx><rte><rtept lat="1" lon="1"/></rte></gpx>') });
  await add(page, files);
  const ramp = ['ffab66', 'fb8440', 'ec5a2f', 'cb3434', '96204a', '570f45'];
  for (const zoom of [11, 13, 14, 15, 16.4, 18]) for (const [lat, n, step] of [...cases, [48.014, '1 trip, 10 laps', 0]]) {
    if (zoom === 11 && lat !== 48.0) continue; // the lines merge there, as rule 5 says
    await go(page, [0.1105, lat], zoom);
    if (zoom === 11) continue;
    const got = pixel(await page.locator('#map').screenshot(), 280, 350).map(v => v.toString(16).padStart(2, '0')).join('');
    if (got !== ramp[step]) { console.log(`FAIL zoom ${zoom}, ${n} trips: ${got}, expected ${ramp[step]}`); process.exitCode = 1; }
  }
  console.log('counting checked;', await page.textContent('#status'), '|', await summary(page));
  await page.context().close();
}

// ---- The saved library
if (!process.env.ONLY_LIBRARY)
{
  const file = (name, body) => ({ name, mimeType: 'application/gpx+xml', buffer: Buffer.from(`<gpx>${body}</gpx>`) });
  const track = (name, lat, date) => `<trk><name>${name}</name><trkseg>${[0, 1, 2].map(i => `<trkpt lat="${lat + i / 1000}" lon="0">${date ? `<time>${new Date(Date.parse(date) + i * 60000).toISOString()}</time>` : ''}</trkpt>`).join('')}</trkseg></trk>`;
  const good = Array.from({ length: 8 }, (_, i) => file(`good${i}.gpx`, track(`Trip ${i}`, 50 + i / 10, `202${i % 3 + 3}-0${i + 1}-05T10:00:00Z`)));
  const page = await open({ width: 1100, height: 700 }, false);
  await page.evaluate(() => document.getElementById('placeNames').click()); // these checks go by the names in the files
  check('empty map offers one import button', await page.isVisible('#importEmpty'));
  await page.click('[data-go=settings]'); await page.selectOption('#activity', 'cycling'); await page.click('[data-go=trips]');
  await add(page, [...good, file('undated.gpx', track('No times', 51.5)), file('broken.gpx', '<trk>'), file('plan.gpx', '<rte><name>My plan</name><rtept lat="50" lon="1"/><rtept lat="50.5" lon="1"/></rte>'), { ...good[0], name: 'again.gpx' }]);
  let s = await summary(page);
  check('I7: 9 good and 1 broken adds 9 and names the broken file', s[0] === '9 trips added' && s.some(x => x.startsWith('broken.gpx: ')), s);
  check('I6: exact copy listed', s.includes('1 exact copy skipped') && s.includes('again.gpx'), s);
  check('I4: planned route listed', s.includes('1 planned route skipped') && s.includes('My plan (plan.gpx)'), s);
  const list = () => page.evaluate(() => [...document.querySelectorAll('#list h2, #list b')].map(e => e.firstChild.textContent));
  let l = await list();
  check('T1: newest first, undated last', l.join() === '2025,Trip 5,Trip 2,2024,Trip 7,Trip 4,Trip 1,2023,Trip 6,Trip 3,Trip 0,Undated,No times', l.join());
  const row = await page.locator('#list li').first().innerText();
  check('T1: name, date, distance', /^Trip 5\s+5 Jun\s+0\.2 km$/.test(row), row);
  await page.click('text=Import anyway'); await page.waitForFunction(() => document.querySelector('#summary h2')?.textContent === '1 trip added');
  await page.waitForFunction(() => !document.getElementById('import').disabled);
  l = await list(); check('I4: planned route imported anyway', l.includes('My plan') && (await page.textContent('#list')).includes('Planned'), l);
  await go(page, [0.5, 50.35], 9.5); await page.waitForTimeout(300);
  await page.click('[data-go=settings]'); await page.check('input[value=Green]'); await page.selectOption('#activity', 'hiking'); await page.waitForTimeout(300);
  await page.close();
  const again = await open(null, false, 1, page.context());
  l = await again.evaluate(() => [...document.querySelectorAll('#list b')].map(e => e.textContent));
  check('trips kept after closing the page', l.length === 10, l);
  const v = await again.evaluate(() => { const m = window.heatwayMap, c = m.getCenter(); return [c.lng, c.lat, m.getZoom()]; });
  check('M4: opens on the last view', Math.abs(v[0] - 0.5) < 1e-4 && Math.abs(v[1] - 50.35) < 1e-4 && v[2] === 9.5, v);
  check('T1: the trip list starts folded, with its count in view', again.startedFolded && (await again.textContent('#tripCount')).startsWith('10 trips'), await again.textContent('#tripCount'));
  check('look settings kept', await again.isChecked('input[value=Green]'));
  await go(again, [0, 50.001], 15);
  const c = pixel(await again.locator('#map').screenshot(), 380, 350);
  check('saved trips are drawn', c[1] - c[0] > 20, c); // green over a plain background
  await add(again, good); s = await summary(again);
  check('I6: copies found after a reload', s[0] === '0 trips added' && s[1] === '8 exact copies skipped', s);
  const db = await again.evaluate(() => new Promise(r => { indexedDB.open('heatway').onsuccess = e => { const t = e.target.result.transaction(['trips', 'points']); const a = t.objectStore('trips').getAll(), b = t.objectStore('points').getAll(); t.oncomplete = () => r({ trip: a.result.find(x => x.name === 'Trip 0'), ids: new Set(a.result.map(x => x.id)).size, points: b.result.length, n: b.result[0].lon.length }); }; }));
  check('each trip has an ID, end time and full points', db.ids === 10 && db.points === 10 && db.trip.end - db.trip.start === 120000 && db.trip.sourceFile === 'good0.gpx' && db.trip.updatedAt > 0, JSON.stringify(db));
  await add(again, [{ name: 'typed.gpx', mimeType: '', buffer: Buffer.from('<gpx><trk><name>Typed</name><trkseg>' + Array.from({ length: 30 }, (_, i) => `<trkpt lat="51" lon="${3 + i / 500}"><time>${new Date(Date.UTC(2024, 0, 1, 10, i)).toISOString()}</time></trkpt>`).join('') + '</trkseg></trk></gpx>') }]);
  const types = await again.evaluate(() => new Promise(r => { indexedDB.open('heatway').onsuccess = e => { e.target.result.transaction('trips').objectStore('trips').getAll().onsuccess = q => r(q.target.result.map(t => t.activity)); }; }));
  check('the trip type in Settings is kept and used for new trips only', types.length === 11 && types.filter(t => t === 'hiking').length === 1, types);
  await page.context().close();
}

// ---- Tapping, editing and deleting
if (!process.env.ONLY_LIBRARY)
{
  const ride = (name, lat, day) => ({ name: `${name}.gpx`, mimeType: '', buffer: Buffer.from(`<gpx><trk><name>${name}</name><trkseg>${Array.from({ length: 21 }, (_, i) => `<trkpt lat="${lat}" lon="${0.1 + i / 1000}"><time>${new Date(Date.UTC(2025, 0, day, 10, i * 4)).toISOString()}</time></trkpt>`).join('')}</trkseg></trk></gpx>`) });
  const page = await open({ width: 1100, height: 700 }, false);
  await page.evaluate(() => document.getElementById('placeNames').click()); // these checks go by the names in the files
  await add(page, [ride('One', 48, 1), ride('Two', 48, 2), ride('Three', 48.00002, 3), ride('Other', 48.004, 4)]);
  const tap = async (dy = 0) => { await page.mouse.click(340 + 380 + 180, 350 + dy); await page.waitForTimeout(300); };
  const rows = () => page.locator('#panel .rows b').allTextContents();
  const colour = async () => pixel(await page.locator('#map').screenshot(), 500, 350);
  await go(page, [0.11, 48], 14);
  await tap(4);
  check('M3: tapping a road used by 3 trips lists those 3', (await rows()).join() === 'Three,Two,One', await rows());
  await tap(-120); check('tapping an empty place closes the panel', await page.isHidden('#panel'));
  await tap(); await page.click('#panel >> text=Two'); await settle(page); await page.waitForTimeout(500);
  const facts = await page.locator('#panel dd').allTextContents();
  check('T2: distance, duration and source file', facts[1] === '1.5 km' && facts[2] === '1 h 20 min' && facts[3] === 'Two.gpx', facts);
  await page.click('[data-go=settings]'); const km = await page.isChecked('input[value=km]'); await page.check('input[value=mi]');
  const miles = await page.locator('#panel dd').nth(1).textContent(), total = await page.textContent('#tripCount');
  check('distances switch to miles everywhere at once', km && miles === '0.9 mi' && total.endsWith(' mi'), [km, miles, total]); await page.click('[data-go=trips]');
  await go(page, [0.11, 48], 14); await page.waitForTimeout(400);
  let c = await colour(); check('T2: the trip is highlighted', c.join() === '21,88,214', c);
  await page.fill('#panel input[type=text]', 'Second'); await page.selectOption('#panel select', 'hiking');
  await page.click('#panel .tick'); await page.waitForTimeout(400);
  c = await colour(); check('a hidden trip can still be looked at', c.join() === '21,88,214', c);
  await page.click('#panel >> text=Back');
  check('T3: a hidden trip leaves the road', (await rows()).join() === 'Three,One', await rows());
  const text = await page.locator('#list li', { hasText: 'Second' }).innerText();
  check('T3: and stays in the list with its edits', text.includes('Hidden') && !text.includes('Hiking'), text);
  await page.close();
  const again = await open(null, false, 1, page.context());
  const kept = await again.locator('#list li', { hasText: 'Second' }).textContent(); // innerText is empty until the unfolded list is painted
  await again.locator('#list button', { hasText: 'Second' }).click(); const type = await again.inputValue('#panel select'); await again.click('#panel >> text=Close');
  check('T3: edits are kept after closing', type === 'hiking' && kept.includes('Hidden'), [type, kept]);
  check('and so is the choice of miles', (await again.textContent('#tripCount')).endsWith(' mi'));
  const uk = await browser.newContext({ locale: 'en-GB', timezoneId: 'Europe/London', viewport: { width: 900, height: 600 } }), fresh = await open(null, false, 1, uk);
  check('a browser in the UK starts with miles', await fresh.isChecked('input[value=mi]')); await uk.close();
  await go(again, [0.11, 48], 14); await again.evaluate(() => window.heatwayMap.setPaintProperty('heat', 'raster-opacity', 1)); await settle(again);
  c = pixel(await again.locator('#map').screenshot(), 500, 350); check('T3: heat counts 2 of the 3', c.join() === '251,132,64', c);
  await again.click('text=Select trips'); await again.locator('.pick', { hasText: 'One' }).click(); await again.locator('.pick', { hasText: 'Three' }).click();
  await again.click('text=Delete 2'); check('T4: asks first', (await again.locator('#list li').count()) === 4 && await again.isVisible('text=Delete these 2 trips for good?'));
  await again.click('#tools .danger'); await again.waitForFunction(() => document.querySelectorAll('#list li').length === 2); await settle(again); await again.waitForTimeout(500);
  c = pixel(await again.locator('#map').screenshot(), 500, 350); check('T4: deleted trips leave the heat', Math.min(...c) > 230, c);
  const db = await again.evaluate(() => new Promise(r => { indexedDB.open('heatway').onsuccess = e => { const t = e.target.result.transaction(['trips', 'lines', 'points', 'deleted']); const n = ['trips', 'lines', 'points', 'deleted'].map(s => t.objectStore(s).count()); t.oncomplete = () => r(n.map(x => x.result).join()); }; }));
  check('T4: all their data is gone, with a record of the IDs', db === '2,2,2,2', db);
  await add(again, [ride('One', 48, 1)]); check('a deleted trip can be imported again', (await summary(again))[0] === '1 trip added');
  await again.locator('#list button', { hasText: 'Other' }).click(); await again.click('#panel >> text=Delete trip'); await again.click('#panel >> text=Cancel');
  await again.click('#panel >> text=Delete trip'); await again.click('#panel .danger'); await again.waitForFunction(() => document.querySelectorAll('#list li').length === 2);
  check('T4: one trip deleted from its panel', await again.isHidden('#panel') && !(await again.textContent('#list')).includes('Other'));
  await page.context().close();
}

// ---- Names by place, backup, delete everything
if (!process.env.ONLY_LIBRARY)
{
  const ride = (name, from, to, day) => ({ name: `${name}.gpx`, mimeType: '', buffer: Buffer.from(`<gpx><trk><name>${name}</name><trkseg>${Array.from({ length: 201 }, (_, i) => `<trkpt lat="${from[1] + (to[1] - from[1]) * i / 200}" lon="${from[0] + (to[0] - from[0]) * i / 200}"><time>${new Date(Date.UTC(2025, 0, day, 10, i)).toISOString()}</time></trkpt>`).join('')}</trkseg></trk></gpx>`) });
  const york = [-1.082, 53.958], leeds = [-1.549, 53.797], page = await open({ width: 1100, height: 700 }, false);
  const sent = []; page.context().on('request', r => { if (!/^(file|blob|data):/.test(r.url())) sent.push(`${r.method()} ${r.url()} ${r.postData() ?? ''}`); });
  await add(page, [ride('a', york, leeds, 1), ride('b', york, leeds, 2), ride('c', leeds, york, 3)]);
  check('D1: importing sends only map requests', sent.every(s => /^GET https:\/\/tiles\.openfreemap\.org\/\S+ $/.test(s)), sent);
  const names = p => p.evaluate(() => [...document.querySelectorAll('#list b')].map(e => e.textContent).join());
  check('trips are named after towns', (await names(page)) === 'Leeds to York,York to Leeds,York to Leeds', await names(page));
  await page.locator('#list button', { hasText: '2 Jan' }).click(); await page.fill('#panel input[type=text]', 'My ride <&>'); await page.selectOption('#panel select', 'cycling'); await page.click('#panel .tick'); await page.waitForTimeout(200);
  await page.click('#panel >> text=Close'); await page.click('[data-go=settings]');
  await page.click('#placeNames'); await page.waitForTimeout(300); check('switched off, file names return and typed names stay', (await names(page)) === 'c,My ride <&>,a', await names(page));
  await page.click('#placeNames'); await page.waitForTimeout(200);
  await page.click('[data-go=trips]');
  const exported = async p => { // the files in the zip, and what the page says about it
    const [d] = await Promise.all([p.waitForEvent('download'), p.click('#export')]); await d.saveAs('/tmp/export-test.zip');
    await p.waitForFunction(() => !document.getElementById('export').disabled);
    return [unzipSync(readFileSync('/tmp/export-test.zip')), await p.textContent('#status')];
  };
  const same = (zip, files) => Object.keys(zip).sort().join() === files.map(f => f.name).sort().join() && files.every(f => f.buffer.equals(Buffer.from(zip[f.name])));
  const rides = [ride('a', york, leeds, 1), ride('b', york, leeds, 2), ride('c', leeds, york, 3)];
  let [zipped, says] = await exported(page);
  check('D2: the export holds the imported files, byte for byte, and nothing else', same(zipped, rides), Object.keys(zipped));
  check('D2: and says so', says.startsWith('Exported 3 GPX files in one zip, exactly as you imported them.'), says);
  await page.click('[data-go=settings]'); await page.waitForTimeout(300);
  check('D2: Settings tell when it was', (await page.textContent('#storage')).includes('No trips added since'), await page.textContent('#storage'));
  const other = await open({ width: 1100, height: 700 }, false);
  await add(other, '/tmp/export-test.zip');
  check('D2: another device gets the trips without the edits', (await names(other)) === 'Leeds to York,York to Leeds,York to Leeds' && !(await other.textContent('#list')).includes('Hidden'), await names(other));
  // An export from before, with its list of names and edits
  const all = p => p.evaluate(() => new Promise(r => { indexedDB.open('heatway').onsuccess = e => { const t = e.target.result.transaction(['trips', 'points', 'lines', 'files']); const [a, b, c, d] = ['trips', 'points', 'lines', 'files'].map(s => t.objectStore(s).getAll()); t.oncomplete = () => r(JSON.stringify([a.result.map(({ original, updatedAt, ...x }) => x), b.result.map(x => [...x.lon, ...x.lat, ...x.time, ...x.segments]), c.result.map(l => l.map(x => x.length)), d.result.length])); }; }));
  const list = JSON.parse(await all(page))[0].map(({ places, ...t }) => ({ ...t, updatedAt: t.name.startsWith('My ride') ? Date.now() : t.addedAt, file: `trips/${t.id}.gpx` })); // edited after the other device got the trips
  writeFileSync('/tmp/old-export.zip', zipSync({ 'heatway.json': strToU8(JSON.stringify({ app: 'Heatway', version: 1, scrambled: [], trips: list })), ...Object.fromEntries(list.map(t => [t.file, new Uint8Array(rides.find(r => r.name === t.sourceFile).buffer)])) }));
  await add(other, '/tmp/old-export.zip');
  check('an older export still brings its edits', (await summary(other))[1] === '1 trip updated from an export' && (await names(other)).includes('My ride'), await summary(other));
  await page.click('[data-go=trips]');
  const third = await open({ width: 1100, height: 700 }, false); await add(third, '/tmp/old-export.zip');
  check('and restores the same trips on an empty device', JSON.stringify(JSON.parse(await all(third)).slice(0, 3)) === JSON.stringify(JSON.parse(await all(page)).slice(0, 3)), await summary(third));
  await go(page, [-1.3155, 53.8775], 11); await go(third, [-1.3155, 53.8775], 11);
  check('with the same heat', (await page.locator('#map').screenshot()).equals(await third.locator('#map').screenshot()));
  await third.locator('#list button', { hasText: 'My ride' }).click(); await third.fill('#panel input[type=text]', ''); await third.press('#panel input[type=text]', 'Enter'); await third.waitForTimeout(200);
  check('clearing a typed name brings the town name back', !(await names(third)).includes('My ride'), await names(third));
  await add(third, '/tmp/old-export.zip'); check('an older export does not undo later edits', !(await names(third)).includes('My ride') && (await summary(third))[1] === '3 exact copies skipped', await summary(third));
  await third.context().close();
  // A library from before files were kept (version 2 of the database)
  await other.evaluate(async () => {
    const wait = r => new Promise((ok, no) => { r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); }), stores = ['trips', 'points', 'lines'];
    let db = await wait(indexedDB.open('heatway')); const kept = {};
    for (const s of stores) { const t = db.transaction(s).objectStore(s); kept[s] = [await wait(t.getAllKeys()), await wait(t.getAll())]; }
    db.close(); await wait(indexedDB.deleteDatabase('heatway'));
    const open = indexedDB.open('heatway', 2);
    open.onupgradeneeded = () => { const d = open.result; d.createObjectStore('deleted', { keyPath: 'id' }); d.createObjectStore('trips', { keyPath: 'id' }).createIndex('fingerprint', 'fingerprint', { unique: true }); d.createObjectStore('lines'); d.createObjectStore('points'); };
    db = await wait(open); const tx = db.transaction(stores, 'readwrite');
    for (const s of stores) kept[s][0].forEach((k, i) => { const v = kept[s][1][i]; if (s === 'trips') { delete v.original; tx.objectStore(s).add(v); } else tx.objectStore(s).add(v, k); });
    await new Promise(r => { tx.oncomplete = r; }); db.close();
  });
  await other.close(); const old = await open(null, false, 1, other.context());
  [zipped, says] = await exported(old);
  check('a library from before opens, and exports files rebuilt from its points', Object.keys(zipped).sort().join() === 'a.gpx,b.gpx,c.gpx' && says.includes('3 were rebuilt') && !Object.values(zipped).some(f => Buffer.from(f).includes('My ride')), [Object.keys(zipped), says]);
  await add(old, rides); const again = await summary(old); await old.click('#summary >> text=Close'); [zipped, says] = await exported(old);
  check('importing the files once more makes later exports exact', again[1] === '3 exact copies skipped' && same(zipped, rides) && says.includes('exactly as you imported them') && (await names(old)).includes('My ride'), [again, says]);
  // Two trips from one file: it stays until both are gone
  const two = { name: 'a.gpx', mimeType: '', buffer: Buffer.from(ride('x', york, leeds, 5).buffer.toString().replace('</gpx>', '') + ride('y', leeds, york, 6).buffer.toString().replace('<gpx>', '')) };
  await add(old, [two]); await old.click('#summary >> text=Close'); [zipped] = await exported(old);
  check('two files with one name both get in', Object.keys(zipped).length === 4 && [zipped['a.gpx'], zipped['a (2).gpx']].some(f => two.buffer.equals(Buffer.from(f))), Object.keys(zipped));
  const drop = async day => { await old.locator('#list button', { hasText: day }).click(); await old.click('#panel >> text=Delete trip'); await old.click('#panel .danger'); await old.waitForFunction(d => !document.getElementById('list').textContent.includes(d), day); };
  await drop('5 Jan'); const half = Object.keys((await exported(old))[0]).length; await drop('6 Jan');
  check('a file goes with its last trip', half === 4 && Object.keys((await exported(old))[0]).length === 3 && JSON.parse(await all(old))[3] === 3, half);
  await page.click('[data-go=settings]'); await page.click('text=Delete all data'); await page.click('text=Delete everything'); await page.waitForSelector('#empty:not([hidden])');
  check('delete all data leaves nothing', (await all(page)) === '[[],[],[],0]');
  await page.context().close(); await other.context().close();
}

// ---- The scrambled map, over a plain background
if (!process.env.ONLY_LIBRARY)
{
  const ride = (name, from, to, start) => ({ name: `${name}.gpx`, mimeType: '', buffer: Buffer.from(`<gpx><trk><name>${name}</name><trkseg>${Array.from({ length: 201 }, (_, i) => `<trkpt lat="${from[1] + (to[1] - from[1]) * i / 200}" lon="${from[0] + (to[0] - from[0]) * i / 200}"><time>${new Date(start + i * 60000).toISOString()}</time></trkpt>`).join('')}</trkseg></trk></gpx>`) });
  const a = [0.1, 48], b = [0.5, 48], c = [0.1, 48.2], d = [0.5, 48.2], old = day => Date.UTC(2025, 0, day, 10), page = await open({ width: 1100, height: 700 }, false);
  const plain = p => p.locator('#map').screenshot().then(s => Math.min(...pixel(s, 600, 350)) > 230), hex = async p => pixel(await p.locator('#map').screenshot(), 600, 350).map(v => v.toString(16).padStart(2, '0')).join('');
  const solid = p => p.evaluate(() => { for (const l of ['heat', 'safe']) window.heatwayMap.setPaintProperty(l, 'raster-opacity', 1); });
  const visible = p => p.evaluate(() => ['heat', 'focus', 'safe'].filter(l => window.heatwayMap.getLayoutProperty(l, 'visibility') !== 'none').join());
  const see = async (p, at, zoom = 13) => { // puts the place right of the panel, 600 pixels into the map
    await go(p, [at[0] - (600 - 380) * 360 / 512 / 2 ** zoom, at[1]], zoom);
  };
  await add(page, [ride('one', a, b, old(1)), ride('two', a, b, old(2)), ride('three', a, b, old(3)), ride('new', c, d, Date.now() - 86400000)]);
  await see(page, [0.1002, 48]); check('the real map shows where trips start', !(await plain(page)));
  await page.check('#privacy'); await page.waitForFunction(() => window.heatwayMap.getLayoutProperty('safe', 'visibility') === 'visible'); await solid(page);
  check('P7: the privacy view takes the real layers off the map', (await visible(page)) === 'safe', await visible(page));
  await see(page, [0.1002, 48]); check('P1: the start is gone', await plain(page));
  await see(page, [0.4998, 48]); check('P1: the end is gone', await plain(page));
  await see(page, [0.1002, 48.2]); check('P1: a place visited once is left alone', !(await plain(page)));
  await see(page, [0.3, 48]); check('S11: three trips and one trip have the same colour', (await hex(page)) === 'ec5a2f', await hex(page));
  await page.mouse.click(340 + 600, 350); await page.waitForTimeout(300); check('S12: tapping a road lists no trips', await page.isHidden('#panel'));
  await see(page, [0.3, 48.2]); check('P6: a trip from yesterday is on it', !(await plain(page)));
  await page.evaluate(() => window.heatwayMap.jumpTo({ zoom: 18 })); check('S12: no closer than zoom 14', (await page.evaluate(() => window.heatwayMap.getZoom())) === 14);
  const circles = p => p.evaluate(() => localStorage.getItem('heatway.patches')), first = await circles(page);
  check('P2: one area for each of the two places visited often', JSON.parse(first).length === 2, first);
  await page.close();
  const again = await open(null, false, 1, page.context());
  await again.waitForFunction(() => window.heatwayMap.getLayoutProperty('safe', 'visibility') === 'visible'); await solid(again);
  check('P7: still on after opening again', (await visible(again)) === 'safe' && await again.isVisible('#privacyNote'), await visible(again));
  await add(again, [...[4, 5, 6].map(n => ride(`more ${n}`, a, b, old(n)))]); await settle(again); await again.waitForTimeout(500);
  check('P3: another trip between known places adds no area', (await circles(again)) === first && (await visible(again)) === 'safe');
  await again.click('#privacyOff'); await again.waitForFunction(() => window.heatwayMap.getLayoutProperty('heat', 'visibility') === 'visible');
  await go(again, [0.1002, 48], 15); check('turned off, the real map is back', (await visible(again)).startsWith('heat') && (await again.evaluate(() => window.heatwayMap.getZoom())) === 15, await visible(again));

  await again.click('#share');
  const counted = n => again.waitForFunction(n => document.getElementById('panel').textContent.includes(`${n} on this map. 2 places you visit often are scrambled.`), n);
  await counted('7 trips'); check('the preview shows only the scrambled map', (await visible(again)) === 'safe', await visible(again));
  check('only the whole map can be shared', (await again.locator('#panel input').count()) === 1); await solid(again);
  await see(again, [0.3, 48.2]); check('P6: with the trip from yesterday', !(await plain(again)));
  const heat = again.locator('#panel .tick', { hasText: 'how often' });
  await heat.click(); check('S11: heat asks first, over the whole screen', await again.isVisible('#heatWarning') && await again.isDisabled('#heatYes') && (await again.locator('#heatWarning').boundingBox()).height === 700);
  await again.keyboard.press('Escape'); await again.waitForTimeout(100); check('S11: Escape keeps heat off', !(await heat.locator('input').isChecked()));
  await see(again, [0.3, 48]); check('S11: and the map stays flat', (await hex(again)) === 'ec5a2f', await hex(again));
  await heat.click(); await again.check('#heatUnderstood'); await again.click('#heatYes'); await counted('7 trips'); await settle(again); await again.waitForTimeout(300);
  await settle(again); await again.waitForTimeout(400); check('S11: heat shows after the tick, six trips in their own colour', await heat.locator('input').isChecked() && (await hex(again)) === 'cb3434', await hex(again));
  const [shot] = await Promise.all([again.waitForEvent('download'), again.click('text=Save picture')]);
  await shot.saveAs('/tmp/picture-test.png'); const png = readFileSync('/tmp/picture-test.png');
  const pw = png.readUInt32BE(16), panelRight = await again.evaluate(() => document.getElementById('panel').getBoundingClientRect().right - document.getElementById('map').getBoundingClientRect().left);
  check('S13: the picture holds only the part of the map in view', shot.suggestedFilename() === 'heatway-map.png' && Math.abs(pw - (1100 - await again.evaluate(() => document.getElementById('map').getBoundingClientRect().left) - Math.max(0, panelRight))) <= 1, pw);
  await again.click('#panel >> text=Close'); await again.waitForFunction(() => window.heatwayMap.getLayoutProperty('heat', 'visibility') === 'visible');
  await again.click('#share'); await counted('7 trips'); check('S11: heat is off again for the next map', !(await heat.locator('input').isChecked()));
  await again.click('#panel >> text=Close');
  const [saved] = await Promise.all([again.waitForEvent('download'), again.click('#export')]); await saved.saveAs('/tmp/export-circles.zip');
  const inside = unzipSync(readFileSync('/tmp/export-circles.zip'));
  check('P3: an export gives no scrambled area away', Object.keys(inside).length === 7 && Object.keys(inside).every(n => n.endsWith('.gpx')), Object.keys(inside));
  // An export from before carried them
  const kept = await again.evaluate(() => new Promise(r => { indexedDB.open('heatway').onsuccess = e => { e.target.result.transaction('trips').objectStore('trips').getAll().onsuccess = q => r(q.target.result); }; }));
  writeFileSync('/tmp/old-circles.zip', zipSync({ 'heatway.json': strToU8(JSON.stringify({ app: 'Heatway', version: 1, scrambled: JSON.parse(first), trips: kept.map(({ places, original, ...t }) => ({ ...t, file: t.sourceFile })) })), ...inside }));
  const other = await open({ width: 1100, height: 700 }, false); await add(other, '/tmp/old-circles.zip'); await other.click('#share');
  await other.waitForFunction(() => document.getElementById('panel').textContent.includes('7 trips on this map.'));
  check('P3: another device restores the same areas from an older export', (await circles(other)) === first, await circles(other));
  await page.context().close(); await other.context().close();
}

// ---- A real library
if (zip) {
  const page = await open({ width: 1280, height: 800 }, true);
  let t = Date.now();
  await add(page, zip);
  console.log(`import ${Date.now() - t} ms`, '|', await page.textContent('#status'), '|', await summary(page));
  await settle(page); await page.screenshot({ path: `${out}/all.png` });
  console.log('storage:', await page.evaluate(async () => Math.round((await navigator.storage.estimate()).usage / 1e6)), 'MB');
  await page.close();
  t = Date.now();
  const again = await open(null, true, 1, page.context());
  console.log(`reopen ${Date.now() - t} ms |`, await again.textContent('#status'));
  await settle(again); await again.screenshot({ path: `${out}/reopened.png` });
  for (const [name, c, z] of JSON.parse(process.env.VIEWS ?? '[]')) { console.log(name, await go(again, c, z), 'ms'); await again.screenshot({ path: `${out}/${name}.png` }); }
  await again.click('[data-go=settings]'); await again.waitForTimeout(300); await again.screenshot({ path: `${out}/settings.png` });
  if (!process.env.NO_PHONE) {
    const phone = await open({ width: 390, height: 800 }, true, 2);
    await phone.screenshot({ path: `${out}/phone-empty.png` });
    await add(phone, zip); await phone.screenshot({ path: `${out}/phone-summary.png` });
    await phone.click('text=See them on the map'); await settle(phone); await phone.screenshot({ path: `${out}/phone.png` });
    await phone.click('[data-go=trips]'); await phone.screenshot({ path: `${out}/phone-trips.png` });
  }
}
await browser.close();
