import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { inferRule } from '../src/infer-rule.js';
import { readCoupon } from '../src/read-coupon.js';
import { addPrices, regularPrice } from '../src/regular-price.js';
import { checkRobots, refresh, SITE } from '../src/refresh.js';

const page = (id) => readFileSync(new URL(`pages/${id}.html`, import.meta.url), 'utf8');
const urlOf = (id) => `${SITE}/coupons/2026/12/${id}/`;
const groupDeals = [{ title: 'SAVE 25% Off All Ratcheting Tie-Downs', applies_to: [{ skus: ['93109', '47759'] }], needs_review: ['by hand'] }];
const read = (id, html = page(id)) => readCoupon(html, urlOf(id), '2026-12-22', groupDeals);

test('ITC deal', () => {
  const { deal } = read('184733-56793');
  assert.equal(deal.title, 'QUINN Metric Flare Nut Wrench Set, 5-Piece');
  assert.equal(deal.type, 'itc');
  assert.equal(deal.audience, 'itc_members');
  assert.deepEqual(deal.discount, { kind: 'fixed_price', value: 29.99 });
  assert.deepEqual(deal.applies_to, [{ skus: ['56793', '56794'] }]);
  assert.equal(deal.ends_on, '2026-12-31');
  assert.equal(deal.code, null);
});
test('coupon with a code does not guess what only the picture says', () => {
  const { deal } = read('184888-67488');
  assert.equal(deal.type, 'coupon');
  assert.equal(deal.code, '26055543');
  assert.deepEqual(deal.applies_to, [{ skus: ['67488', '98371'] }]);
  assert.equal(deal.channel, null);
});
test('sale', () => assert.equal(read('184758-57271').deal.type, 'sale'));
test('one-day in-store deal with many items', () => {
  const { deal } = read('185152-002');
  assert.equal(deal.title, 'U.S. GENERAL Mini Steel Toolbox');
  assert.equal(deal.starts_on, '2026-12-22');
  assert.equal(deal.channel, 'in_store');
  assert.equal(deal.applies_to[0].skus.length, 9);
});
test('a group deal uses the hand-picked list, never its unrelated tags', () => {
  assert.deepEqual(read('184733-001').deal.applies_to, [{ skus: ['93109', '47759'] }]);
  const { problem } = readCoupon(page('184733-001'), urlOf('184733-001'), '2026-12-22', []);
  assert.match(problem, /chosen by hand/);
});
test('unconfirmed item lists stay marked as a guess', () => {
  assert.equal(read('184733-001').deal.confidence, 'guess');
  assert.equal(read('184888-67488').deal.confidence, 'verified');
  const approved = readCoupon(page('184733-001'), urlOf('184733-001'), '2026-12-22', [{ ...groupDeals[0], scope: 'approved' }]);
  assert.equal(approved.deal.confidence, 'verified');
});
test('an unknown layout or missing price is a problem, not a deal', () => {
  assert.ok(read('x', '<html></html>').problem);
  assert.ok(read('x', page('184888-67488').replace(/ for \$1\.99/g, '')).problem);
  assert.ok(read('x', page('184888-67488').replace(/Exp\./g, '')).problem);
});

