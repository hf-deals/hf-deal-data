// Refreshes data/deals.json. Usage: node src/update.js [folder]
// With a folder, it also saves the pictures of new deals there.
// If anything looks wrong it stops with an error and leaves the files alone.
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { refresh, SITE } from './refresh.js';

const PAUSE_MS = 3000;
const file = (name) => new URL(`../data/${name}`, import.meta.url);
const readJson = (name) => JSON.parse(readFileSync(file(name), 'utf8'));
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

let first = true;
async function get(url, asPicture = false) {
  if (!url.startsWith(`${SITE}/`)) throw new Error(`Refusing to read ${url}`);
  for (let attempt = 1; ; attempt += 1) {
    if (!first) await sleep(PAUSE_MS * attempt);
    first = false;
    try {
      const response = await fetch(url, {
        headers: { 'user-agent': 'deal-updater/0.1' },
        redirect: 'manual',
        signal: AbortSignal.timeout(30_000),
      });
      const body = asPicture ? Buffer.from(await response.arrayBuffer()) : await response.text();
      // Being refused means stop, not try harder.
      if ([401, 403, 429].includes(response.status)) throw Object.assign(new Error(`${url} refused the request (${response.status})`), { stop: true });
      if (response.status < 500 || attempt === 2) return { status: response.status, body };
    } catch (error) {
      if (error.stop) throw error;
      if (attempt === 2) return { status: 'no answer', body: '' };
    }
  }
}

function writeJson(name, value) {
  writeFileSync(file(`${name}.new`), `${JSON.stringify(value)}\n`);
  renameSync(file(`${name}.new`), file(name));
}

const { file: deals, seen, pictures, report } = await refresh({
  get, old: readJson('deals.json'), seen: readJson('seen.json'), groupDeals: readJson('group-deals.json'),
  names: readJson('names.json'), handPrices: readJson('regular-prices.json'),
  extraDeals: readJson('extra-deals.json'), now: new Date(),
});
writeJson('deals.json', deals);
writeJson('seen.json', seen);

const folder = process.argv[2];
if (folder) {
  mkdirSync(folder, { recursive: true });
  let saved = 0;
  for (const { id, url } of pictures) {
    // Deals matter more than normal prices, so a missing picture waits for the next run.
    let stop = report.refused;
    const { status, body } = stop ? {} : await get(url, true).catch((error) => { stop = error.stop; return {}; });
    if (stop) break; // refused, so ask for nothing more
    if (status !== 200 || !/^[\w-]+$/.test(id)) continue;
    writeFileSync(`${folder}/${id}.png`, body);
    saved += 1;
  }
  console.log(`Coupon pictures: ${saved} of ${pictures.length} downloaded. The rest are tried again next time.`);
}
console.log(`${deals.deals.length} deals. Read ${report.pages} coupon pages.`);
if (report.refused) console.log('The site refused a request, so this run stopped early. The next run continues.');
console.log(`Added: ${report.added.join(', ') || 'none'}`);
console.log(`Removed: ${report.removed.join(', ') || 'none'}`);
console.log(`Kept, though missing from the list: ${report.unlisted.join(', ') || 'none'}`);
for (const line of [...report.failed, ...report.problems]) console.log(`Needs a look: ${line}`);
