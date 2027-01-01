# hf-deal-data

A list of current Harbor Freight coupons and deals in `data/deals.json`, refreshed twice a day. The HF Deal Labels browser extension downloads that file.

Unofficial. Not affiliated with Harbor Freight Tools. Check the price and terms with the store before you rely on a deal.

Needs Node 22 or later. There is nothing to install.

```
npm run update
npm test
```

Each run reads robots.txt and the coupon site's sitemap, which lists the current coupons and when each page last changed. It then reads only new or changed coupon pages, one every 3 seconds. On GitHub, `.github/workflows/update-deals.yml` does this twice a day and saves the result.

| File | Purpose |
|---|---|
| `data/deals.json` | The deals, in deal format version 1 |
| `data/seen.json` | When each coupon page last changed, so it is not read again, and which pictures still need reading |
| `data/regular-prices.json` | Normal prices settled by eye, by deal id: `{ "184733-59482": { "deal": 599.99, "regular": 649.99 } }`. Used only while the deal price is the same. |
| `data/names.json` | The store's brand names and category paths, used to work out rules for group deals |
| `data/extra-deals.json` | Deals the store has announced but not given a coupon page yet, added by hand. Each one leaves by itself after its last day, or when a coupon page with the same brand, discount and last day appears. |
| `data/group-deals.json` | Hand-picked items for deals that name no item numbers, found by title. They apply again if the same deal returns. |

New fixed-price deals also get `regular_price`, the store's normal price, when it is clear. `src/read-badges.py` reads the red "25% OFF" badge on the coupon picture, and `src/regular-price.js` works out the price. If the badge is clear but more than one price fits, the deal gets `percent_off` instead, the percent on the badge. If the badge can't be read, it gets neither. In both cases each run lists the deal under "Needs a look". A picture that didn't download is tried again in the next run.

## Know before relying on it

- **Purchase limits, and "in-store only" on coupons with a code, are printed only on the coupon picture.** New coupons say "May be in-store only" and "See coupon for limits" instead of guessing.
- **A new group deal names no items.** If its title clearly names a brand or category, it gets a rule marked `inferred`, which shows as "may apply". If not, it is left out. Either way each run lists it under "Needs a look", with any store link that may lead to the qualifying items.
- **A deal on "All Items $10 and Under"** (any price) covers the whole store up to that price and is published without help. So is one on "Any Single Item".
- **To settle a group deal,** add its title, `applies_to`, `needs_review` and `scope` (`captured` with `items_page`, or `approved`) to `group-deals.json`, delete its entry from `seen.json`, and run again.
- **The site sometimes serves an old copy of its list.** A current deal missing from the list is dropped only when its own page is gone too.
- **If the site refuses a page partway,** it stops asking, saves what it read, and continues in the next run.
- **It stops without changing anything** if the site refuses the coupon list, robots.txt stops allowing the pages, more than half the current deals vanish at once, or many pages cannot be read.
- Sales and clearance listed only on www.harborfreight.com are not covered.