const names = JSON.parse(readFileSync(new URL('../data/names.json', import.meta.url), 'utf8'));
const infer = (title) => inferRule(title, names)?.applies_to[0] ?? null;
test('a clear group title gives a brand and category rule', () => {
  for (const title of ['SAVE 20% Off All QUINN Ratchets and Sockets', '40% Off All QUINN Sockets and Ratchets', 'SAVE 40% Off All QUINN Socket Sets and Ratchets']) {
    const rule = infer(title);
    assert.deepEqual(rule.brands, ['QUINN'], title);
    // Not hand-tools/tool-sets/tool-kits, which holds mixed sets with wrenches such as 73112.
    assert.deepEqual(rule.categories.sort(), ['ratchets', 'socket-ratchet-sets', 'sockets'].map((c) => `hand-tools/sockets-ratchets/${c}`), title);
  }
  assert.deepEqual(infer('25% Off All ICON'), { brands: ['ICON'] });
  assert.deepEqual(infer('SAVE 25% Off All PITTSBURGH PRO Torque Wrenches').brands, ['PITTSBURGH PRO']);
  assert.ok(infer('SAVE 25% Off All PITTSBURGH Aluminum or Steel Pipe Wrenches').categories.every((c) => c.includes('/pipe-wrenches')));
  assert.ok(infer('SAVE 25% Off All Ratcheting Tie-Downs').categories.every((c) => c.endsWith('/ratcheting-tie-downs')));
});
test('a socket rule leaves out mixed sets, even ones also listed under socket sets', () => {
  const inList = (list, product) => list.some((s) => (!s.brands || s.brands.includes(product.brand))
    && (!s.skus || s.skus.some((sku) => product.skus.includes(sku)))
    && (!s.categories || s.categories.some((c) => product.categories.some((p) => p === c || p.startsWith(`${c}/`)))));
  const applies = (rule, product) => inList(rule.applies_to, product) && !inList(rule.excludes, product);
  const sets = 'hand-tools/sockets-ratchets/socket-ratchet-sets';
  const kits = 'hand-tools/tool-sets/tool-kits';
  for (const title of ['40% Off All QUINN Sockets and Ratchets', '40% Off All QUINN Sockets', '40% Off All QUINN Ratchets']) {
    const rule = inferRule(title, names);
    assert.equal(applies(rule, { brand: 'QUINN', skus: ['64536'], categories: [sets] }), true, title);
    assert.equal(applies(rule, { brand: 'QUINN', skus: ['99999'], categories: [sets, kits] }), false, title);
    assert.equal(applies(rule, { brand: 'QUINN', skus: ['73112'], categories: [sets] }), false, title);
  }
  assert.deepEqual(inferRule('25% Off All QUINN Torque Wrenches', names).excludes, []);
});
test('an unclear group title gives no rule', () => {
  for (const title of ['20% Off Any Single Item', '25% Off All QUINN Flare Nut Wrenches', '25% Off All Glow Worms', '25% Off All ICON Tools Excluding Wrenches',
    '25% Off Select BAUER Drills', '25% Off All QUINN Ratchets and Glow Worms', '25% Off All QUINN Socket Trays',
    '25% Off All QUINN Impact Socket Sets', '25% Off All QUINN 1/4 in. Drive Sockets']) assert.equal(infer(title), null, title);
});
test('a new group deal is a flagged guess and records its item page', () => {
  const link = '<a href="https://www.harborfreight.com/deals/tie-downs.html?utm_source=go&#038;p=2">Shop now</a>';
  const html = page('184733-001').replace('Valid in-store', `${link} Valid in-store`);
  const { deal, note } = readCoupon(html, urlOf('184733-001'), '2026-12-22', [], names);
  assert.equal(deal.scope, 'inferred');
  assert.equal(deal.items_page, 'https://www.harborfreight.com/deals/tie-downs.html?p=2');
  assert.match(note, /tie-downs\.html/);
  assert.deepEqual(deal.needs_review, [note]);
  const plain = readCoupon(page('184733-001'), urlOf('184733-001'), '2026-12-22', [], names);
  assert.equal(plain.deal.items_page, undefined);
  const chosen = readCoupon(html, urlOf('184733-001'), '2026-12-22', groupDeals, names);
  assert.deepEqual(chosen.deal.applies_to, groupDeals[0].applies_to);
  assert.match(chosen.note, /now links to/);
});

const robots = 'User-Agent: *\nDisallow: /wp-\nAllow: /wp-content/uploads/\nDisallow: */wp-json\nDisallow: /?s=\n';
const xml = (list) => `<urlset>${list.map(([id, changed]) => `<url><loc>${urlOf(id)}</loc><lastmod>${changed}</lastmod></url>`).join('')}</urlset>`;
function site(list, pages = {}, rules = robots) {
  const asked = [];
  const get = async (url) => {
    asked.push(url);
    if (url.endsWith('/robots.txt')) return { status: 200, body: rules };
    if (url.endsWith('/post-sitemap.xml')) return { status: 200, body: xml(list) };
    if (url.includes('sitemap')) return { status: 404, body: '' };
    const found = pages[url];
    return typeof found === 'number' ? { status: found, body: '' } : { status: 200, body: found ?? '' };
  };
  return { get, coupons: () => asked.filter((u) => u.includes('/coupons/')) };
}
const now = new Date('2026-12-22T17:00:00Z');
const oldDeal = (id, more = {}) => ({ ...read('184888-67488').deal, id, source_url: urlOf(id), channel: 'in_store_and_online', limits: { text: 'Limit 4.' }, ...more });
const run = (s, old, seen) => refresh({ get: s.get, old: { deals: old }, seen, groupDeals, now });

