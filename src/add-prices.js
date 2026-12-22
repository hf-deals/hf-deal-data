// Adds regular_price to data/deals.json from what read-badges.py read.
// Usage: node src/add-prices.js <badges.json>
import { readFileSync, renameSync, writeFileSync } from 'node:fs';
import { addPrices } from './regular-price.js';

const data = (name) => new URL(`../data/${name}`, import.meta.url);
const readJson = (path) => JSON.parse(readFileSync(path, 'utf8'));
function writeJson(name, value) {
  writeFileSync(data(`${name}.new`), `${JSON.stringify(value)}\n`);
  renameSync(data(`${name}.new`), data(name));
}

const badges = readJson(process.argv[2]);
const file = readJson(data('deals.json'));
const seen = readJson(data('seen.json'));
const unclear = addPrices(file.deals, seen, badges);
writeJson('deals.json', file);
writeJson('seen.json', seen);
const count = Object.keys(badges).length;
console.log(`Normal prices added: ${count - unclear.length} of ${count} pictures.`);
for (const url of unclear) console.log(`Needs a look: ${url}: normal price unclear, settle it in data/regular-prices.json`);
