// Turns one coupon page into a deal (deal format version 1). No network here.
// Returns { deal, note, picture } or, when the page cannot be read with certainty,
// { problem }. A note is something a person should look at.
import { inferRule } from './infer-rule.js';

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', middot: '·', ndash: '–', mdash: '—', rsquo: '’', trade: '™', reg: '®' };
const decode = (text) => text.replace(/&(#x?[0-9a-f]+|\w+);/gi, (whole, name) => {
  if (name[0] !== '#') return ENTITIES[name] ?? whole;
  const hex = name[1].toLowerCase() === 'x';
  return String.fromCodePoint(parseInt(name.slice(hex ? 2 : 1), hex ? 16 : 10));
});
const textOf = (html) => decode(html.replace(/<!--[\s\S]*?-->/g, ' ').replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
const pick = (html, pattern) => html.match(pattern)?.[1] ?? null;

function isoDate(month, day, year) {
  const full = Number(year) < 100 ? 2000 + Number(year) : Number(year);
  const date = new Date(Date.UTC(full, month - 1, day));
  if (date.getUTCMonth() !== month - 1 || date.getUTCDate() !== Number(day)) return null;
  return date.toISOString().slice(0, 10);
}

// "Item 67488 / 98371", "(Item 56793/56794)", "ITEMS 71338, 72426, and 74377".
function itemNumbers(text) {
  const lists = text.matchAll(/\bitems?:?\s+#?(\d{3,6}(?:\s*(?:[/,&]|and\b)+\s*(?:and\s+)?\d{3,6})*)/gi);
  return [...lists].flatMap((list) => list[1].match(/\d+/g));
}

function discountIn(title) {
  const percent = title.match(/(\d{1,2})% off/i);
  if (percent) return { kind: 'percent_off', value: Number(percent[1]) };
  const off = title.match(/\$(\d[\d,]*(?:\.\d\d)?) off/i);
  if (off) return { kind: 'amount_off', value: Number(off[1].replace(/,/g, '')) };
  const price = title.match(/\$(\d[\d,]*(?:\.\d\d)?)$/);
  if (price) return { kind: 'fixed_price', value: Number(price[1].replace(/,/g, '')) };
  const cents = title.match(/(?:^|\s)(\d{1,2})¢$/);
  return cents ? { kind: 'fixed_price', value: Number(cents[1]) / 100 } : null;
}

// A store link in the coupon's own text may lead to its list of qualifying items.
function itemsPage(html) {
  for (const [, href] of html.replace(/<!--[\s\S]*?-->/g, '').matchAll(/<a\b[^>]*\bhref="([^"]+)"/g)) {
    const url = URL.parse(decode(href), 'https://go.harborfreight.com');
    if (!url || !/^(www|go)\.harborfreight\.com$/.test(url.hostname)) continue;
    if (/^\/((join)?itc|sku\/.*|customer-support\/.*)?\/?$/.test(url.pathname)) continue;
    [...url.searchParams.keys()].filter((key) => /^(utm_|cid$|event_id$)/.test(key)).forEach((key) => url.searchParams.delete(key));
    return url.href;
  }
  return null;
}

// "Save 30% Off All Items $10 and Under" covers the whole store up to a price.
function priceCap(title) {
  const cap = title.match(/\boff all items \$(\d[\d,]*(?:\.\d\d)?) (?:and|or) (?:under|less)\W*$/i);
  return cap && Number(cap[1].replace(/,/g, ''));
}

// "15% Off Any Single Item" covers the whole store too, for one item at a time.
const coversEverything = (title) => priceCap(title) !== null || /\boff any single item\W*$/i.test(title);

// The store sometimes adds another product's item numbers: a floor jack's coupon
// also named three work lights. Those tags share no word with the coupon's title.
const wordsIn = (text) => new Set((text.toLowerCase().match(/[a-z]{3,}/g) ?? []).map((word) => word.replace(/s$/, '')));
function strayItems(footer, title) {
  const wanted = wordsIn(title);
  const tags = [...footer.matchAll(/<a\b[^>]*\/sku\/(\d+)\/[^>]*>([\s\S]*?)<\/a>/g)]
    .map(([, sku, name]) => ({ sku, fits: [...wordsIn(textOf(name).replace(/-\s*item \d+.*$/i, ''))].some((word) => wanted.has(word)) }));
  return tags.some((tag) => tag.fits) ? tags.filter((tag) => !tag.fits).map((tag) => tag.sku) : [];
}

// The same file is on the coupon site itself, which robots.txt covers.
function picturePath(article) {
  const image = pick(article, /<img[^>]*\bsrc="([^"]+)"[^>]*itemprop="image"/);
  return image?.match(/\/wp-content\/uploads\/[\w./-]+\.png/)?.[0] ?? null;
}

const normalTitle = (title) => title.toLowerCase().replace(/[^a-z0-9%$]+/g, ' ').trim();

