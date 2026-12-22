// Works out a brand and category rule from a group deal's title, such as
// "SAVE 25% Off All Quinn Ratchets and Sockets". The result is a guess, shown
// as "may apply". Returns null when the title is not clear enough to guess.
const words = (text) => text.toLowerCase().replace(/[®™©'’.]/g, '').replace(/&/g, ' and ').replace(/[^a-z0-9,]+/g, ' ').replace(/,/g, ' , ').trim().split(/\s+/);
const JOINERS = new Set(['and', 'or', ',']);
const VAGUE = new Set(['sets', 'set', 'kits', 'parts', 'accessories', 'tools', 'sae', 'metric']);

function longestAt(list, at, phrases) {
  for (let length = Math.min(8, list.length - at); length > 0; length -= 1) {
    const found = phrases.get(list.slice(at, at + length).join(' '));
    if (found) return { length, found };
  }
  return null;
}

function group(names, phraseOf) {
  const phrases = new Map();
  for (const name of names) {
    const key = words(phraseOf(name)).join(' ');
    phrases.set(key, [...(phrases.get(key) ?? []), name]);
  }
  return phrases;
}

export function inferRule(title, { brands, categories }) {
  // Exceptions and hand-picked selections cannot be worked out from a title.
  if (/exclud|except|select|\bany single\b/i.test(title)) return null;
  const rest = title.replace(/^.*?\boff\b/i, '').replace(/^\s*(all|any)\b/i, '');
  const brandPhrases = group(brands, (brand) => brand);
  const categoryPhrases = group(categories, (path) => path.split('/').pop());

  const list = words(rest);
  const foundBrands = [];
  const other = [];
  for (let i = 0; i < list.length;) {
    const brand = longestAt(list, i, brandPhrases);
    if (brand) foundBrands.push(...brand.found);
    else other.push(list[i]);
    i += brand ? brand.length : 1;
  }

  const foundCategories = [];
  let waiting = 0; // describing words not explained by a category yet
  for (let i = 0; i < other.length;) {
    const hit = longestAt(other, i, categoryPhrases);
    const next = hit && other[i + hit.length];
    const phrase = hit && other.slice(i, i + hit.length);
    // A category must end its part of the title: "socket" in "socket trays" is not sockets.
    if (hit && (next === undefined || JOINERS.has(next)) && !phrase.every((w) => VAGUE.has(w))) {
      // "Flare nut wrenches" must not become all wrenches.
      if (waiting && hit.length === 1) return null;
      foundCategories.push(...hit.found);
      waiting = 0;
      i += hit.length;
    } else {
      if (!JOINERS.has(other[i])) waiting += 1;
      i += 1;
    }
  }
  if (waiting || (!foundCategories.length && !foundBrands.length)) return null;
  return [{
    ...(foundBrands.length && { brands: [...new Set(foundBrands)] }),
    ...(foundCategories.length && { categories: [...new Set(foundCategories)] }),
  }];
}
