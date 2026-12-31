// Pattern template prices: reading the numbers typed in, choosing which listing counts,
// and the line shown under the item. No page or storage access, so it can be tested alone.
(function (root) {
  // "555, 352 873" -> [555, 352, 873]. Returns null if anything typed isn't 0 to 1000.
  function parseSeeds(text) {
    const parts = String(text || '').split(/[^0-9.-]+/).filter(Boolean);
    const seeds = parts.map(Number);
    if (seeds.some(n => !Number.isInteger(n) || n < 0 || n > 1000)) return null;
    return [...new Set(seeds)];
  }

  // Cheapest fixed-price listing of one pattern. The pattern is checked on each listing,
  // so if CSFloat ever ignored the filter an ordinary skin couldn't pass as the pattern.
  function cheapest(listings, seed, marketHash) {
    const ok = (listings || []).filter(l => l && l.type !== 'auction' && l.price > 0 && l.item && l.item.paint_seed === seed &&
      (!l.item.market_hash_name || l.item.market_hash_name === marketHash));
    return ok.length ? { seed, cents: Math.min(...ok.map(l => l.price)), count: ok.length } : null;
  }

  // A saved price only counts while its pattern is still one the item is compared with.
  function valid(pattern, saved) {
    return !!(pattern && saved && saved.price > 0 && [pattern.seed, ...(pattern.similar || [])].includes(saved.seed));
  }

  // What to say under the item. Pieces, so the app can format the money and dates.
  function describe(pattern, saved) {
    if (!pattern) return null;
    const checked = !!(saved && saved.checkedAt);
    if (!valid(pattern, saved)) return { state: checked ? 'none' : 'unchecked' };
    return { state: saved.seenAt === saved.checkedAt ? 'listed' : 'last-seen', own: saved.seed === pattern.seed, seed: saved.seed, price: saved.price, count: saved.count, seenAt: saved.seenAt };
  }

  const api = { parseSeeds, cheapest, valid, describe };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.patternPrices = api;
})(typeof window !== 'undefined' ? window : globalThis);
