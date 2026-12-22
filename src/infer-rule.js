// Works out a brand and category rule from a group deal's title, such as
// "SAVE 25% Off All Quinn Ratchets and Sockets". The result is a guess, shown
// as "may apply". Returns { applies_to, excludes }, or null when the
// title is not clear enough to guess.
const words = (text) => text.toLowerCase().replace(/[®™©'’.]/g, '').replace(/&/g, ' and ').replace(/[^a-z0-9,]+/g, ' ').replace(/,/g, ' , ').trim().split(/\s+/);
const JOINERS = new Set(['and', 'or', ',']);
const VAGUE = new Set(['sets', 'set', 'kits', 'parts', 'accessories', 'tools', 'sae', 'metric']);

// The store keeps most sockets and ratchets in mixed "socket and ratchet sets",
// so their everyday names cover that category too.
const SHELF = 'hand-tools/sockets-ratchets';
const SETS = `${SHELF}/socket-ratchet-sets`;
const EVERYDAY_NAMES = new Map([
  ['sockets', [`${SHELF}/sockets`, SETS]],
  ['socket sets', [`${SHELF}/sockets`, SETS]],
  ['ratchets', [`${SHELF}/ratchets`, SETS]],
  ['ratchet sets', [`${SHELF}/ratchets`, SETS]],
]);

// The store also lists some mixed sets with wrenches and pliers, such as the
// 428-piece 73112, under socket and ratchet sets. A socket deal must not cover them.
const MIXED_SETS = [{ categories: ['hand-tools/tool-sets/tool-kits'] }, { skus: ['73112'] }];
const SOCKET_SHELVES = [`${SHELF}/ratchets`, `${SHELF}/sockets`, SETS];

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
  for (const [name, paths] of EVERYDAY_NAMES) {
    const known = paths.filter((path) => categories.includes(path));
    if (known.length) categoryPhrases.set(name, known);
  }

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
      // "Flare nut wrenches" must not become all wrenches, nor "impact socket
      // sets" all sockets.
      if (waiting && (hit.length === 1 || EVERYDAY_NAMES.has(phrase.join(' ')))) return null;
      foundCategories.push(...hit.found);
      waiting = 0;
      i += hit.length;
    } else {
      if (!JOINERS.has(other[i])) waiting += 1;
      i += 1;
    }
  }
  if (waiting || (!foundCategories.length && !foundBrands.length)) return null;
  const applies_to = [{
    ...(foundBrands.length && { brands: [...new Set(foundBrands)] }),
    ...(foundCategories.length && { categories: [...new Set(foundCategories)] }),
  }];
  const coversSockets = foundCategories.some((path) => SOCKET_SHELVES.includes(path));
  return { applies_to, excludes: coversSockets ? MIXED_SETS : [] };
}