test('reads only new or changed pages, and drops unlisted ones', async () => {
  const s = site([['a', '1'], ['184888-67488', '9']], { [urlOf('184888-67488')]: page('184888-67488'), [urlOf('gone')]: 301 });
  const r = await run(s, [oldDeal('a'), oldDeal('gone')], { [urlOf('a')]: { changed: '1' } });
  assert.deepEqual(s.coupons(), [urlOf('184888-67488'), urlOf('gone')]);
  assert.deepEqual(r.file.deals.map((d) => d.id), ['a', '184888-67488']);
  assert.deepEqual(r.report.removed, ['gone']);
});
test('keeps a deal missing from an old copy of the list while its page is up', async () => {
  const s = site([['a', '1']], { [urlOf('b')]: page('184888-67488') });
  const seen = { [urlOf('a')]: { changed: '1' }, [urlOf('b')]: { changed: '1' } };
  const r = await run(s, [oldDeal('a'), oldDeal('b'), oldDeal('old', { ends_on: '2026-12-01' })], seen);
  assert.deepEqual(r.file.deals.map((d) => d.id), ['a', 'b']);
  assert.deepEqual(r.report.unlisted, ['b']);
  assert.deepEqual(r.seen, seen);
  assert.deepEqual(s.coupons(), [urlOf('b')]);
});
test('keeps hand-read limits when a page changes but the offer does not', async () => {
  const id = '184888-67488';
  const pages = { [urlOf(id)]: page(id) };
  const same = await run(site([[id, '2']], pages), [oldDeal(id)], { [urlOf(id)]: { changed: '1' } });
  assert.equal(same.file.deals[0].limits.text, 'Limit 4.');
  const other = await run(site([[id, '2']], pages), [oldDeal(id, { code: '1' })], { [urlOf(id)]: { changed: '1' } });
  assert.equal(other.file.deals[0].channel, null);
});
test('a page that fails to load keeps its old deal and is tried again', async () => {
  const r = await run(site([['a', '2']], { [urlOf('a')]: 500 }), [oldDeal('a')], { [urlOf('a')]: { changed: '1' } });
  assert.equal(r.file.deals.length, 1);
  assert.deepEqual(r.seen, {});
});
test('a normal price is given only when one price fits', () => {
  assert.equal(regularPrice(29.99, '25%'), 39.99);
  assert.equal(regularPrice(599.99, '$50'), 649.99);
  assert.equal(regularPrice(449.99, '10%'), null); // 499.99 up to 505.99 fit
  assert.equal(regularPrice(6, '17%'), null); // 7.29, not a .99 price
  assert.equal(regularPrice(6, null), null);
});
test('asks for pictures of new deals only, and keeps prices already read', async () => {
  const id = '184888-67488';
  const pages = { [urlOf(id)]: page(id) };
  const fresh = await run(site([[id, '2']], pages), [], {});
  assert.deepEqual(fresh.pictures, [{ id, url: `${SITE}/wp-content/uploads/2026/12/184888_dec26_26055543.png` }]);
  const again = await run(site([[id, '2']], pages), [oldDeal(id, { regular_price: 2.99 })], { [urlOf(id)]: { changed: '1' } });
  assert.deepEqual(again.pictures, []);
  // Not read yet: asked for again without opening the page again.
  const s = site([[id, '2']], pages);
  const retry = await run(s, fresh.file.deals, fresh.seen);
  assert.deepEqual(retry.pictures, fresh.pictures);
  assert.deepEqual(s.coupons(), []);
  assert.equal(again.file.deals[0].regular_price, 2.99);
});
test('unclear prices are listed until settled by eye', async () => {
  const id = '184888-67488';
  const url = urlOf(id);
  const { deal } = read(id);
  const go = (handPrices) => refresh({
    get: site([[id, '1']]).get, old: { deals: [{ ...structuredClone(deal), percent_off: 33 }] }, seen: { [url]: { changed: '1', price_unclear: true } }, groupDeals, now, handPrices,
  });
  const open = await go({});
  assert.deepEqual(open.pictures, []);
  assert.equal(open.file.deals[0].percent_off, 33);
  assert.match(open.report.problems[0], /normal price unclear/);
  const settled = await go({ [id]: { deal: 1.99, regular: 2.99 } });
  assert.equal(settled.file.deals[0].regular_price, 2.99);
  assert.equal(settled.file.deals[0].percent_off, undefined);
  assert.deepEqual(settled.seen, { [url]: { changed: '1' } });
  assert.deepEqual(settled.report.problems, []);
  const otherPrice = await go({ [id]: { deal: 1.49, regular: 2.99 } });
  assert.equal(otherPrice.file.deals[0].regular_price, undefined);
});
test('reading a badge adds the price or marks it unclear', () => {
  const [a, b, c] = ['a', 'b', 'c'].map((id) => oldDeal(id));
  const several = oldDeal('d', { discount: { kind: 'fixed_price', value: 449.99 } });
  const seen = Object.fromEntries([a, b, c].map((d) => [d.source_url, { changed: '1', picture: '/x.png' }]));
  const unclear = addPrices([a, b, c], seen, { a: '33%', b: null });
  assert.equal(a.regular_price, 2.99);
  assert.equal(a.percent_off, undefined);
  assert.equal(b.percent_off, undefined);
  addPrices([several], { [several.source_url]: { changed: '1', picture: '/x.png' } }, { d: '10%' });
  assert.equal(several.percent_off, 10);
  assert.equal(several.regular_price, undefined);
  assert.deepEqual(unclear, [b.source_url]);
  assert.deepEqual(Object.values(seen), [{ changed: '1' }, { changed: '1', price_unclear: true }, { changed: '1', picture: '/x.png' }]);
});
test('a deal added by hand stays until its coupon page appears or it ends', async () => {
  const extra = {
    id: 'hand', title: '40% Off All QUINN Sockets and Ratchets', discount: { kind: 'percent_off', value: 40 }, starts_on: '2026-12-23', ends_on: '2026-12-23',
    applies_to: inferRule('40% Off All QUINN Sockets and Ratchets', names).applies_to, source_url: `${SITE}/wp-content/uploads/ad.png`,
  };
  const go = (s, deals, seen, at) => refresh({ get: s.get, old: { deals }, seen, groupDeals, names, extraDeals: [extra], now: new Date(at) });
  const seen = { [urlOf('a')]: { changed: '1' } };
  const s = site([['a', '1']]);
  const first = await go(s, [oldDeal('a')], seen, '2026-12-23T06:00:00Z');
  assert.deepEqual(first.file.deals.map((d) => d.id), ['a', 'hand']);
  const second = await go(s, first.file.deals, first.seen, '2026-12-23T18:00:00Z');
  assert.deepEqual(second.file.deals.map((d) => d.id), ['a', 'hand']);
  assert.deepEqual([second.report.added, second.report.removed], [[], []]);
  assert.deepEqual(s.coupons(), []); // it has no page to look for
  const real = page('184733-001').replaceAll('SAVE 25% Off All Ratcheting Tie-Downs', 'SAVE 40% Off All QUINN Ratchets and Sockets').replaceAll('12/31/2026', '12/23/2026');
  const third = await go(site([['a', '1'], ['185153-001', '1']], { [urlOf('185153-001')]: real }), second.file.deals, second.seen, '2026-12-23T18:00:00Z');
  assert.deepEqual(third.file.deals.map((d) => d.id), ['a', '185153-001']);
  const after = await go(s, second.file.deals, second.seen, '2026-12-24T06:00:00Z');
  assert.deepEqual(after.file.deals.map((d) => d.id), ['a']);
});
test('a deal added by hand that lists only item numbers gives way only to its own coupon page', async () => {
  const extra = {
    id: 'hand', title: '40% Off All QUINN Sockets and Ratchets', discount: { kind: 'percent_off', value: 40 }, starts_on: '2026-12-23', ends_on: '2026-12-23',
    applies_to: [{ skus: ['70301'] }], source_url: 'https://www.harborfreight.com/promotions/quinn-hand-tools.html',
  };
  const ids = async (title) => {
    const deal = oldDeal('a', { title, discount: extra.discount, ends_on: extra.ends_on });
    const r = await refresh({ get: site([['a', '1']]).get, old: { deals: [deal] }, seen: { [urlOf('a')]: { changed: '1' } }, groupDeals, names, extraDeals: [extra], now: new Date('2026-12-23T18:00:00Z') });
    return r.file.deals.map((d) => d.id);
  };
  assert.deepEqual(await ids('40% Off All BAUER Batteries'), ['a', 'hand']);
  assert.deepEqual(await ids('Save 40% Off All Quinn Ratchets and Sockets'), ['a']);
});
test('a deal on all items up to a price covers the whole store below it', () => {
  const read = (id) => readCoupon(page(id), urlOf(id), '2026-12-26').deal;
  const coupon = read('184918-030');
  assert.deepEqual(coupon.applies_to, [{ all: true }]);
  assert.deepEqual([coupon.type, coupon.audience, coupon.code, coupon.channel], ['coupon', 'everyone', '94577072', 'in_store']);
  assert.deepEqual([coupon.starts_on, coupon.ends_on, coupon.limits.max_item_price], ['2026-12-26', '2026-12-27', 10]);
  assert.match(coupon.limits.text, /^Limit 5\. Valid in-store only .*Gift Cards/);
  assert.equal(coupon.confidence, 'verified');
  assert.equal(coupon.scope, undefined);
  const members = read('184919-030');
  assert.deepEqual([members.type, members.audience, members.code, members.limits.max_item_price], ['itc', 'itc_members', null, 20]);
  // Anything less plain is still left for a person.
  const vague = page('184918-030').replaceAll('All Items $10 and Under', 'Select Items $10 and Under');
  assert.match(readCoupon(vague, urlOf('x'), '2026-12-26').problem, /chosen by hand/);
});
test('a coupon for any single item covers the whole store', () => {
  const { deal } = readCoupon(page('184994-001'), urlOf('184994-001'), '2027-01-01');
  assert.deepEqual(deal.applies_to, [{ all: true }]);
  assert.deepEqual([deal.type, deal.code, deal.channel, deal.discount.value], ['coupon', '84034545', 'in_store_and_online', 15]);
  assert.deepEqual([deal.starts_on, deal.ends_on, deal.limits.max_item_price], ['2027-01-01', '2027-01-03', null]);
  assert.match(deal.limits.text, /^Limit 1 usage per customer per day/i);
  const narrower = page('184994-001').replaceAll('Any Single Item', 'Any Single Item Under $100');
  assert.match(readCoupon(narrower, urlOf('x'), '2027-01-01').problem, /chosen by hand/);
});
test("another product's item numbers are left out", () => {
  const { deal } = readCoupon(page('185037-56642'), urlOf('185037-56642'), '2027-01-01');
  assert.deepEqual(deal.applies_to, [{ skus: ['56642'] }]);
  assert.match(deal.needs_review[0], /71068, 71073, 71074/);
  // Differently named versions of one product stay.
  const { deal: two } = readCoupon(page('185037-56642').replaceAll('ICON 800 Lumen LED Rechargeable Magnetic Handheld Foldable Slim Bar Work Light', 'Low Floor Jacks'), urlOf('x'), '2027-01-01');
  assert.equal(two.applies_to[0].skus.length, 4);
});
test('a refusal partway keeps what was read and asks for nothing more', async () => {
  const s = site([['184888-67488', '1'], ['a', '2'], ['b', '2']], { [urlOf('184888-67488')]: page('184888-67488') });
  const get = async (url) => {
    const reply = await s.get(url);
    if (url === urlOf('a')) throw Object.assign(new Error('refused'), { stop: true });
    return reply;
  };
  const r = await run({ get }, [oldDeal('a'), oldDeal('b'), oldDeal('gone')], {});
  assert.deepEqual(s.coupons(), [urlOf('184888-67488'), urlOf('a')]);
  assert.deepEqual(r.file.deals.map((d) => d.id), ['184888-67488', 'a', 'b', 'gone']);
  assert.deepEqual(Object.keys(r.seen), [urlOf('184888-67488')]);
  assert.equal(r.report.refused, true);
});
test('expired pages redirect and are dropped', async () => {
  const r = await run(site([['a', '2']], { [urlOf('a')]: 301 }), [oldDeal('a')], {});
  assert.equal(r.file.deals.length, 0);
});
test('stops when most deals vanish, the layout changes, or robots.txt forbids it', async () => {
  const many = Array.from({ length: 30 }, (_, i) => oldDeal(`d${i}`));
  await assert.rejects(run(site([['d0', '1']]), many, {}), /looks like a fault/);
  await assert.rejects(run(site([]), [], {}), /looks like a fault/);
  await assert.rejects(run(site(many.map((d) => [d.id, '2']), Object.fromEntries(many.map((d) => [d.source_url, '<html>']))), many, {}), /layout/);
  await assert.rejects(run(site([['a', '1']], {}, 'User-agent: *\nDisallow: /coupons/'), [], {}), /robots/);
  checkRobots(robots);
  assert.throws(() => checkRobots('User-agent: *\nDisallow: /wp-'), /uploads/);
  checkRobots('User-agent: OtherBot\nDisallow: /\n\nUser-agent: *\nDisallow: /search');
});
