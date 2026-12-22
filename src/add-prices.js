// Adds regular_price to data/deals.json from what read-badges.py read.
// Usage: node src/add-prices.js <badges.json>
import { readFileSync, renameSync, writeFileSync } from 'node:fs';
import { regularPrice } from './regular-price.js';

const badges = JSON.parse(readFileSync(process.argv[2], 'utf8'));
const path = new URL('../data/deals.json', import.meta.url);
const file = JSON.parse(readFileSync(path, 'utf8'));
let added = 0;
for (const deal of file.deals) {
  if (deal.discount.kind !== 'fixed_price' || !badges[deal.id]) continue;
  const price = regularPrice(deal.discount.value, badges[deal.id]);
  if (price === null) continue;
  deal.regular_price = price;
  added += 1;
}
const temporary = new URL('../data/deals.json.new', import.meta.url);
writeFileSync(temporary, `${JSON.stringify(file)}\n`);
renameSync(temporary, path);
console.log(`Normal prices added: ${added} of ${Object.keys(badges).length} pictures.`);
