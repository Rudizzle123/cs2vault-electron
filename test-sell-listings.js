/* Offline tests for src/sell-listings.js. Run: node test-sell-listings.js */
const S = require('./src/sell-listings.js');
let pass = 0, fail = 0;
function check(name, got, want) {
  const ok = typeof want === 'number' ? Math.abs(got - want) < 1e-9 : got === want;
  console.log((ok ? 'PASS' : 'FAIL') + '  ' + name + '  (got ' + got + ', want ' + want + ')');
  ok ? pass++ : fail++;
}
// Steam: buyer price -> seller gets
[[0.03, 0.01], [0.04, 0.02], [0.10, 0.08], [0.47, 0.41], [0.49, 0.43], [1.15, 1.00], [115, 100]]
  .forEach(([p, n]) => check('Steam ' + p, S.netPerUnit('steam', p, 15), n));
check('Steam below minimum', S.netPerUnit('steam', 0.02, 15), 0);
check('CSFloat 2%', S.netPerUnit('csfloat', 10, 2), 9.8);
check('Custom 5%', S.netPerUnit('custom', 10, 5), 9.5);

// Every penny price: fee is legal, seller never loses out, and net -> price -> net holds
let bad = 0;
for (let c = 3; c <= 200000; c++) {
  const n = Math.round(S.netPerUnit('steam', c / 100, 15) * 100);
  const fee = x => Math.max(1, Math.floor(x / 20)) + Math.max(1, Math.floor(x / 10));
  if (n + fee(n) > c || (n + 1) + fee(n + 1) <= c) bad++;
  if (Math.round(S.netPerUnit('steam', S.priceFromNet('steam', n / 100, 15), 15) * 100) !== n) bad++;
}
check('Steam 0.03 to 2000.00, bad prices', bad, 0);
check('CSFloat price from net', S.priceFromNet('csfloat', 9.8, 2), 10);

const L = { qty: 77, platform: 'steam', feePercent: 15 };
const all = S.planSale(L, [{ qty: 77, price: 0.49 }], 100);
check('Sold all: net', all.net, 33.11); check('Sold all: left', all.left, 0);
const some = S.planSale(L, [{ qty: 50, price: 0.49 }, { qty: 20, price: 0.47 }], 100);
check('Two prices: net', some.net, 29.70); check('Two prices: left', some.left, 7);
check('Two prices: gross less fee is net', some.lines.reduce((a, l) => a + l.gross - l.fee, 0), 29.70);
check('More than listed', S.planSale(L, [{ qty: 50, price: 1 }, { qty: 28, price: 1 }], 100).error, 'Only 77 listed');
check('More than owned', S.planSale(L, [{ qty: 60, price: 1 }], 40).error, 'Only 40 left in Holdings');
check('Part unit', !!S.planSale(L, [{ qty: 1.5, price: 1 }], 100).error, true);
check('Blank price', !!S.planSale(L, [{ qty: 1, price: NaN }], 100).error, true);
check('No lines', !!S.planSale(L, [], 100).error, true);

const ls = [{ id: 'a', holdingId: 'h', qty: 5 }, { id: 'b', holdingId: 'h', qty: 7 }, { id: 'c', holdingId: 'x', qty: 9 }];
check('Listed total', S.listedQty(ls, 'h'), 12);
check('Listed total, editing one', S.listedQty(ls, 'h', 'b'), 5);
console.log('\n' + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