export function readCoupon(html, url, today, groupDeals = [], names = { brands: [], categories: [] }) {
  const article = pick(html, /(<article[\s\S]*?<\/article>)/);
  const heading = article && pick(article, /<h1[^>]*>([\s\S]*?)<\/h1>/);
  if (!heading) return { problem: 'the page layout was not recognised' };
  const fullTitle = textOf(heading);
  const discount = discountIn(fullTitle);
  if (!discount) return { problem: `no price or percentage in "${fullTitle}"` };
  const title = discount.kind === 'fixed_price' ? fullTitle.replace(/\s+(?:for\s+)?\S+$/, '') : fullTitle;

  const expires = textOf(article).match(/Exp\.\s*(\d{1,2})\/(\d{1,2})\/(\d{4})/);
  const ends_on = expires && isoDate(expires[1], expires[2], expires[3]);
  if (!ends_on) return { problem: 'no expiry date' };

  const body = textOf(pick(article, /<div class="entry-content"[^>]*>([\s\S]*?)<\/div>/) ?? '');
  const alt = decode(pick(article, /<img[^>]*\balt="([^"]*)"[^>]*itemprop="image"/) ?? '');
  const footer = pick(article, /<footer class="entry-meta">([\s\S]*?)<\/footer>/) ?? '';

  // Tags name every item number, but on a group deal they are unrelated. So
  // they count only when the coupon's own words name an item.
  const named = itemNumbers(`${body} ${alt}`);
  const everything = !named.length && coversEverything(title);
  let applies_to;
  let needs_review = [];
  let excludes = [];
  let scope = 'listed';
  let items_page = null;
  let note = null;
  if (named.length) {
    const tagged = [...footer.matchAll(/\/sku\/(\d+)\//g)].map((m) => m[1]);
    const inText = itemNumbers(body);
    const stray = strayItems(footer, title).filter((sku) => !inText.includes(sku));
    applies_to = [{ skus: [...new Set([...named, ...itemNumbers(textOf(footer)), ...tagged])].filter((sku) => !stray.includes(sku)) }];
    if (stray.length) needs_review = [`Left out ${stray.join(', ')}: the coupon page lists them, but they are a different product.`];
  } else if (everything) {
    // The coupon itself says what it covers, so nothing here is a guess.
    applies_to = [{ all: true }];
    scope = null;
  } else {
    const group = groupDeals.find((g) => normalTitle(g.title) === normalTitle(title));
    items_page = itemsPage(article.replace(footer, ''));
    if (group) {
      ({ applies_to, needs_review, scope, excludes = [] } = group);
      if (items_page && scope !== 'captured') note = `"${title}" now links to ${items_page}, which may list its items`;
      items_page = group.items_page ?? items_page;
    } else {
      const where = items_page ? ` It links to ${items_page}, which may list them.` : '';
      const rule = inferRule(title, names);
      if (!rule) return { problem: `"${title}" names no item numbers, so its products must be chosen by hand.${where}` };
      ({ applies_to, excludes } = rule);
      scope = 'inferred';
      note = `"${title}" names no item numbers, so its rule is a guess: ${JSON.stringify(applies_to)}.${where}`;
      needs_review = [note];
    }
  }

  const start = body.match(/\bValid (\d{1,2})\/(\d{1,2})\/(\d\d(?:\d\d)?) (?:only|through|and)\b/i);
  const code = textOf(article).match(/\bCode (\d+)/)?.[1] ?? null;
  const usesCode = code !== null && !/^10+$/.test(code); // 100000000 means no code
  const members = /\bcategory-itc\b/.test(article) || /Inside Track Club members can/i.test(`${body} ${alt}`);
  const says = (pattern) => pattern.test(body);
  let channel = 'in_store_and_online';
  if (says(/in-store only|valid in-store while/i)) channel = 'in_store';
  else if (says(/online only/i)) channel = 'online';
  else if (says(/valid in-store and online/i)) channel = 'in_store_and_online';
  // Coupons with a code print "in-store only" and "limit 4" on the picture only.
  else if (usesCode) channel = null;
  const terms = pick(body, /\*\s*(Limit \d+\b[\s\S]* Valid [\s\S]*)/i) ?? pick(body, /((?:Valid in-store|Valid online)[\s\S]*)/i);

  return {
    deal: {
      id: new URL(url).pathname.split('/').filter(Boolean).pop(),
      title,
      type: members ? 'itc' : usesCode ? 'coupon' : 'sale',
      audience: members ? 'itc_members' : 'everyone',
      discount,
      starts_on: start && isoDate(start[1], start[2], start[3]),
      ends_on,
      code: usesCode ? code : null,
      channel,
      applies_to,
      excludes,
      limits: {
        min_item_price: null, max_item_price: everything ? priceCap(title) : null, min_subtotal: null,
        text: terms ?? (usesCode ? 'See coupon for limits.' : null),
      },
      source_url: url,
      checked_on: today,
      // Items nobody has confirmed stay a guess, which the label says.
      confidence: scope === null || ['listed', 'captured', 'approved'].includes(scope) ? 'verified' : 'guess',
      needs_review,
      ...(scope && { scope }),
      ...(items_page && { items_page }),
    },
    note,
    picture: picturePath(article),
  };
}
