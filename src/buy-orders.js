/**
 * buy-orders.js
 * Maths for the Buying half of the Orders tab. No DOM, no storage:
 * window.buyOrders in the app, require() in test-buy-orders.js.
 *
 * An order is { id, name, marketHash, type, qty, filled, price, currency, date }.
 * `qty` is what was ordered, `price` is the most you will pay each.
 */
(function (root) {
  const left = o => o.qty - (o.filled || 0);

  // Work in whole pennies so 32 x 2.94 can't come out as 94.07999
  const total = (qty, price) => Math.round(qty * price * 1e6) / 1e6;

  // Returns an error message, or null. `filled` is what has already come in.
  function checkOrder(name, qty, price, filled) {
    if (!name) return 'Pick an item';
    if (!(price > 0)) return 'Enter a price';
    if (!Number.isInteger(qty) || qty <= 0) return 'Enter a whole number for quantity';
    if (qty <= filled) return filled + ' already filled, so the quantity must be more than that';
    return null;
  }

  // Turn "10 at 2.94, 2 at 2.90" into purchases.
  // Returns { error } or { qty, left, cost, lines: [{ qty, price }] }.
  function planFill(order, fills) {
    if (!fills.length) return { error: 'Add at least one line' };
    let qty = 0, cost = 0;
    for (const f of fills) {
      if (!Number.isInteger(f.qty) || f.qty <= 0) return { error: 'Enter a whole number for quantity' };
      if (!(f.price > 0)) return { error: 'Enter a price' };
      if (f.price > order.price + 1e-9) return { error: 'An order never fills above its price. Edit the order if you raised it' };
      qty += f.qty; cost += total(f.qty, f.price);
    }
    if (qty > left(order)) return { error: 'Only ' + left(order) + ' left on this order' };
    return { qty, left: left(order) - qty, cost, lines: fills.map(f => ({ qty: f.qty, price: f.price })) };
  }

  // Holdings of the same item, the best one to add to first. Bridge skins come last:
  // they are bought to be sold on, so an order should not join one unless asked.
  function matches(order, holdings) {
    const same = (a, b) => (a || '').trim().toLowerCase() === (b || '').trim().toLowerCase();
    const key = order.marketHash || order.name;
    return holdings
      .filter(h => same(h.marketHash || h.name, key))
      .sort((a, b) => (a.steamFunded ? 1 : 0) - (b.steamFunded ? 1 : 0));
  }

  const api = { left, total, checkOrder, planFill, matches };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.buyOrders = api;
})(typeof window !== 'undefined' ? window : globalThis);
