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
