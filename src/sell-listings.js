/**
 * sell-listings.js
 * Fee and sale maths for the Selling tab and the Sell box. No DOM, no storage:
 * window.sellListings in the app, require() in test-sell-listings.js.
 *
 * Steam adds its fee ON TOP of what the seller gets: 5% + 10%, each rounded down
 * to a whole penny with a 1p minimum, per item sold. So a 0.49 sale pays 0.43,
 * not 0.49 less 15%.
 */
(function (root) {
  const isWhole = c => Math.abs(c - Math.round(c)) < 1e-6;

  function steamFeeCents(sellerCents) {
    return Math.max(1, Math.floor(sellerCents / 20)) + Math.max(1, Math.floor(sellerCents / 10));
  }

  // Most the seller can receive when the buyer pays `buyerCents`.
  function steamSellerCents(buyerCents) {
    if (buyerCents < 3) return 0;
    let s = Math.floor(buyerCents / 1.15) + 2;
    while (s + steamFeeCents(s) > buyerCents) s--;
    return s;
  }

  // What the seller gets for one item sold at `price`.
  // Part-penny prices only come from averages, so those use the plain ratio.
  function netPerUnit(platform, price, feePercent) {
    if (!(price > 0)) return 0;
    if (platform !== 'steam') return price * (1 - feePercent / 100);
    const c = price * 100;
    if (isWhole(c)) return steamSellerCents(Math.round(c)) / 100;
    return Math.max(0, Math.min(price / 1.15, price - 0.02));
  }

  // The reverse: the price one item sold at, from what the seller got for it.
  function priceFromNet(platform, net, feePercent) {
    if (!(net > 0)) return 0;
    if (platform !== 'steam') return net / (1 - feePercent / 100);
    const c = net * 100;
    if (isWhole(c)) return (Math.round(c) + steamFeeCents(Math.round(c))) / 100;
    return Math.max(net * 1.15, net + 0.02);
  }

  function checkLine(platform, qty, price) {
    if (!Number.isInteger(qty) || qty <= 0) return 'Enter a whole number for quantity';
    if (!(price > 0)) return 'Enter a price';
    if (platform === 'steam' && price < 0.03) return 'The lowest Steam price is 0.03';
    return null;
  }

  // Turn "50 at 0.49, 20 at 0.47" into figures for the trade records.
  // Returns { error } or { qty, left, net, lines: [{ qty, price, gross, net, fee }] }.
  function planSale(listing, fills, ownedQty) {
    if (!fills.length) return { error: 'Add at least one line' };
    const lines = [];
    let qty = 0, net = 0;
    for (const f of fills) {
      const error = checkLine(listing.platform, f.qty, f.price);
      if (error) return { error };
      const lineGross = f.qty * f.price;
      const lineNet = f.qty * netPerUnit(listing.platform, f.price, listing.feePercent);
      lines.push({ qty: f.qty, price: f.price, gross: lineGross, net: lineNet, fee: lineGross - lineNet });
      qty += f.qty; net += lineNet;
    }
    if (qty > listing.qty) return { error: 'Only ' + listing.qty + ' listed' };
    if (qty > ownedQty) return { error: 'Only ' + ownedQty + ' left in Holdings' };
    return { qty, left: listing.qty - qty, net, lines };
  }

  // Units listed per holding, optionally leaving one listing out (when editing it).
  function listedQty(listings, holdingId, exceptId) {
    return listings.reduce((a, l) => a + (l.holdingId === holdingId && l.id !== exceptId ? l.qty : 0), 0);
  }

  const api = { netPerUnit, priceFromNet, checkLine, planSale, listedQty };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.sellListings = api;
})(typeof window !== 'undefined' ? window : globalThis);
