// How fast things sell on CSFloat, worked out from its last 40 sales of an item.
// No page or storage access, so it can be tested alone.
(function (root) {
  const DAY = 86400000, KEEP_DAYS = 14;

  // One look at a list of sales. rows: [{ at: ms, price }]. The rate counts the gaps from the
  // oldest sale to now, so a quiet spell since the last sale brings it down.
  function measure(rows, now) {
    const r = (rows || []).filter(x => x.at > 0 && x.at <= now + 60000 && x.price > 0).sort((a, b) => a.at - b.at);
    if (!r.length) return { n: 0, perDay: 0, price: null };
    const days = Math.max((now - r[0].at) / DAY, 1 / 24);
    const p = r.map(x => x.price).sort((a, b) => a - b), m = p.length >> 1;
    return { n: r.length, perDay: r.length > 1 ? (r.length - 1) / days : 1 / Math.max(days, 1),
      price: p.length % 2 ? p[m] : (p[m - 1] + p[m]) / 2 };
  }

  // Keep each look for two weeks. A busy item's 40 sales can cover under an hour, so one
  // look can catch a rush or a lull; the average of several is steadier.
  function add(saved, look, now) {
    const seen = ((saved && saved.seen) || []).filter(s => s[0] > now - KEEP_DAYS * DAY);
    seen.push([now, +look.perDay.toFixed(4)]);
    return { checkedAt: now, n: look.n, price: look.price, seen };
  }
  function perDay(saved) {
    const s = (saved && saved.seen) || [];
    return s.length ? s.reduce((a, x) => a + x[1], 0) / s.length : null;
  }

  // Days to sell qty if you make up `share` of all sales. null = nothing selling.
  function daysToSell(qty, rate, share) { return rate > 0 ? qty / (rate * share) : null; }
  function daysText(d) {
    if (d == null) return 'Not selling';
    if (d < 1) return 'Under a day';
    if (d < 60) { const n = Math.round(d); return 'About ' + n + (n === 1 ? ' day' : ' days'); }
    if (d < 730) { const n = Math.round(d / 30.4); return 'About ' + n + ' months'; }
    return 'Over ' + Math.floor(d / 365) + ' years';
  }
  function rateText(r) {
    if (r >= 100) return Math.round(r).toLocaleString('en-GB');
    if (r >= 10) return String(Math.round(r));
    if (r >= 0.95) return r.toFixed(1);
    return r > 0 ? '1 every ' + Math.max(2, Math.round(1 / r)) + ' days' : 'None';
  }

  const api = { measure, add, perDay, daysToSell, daysText, rateText };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.salesSpeed = api;
})(typeof window !== 'undefined' ? window : globalThis);
