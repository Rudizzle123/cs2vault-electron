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

  // Add newly fetched CSFloat sales to the ones already kept, each counted once.
  // opts for charms: field (where the pattern number is), keep(pattern) and days.
  const KEEP_DAYS = 730, KEEP_MAX = 5000;
  function addSales(saved, fetched, rate, marketHash, now, opts) {
    const o = { field: 'paint_seed', keep: () => true, days: KEEP_DAYS, ...opts };
    const sales = new Map(((saved && saved.sales) || []).map(s => [s[0], s]));
    const days = [];
    (fetched || []).forEach(l => {
      if (!l || !l.id || !(l.price > 0) || !l.item || l.item[o.field] == null) return;
      if (l.item.market_hash_name && l.item.market_hash_name !== marketHash) return;
      const day = String(l.sold_at || l.created_at || '').slice(0, 10);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return;
      days.push(day);
      if (!sales.has(l.id) && o.keep(l.item[o.field])) sales.set(l.id, [l.id, l.item[o.field], +(l.price / 100 * rate).toFixed(2), day]);
    });
    const oldest = new Date(now - o.days * 86400000).toISOString().slice(0, 10);
    const kept = [...sales.values()].filter(s => s[3] >= oldest).sort((a, b) => a[3] < b[3] ? 1 : a[3] > b[3] ? -1 : 0).slice(0, KEEP_MAX);
    const today = new Date(now).toISOString().slice(0, 10);
    const since = [saved && saved.since, ...days].filter(Boolean).sort()[0] || today;
    const cut = kept.length === KEEP_MAX ? kept[KEEP_MAX - 1][3] : oldest;   // full: only as far back as what's left
    return { since: since < cut ? cut : since, checkedAt: now, sales: kept };
  }

  // Average sold price of the item's own pattern, or of the similar ones if it has no sales yet.
  function average(pattern, saved) {
    if (!pattern || !saved) return null;
    const of = seeds => (saved.sales || []).filter(s => seeds.includes(s[1])).map(s => s[2]);
    const own = of([pattern.seed]), prices = own.length ? own : of(pattern.similar || []);
    return prices.length ? { own: own.length > 0, price: prices.reduce((a, b) => a + b, 0) / prices.length, count: prices.length, since: saved.since } : null;
  }

  // Typical sold price for a range of charm patterns. The middle one, because a few very low
  // numbers go for many times the rest and would drag an average up.
  function typical(range, saved) {
    if (!range || !saved) return null;
    const p = (saved.sales || []).filter(s => s[1] >= range.min && s[1] < range.max).map(s => s[2]).sort((a, b) => a - b);
    if (!p.length) return null;
    const m = p.length >> 1;
    return { price: p.length % 2 ? p[m] : (p[m - 1] + p[m]) / 2, count: p.length, since: saved.since };
  }

  const api = { parseSeeds, cheapest, valid, describe, addSales, average, typical };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.patternPrices = api;
})(typeof window !== 'undefined' ? window : globalThis);
