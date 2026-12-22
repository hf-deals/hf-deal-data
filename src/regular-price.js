// Works out a normal price from a deal price and the badge on its picture.
// Returns null unless exactly one likely price fits, because a wrong normal
// price would make the deal look better or worse than it is.
export function regularPrice(dealPrice, badge) {
  const [, dollars, percent] = badge?.match(/^(?:\$(\d+)|(\d+)%)$/) ?? [];
  const deal = Math.round(dealPrice * 100);
  if (dollars) return (deal + Number(dollars) * 100) / 100;
  if (!percent) return null;
  // The badge drops the decimals: 25% can mean anything from 25.0 to 25.99.
  const fits = [];
  for (let price = 99; price <= deal * 20; price += 100) {
    if (price > deal && Math.floor((100 * (price - deal)) / price + 1e-9) === Number(percent)) fits.push(price);
  }
  return fits.length === 1 ? fits[0] / 100 : null;
}

// Adds the prices to the deals and notes in "seen" what is settled. Returns the
// pages whose price stays unclear. Pictures without an entry wait for next time.
export function addPrices(deals, seen, badges) {
  const unclear = [];
  for (const deal of deals) {
    const page = seen[deal.source_url];
    if (!(deal.id in badges) || !page || deal.discount.kind !== 'fixed_price') continue;
    delete page.picture;
    const price = regularPrice(deal.discount.value, badges[deal.id]);
    if (price !== null) {
      deal.regular_price = price;
      continue;
    }
    // The badge was clear but several prices fit: keep the percent on its own.
    const percent = badges[deal.id]?.match(/^(\d+)%$/);
    if (percent) deal.percent_off = Number(percent[1]);
    page.price_unclear = true;
    unclear.push(deal.source_url);
  }
  return unclear;
}
