// Works out the new deal list. The caller supplies get(), so tests need no network.
import { readCoupon } from './read-coupon.js';

export const SITE = 'https://go.harborfreight.com';
const COUPON_URL = /^https:\/\/go\.harborfreight\.com\/coupons\/\d{4}\/\d{2}\/[\w-]+\/$/;
const MAX_LISTS = 5;

// Obeys the site's robots.txt: stops if the general rules ever cover our pages.
export function checkRobots(text) {
  const paths = ['/post-sitemap.xml', '/coupons/2026/12/184888-67488/', '/wp-content/uploads/2026/12/a.png'];
  const rules = [];
  let applies = false;
  let lastWasAgent = false;
  for (const line of text.split(/\r?\n/)) {
    const [, name, value] = line.replace(/#.*/, '').match(/^\s*([\w-]+)\s*:\s*(.*?)\s*$/) ?? [];
    if (!name) continue;
    if (/^user-agent$/i.test(name)) {
      applies = (lastWasAgent && applies) || value === '*';
      lastWasAgent = true;
      continue;
    }
    lastWasAgent = false;
    if (!applies || !/^(dis)?allow$/i.test(name) || !value) continue;
    const pattern = new RegExp(`^${value.split('*').map((s) => s.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*').replace(/\\\$$/, '$')}`);
    rules.push({ pattern, value, allow: /^allow$/i.test(name) });
  }
  for (const path of paths) {
    // The longest matching rule wins, and "allow" wins a tie.
    const [rule] = rules.filter((r) => r.pattern.test(path))
      .sort((a, b) => b.value.length - a.value.length || b.allow - a.allow);
    if (rule && !rule.allow) throw new Error(`robots.txt no longer allows ${path} (${rule.value})`);
  }
}

function readList(xml) {
  if (!/<urlset[\s>]/.test(xml)) throw new Error('the coupon list was not recognised');
  return [...xml.matchAll(/<url>([\s\S]*?)<\/url>/g)]
    .map(([, entry]) => [entry.match(/<loc>(.*?)<\/loc>/)?.[1], entry.match(/<lastmod>(.*?)<\/lastmod>/)?.[1] ?? ''])
    .filter(([url]) => COUPON_URL.test(url ?? ''));
}

const sameOffer = (a, b) => a.code === b.code && a.ends_on === b.ends_on
  && a.discount.kind === b.discount.kind && a.discount.value === b.discount.value;

// The same sale from a coupon page: same discount and last day, same brand. A
// deal that lists only item numbers names no brand, so its title's words count.
const covers = (deal, byHand) => {
  const brands = byHand.applies_to.flatMap((s) => s.brands ?? []);
  const words = brands.length ? brands : byHand.title.match(/[a-z]{4,}/gi) ?? [byHand.title];
  return deal.ends_on === byHand.ends_on
    && deal.discount.kind === byHand.discount.kind && deal.discount.value === byHand.discount.value
    && words.every((word) => deal.title.toLowerCase().includes(word.toLowerCase()));
};

export async function refresh({ get, old: saved, seen, groupDeals, names, handPrices = {}, extraDeals = [], now, maxPages = 300 }) {
  const today = now.toLocaleDateString('en-CA', { timeZone: 'America/New_York' });
  // Deals added by hand are put back fresh each time, at the end.
  const old = { ...saved, deals: saved.deals.filter((deal) => !deal.by_hand) };
  checkRobots((await get(`${SITE}/robots.txt`)).body);

  const listed = new Map();
  for (let n = 1; n <= MAX_LISTS; n += 1) {
    const reply = await get(`${SITE}/post-sitemap${n === 1 ? '' : n}.xml`);
    if (reply.status === 404 && n > 1) break;
    if (reply.status !== 200) throw new Error(`the coupon list answered ${reply.status}`);
    const entries = readList(reply.body);
    if (!entries.length) break;
    entries.forEach(([url, changed]) => listed.set(url, changed));
  }

  const known = new Map(old.deals.map((deal) => [deal.source_url, deal]));
  const current = old.deals.filter((deal) => deal.ends_on === null || deal.ends_on >= today);
  const gone = current.filter((deal) => !listed.has(deal.source_url));
  if (!listed.size || (current.length >= 20 && gone.length > current.length / 2)) {
    throw new Error(`the coupon list dropped ${gone.length} of ${current.length} current deals, which looks like a fault`);
  }

  // Being refused partway means stop asking, but keep what was read so far.
  let refused = false;
  const ask = async (url) => {
    if (refused) return { status: 'not read this time' };
    try {
      return await get(url);
    } catch (error) {
      if (!error.stop) throw error;
      refused = true;
      return { status: 'refused' };
    }
  };

  const deals = [];
  const nextSeen = {};
  const problems = [];
  const failed = [];
  const pictures = [];
  const report = { unlisted: [] };
  let pages = 0;
  let unreadable = 0;
  for (const [url, changed] of listed) {
    const before = known.get(url);
    const last = seen[url];
    if (last && last.changed === changed) {
      nextSeen[url] = last;
      if (before) deals.push(before);
      if (last.problem || last.note) problems.push(`${url}: ${last.problem || last.note}`);
      continue;
    }
    const reply = pages < maxPages ? await ask(url) : { status: 'not read this time' };
    if (reply.status !== 'not read this time') pages += 1;
    if ([301, 302, 404, 410].includes(reply.status)) continue; // expired
    if (reply.status !== 200) {
      // Not marked as seen, so the next run tries again.
      failed.push(`${url}: ${reply.status}`);
      if (before) deals.push(before);
      continue;
    }
    const { deal, problem, note, picture } = readCoupon(reply.body, url, today, groupDeals, names);
    if (problem) {
      unreadable += 1;
      problems.push(`${url}: ${problem}`);
      nextSeen[url] = { changed, problem };
      continue;
    }
    // Keep limits someone read off the coupon picture while the offer is the same.
    if (before && sameOffer(before, deal)) {
      if (deal.channel === null) {
        deal.channel = before.channel;
        deal.limits = before.limits;
      }
      if (before.regular_price) deal.regular_price = before.regular_price;
      else if (before.percent_off) deal.percent_off = before.percent_off;
    }
    deals.push(deal);
    if (note) problems.push(`${url}: ${note}`);
    nextSeen[url] = { changed, ...(note && { note }) };
    // Stays until add-prices.js has read it, so a missed picture is tried again.
    if (picture && deal.discount.kind === 'fixed_price' && !deal.regular_price) nextSeen[url].picture = picture;
  }
  // The site can serve an old copy of its list, so a current deal missing from
  // it is dropped only when its own page is gone too.
  for (const deal of gone) {
    const reply = await ask(deal.source_url);
    if ([301, 302, 404, 410].includes(reply.status)) continue;
    deals.push(deal);
    if (seen[deal.source_url]) nextSeen[deal.source_url] = seen[deal.source_url];
    report.unlisted.push(deal.id);
  }
  const read = pages - failed.filter((line) => !line.endsWith('not read this time')).length;
  if (read >= 8 && unreadable > read / 4) {
    throw new Error(`${unreadable} of ${read} coupon pages could not be read, so the page layout has probably changed`);
  }
  if (pages >= 8 && !refused && pages - read > pages / 2) {
    throw new Error(`${pages - read} of ${pages} coupon pages did not load`);
  }

  for (const deal of deals) {
    const page = nextSeen[deal.source_url];
    const byHand = handPrices[deal.id];
    if (byHand && byHand.deal === deal.discount.value) deal.regular_price = byHand.regular;
    if (deal.regular_price) delete deal.percent_off;
    if (!page || (!page.picture && !page.price_unclear)) continue;
    if (deal.regular_price) {
      delete page.picture;
      delete page.price_unclear;
    } else if (page.picture) pictures.push({ id: deal.id, url: `${SITE}${page.picture}` });
    else problems.push(`${deal.source_url}: normal price unclear, settle it in data/regular-prices.json`);
  }

  const isLive = (deal) => deal.ends_on === null || deal.ends_on >= today;
  const live = deals.filter(isLive);
  for (const extra of extraDeals.filter(isLive)) {
    // The coupon page, once there is one, replaces the deal added by hand.
    const page = live.find((deal) => covers(deal, extra));
    if (page) problems.push(`${extra.id}: replaced by ${page.source_url}, so it can leave data/extra-deals.json`);
    else live.push({ ...extra, by_hand: true });
  }
  // At equal prices the extension keeps this order and shows two deals at most,
  // so what everyone can use comes before what only members can.
  live.sort((a, b) => (a.audience === 'itc_members') - (b.audience === 'itc_members'));
  return {
    file: { format: 1, updated: today, generated_at: now.toISOString(), deals: live },
    seen: nextSeen,
    pictures,
    report: {
      ...report, pages, refused, problems, failed,
      added: live.filter((d) => !saved.deals.some((o) => o.source_url === d.source_url)).map((d) => d.id),
      removed: saved.deals.filter((d) => !live.some((l) => l.source_url === d.source_url)).map((d) => d.id),
    },
  };
}
