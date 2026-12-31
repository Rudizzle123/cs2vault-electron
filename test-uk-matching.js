/* Which purchases each sale is matched to, run on the real functions from src/app.js:
 * UK same-day, 30-day and average-cost rules, real holding dates for other countries,
 * and that selling never loses or invents cost.
 * Run: node test-uk-matching.js */
const fs = require('fs'), path = require('path');
const lines = fs.readFileSync(path.join(__dirname, 'src/app.js'), 'utf8').split(/\r?\n/);   // Windows checkouts have \r\n
const fn = n => { const i = lines.findIndex(l => l.startsWith('function ' + n + '(')); if (i < 0) throw new Error('not found: ' + n);
  if (/\}$/.test(lines[i]) && lines[i].split('{').length === lines[i].split('}').length) return lines[i];
  const j = lines.indexOf('}', i); if (j < 0) throw new Error('no end: ' + n); return lines.slice(i, j + 1).join('\n'); };
let holdings = [], skins = [], tradeHistory = [], _m = 'pooling', _j = 'UK', _n = 0;
const uid = () => 'u' + (++_n), getCostBasisMethod = () => _m, getTaxJurisdiction = () => _j;
eval(['makeLot', 'ensureLots', 'consumeLotsInPlace', 'takeFromHolding', 'lotPaid', 'splitAcq', 'recalcHoldingFromLots', '_itemKey', '_matchItemTimeline',
  '_disposalResult', '_matchUK', 'recomputeCGTGains', '_disposalAcqDate', 'isoDate', 'dailyCasePrices'].map(fn).join('\n') + '\nconst CASE_HISTORY_DAYS = 100;' + '\nObject.assign(globalThis,{splitAcq,isoDate,dailyCasePrices,_disposalAcqDate,recomputeCGTGains,takeFromHolding,makeLot,recalcHoldingFromLots})');
let pass = 0, fail = 0;
const check = (name, got, want) => { const ok = typeof want === 'number' ? Math.abs(got - want) < 1e-4 : got === want; console.log((ok ? 'PASS' : 'FAIL') + '  ' + name + '  (got ' + got + ', want ' + want + ')'); ok ? pass++ : fail++; };

const reset = (j, m) => { holdings = []; skins = []; tradeHistory = []; _j = j || 'UK'; _m = m || 'pooling'; };
const buy = (qty, price, date, name) => { name = name || 'AK'; let h = holdings.find(x => x.name === name);
  if (!h) { h = { id: uid(), name, type: 'skin', qty: 0, buyPrice: 0, lots: [] }; holdings.push(h); }
  h.lots.push(makeLot(qty, price, date)); recalcHoldingFromLots(h); };
const sell = (qty, price, date, old, name) => { name = name || 'AK'; const h = holdings.find(x => x.name === name), s = takeFromHolding(h, qty);
  const t = { id: uid(), name, type: 'skin', qty, buyPrice: s.buyPrice, sellPrice: price, gross: qty * price, feeAmount: 0, feePercent: 0, sellDate: date };
  if (!old) t.acq = s.acq; else h.lots.forEach(l => { delete l.paid; });   // as older versions left it
  tradeHistory.push(t); if (h.qty <= 0) holdings = holdings.filter(x => x !== h); return t; };
const gain = t => recomputeCGTGains(_m)[t.id].gain;

console.log('\n=== UK 30-day rule ===');
let a, b;
reset(); buy(1, 1000, '2026-01-01'); a = sell(1, 400, '2026-12-01'); buy(1, 410, '2026-12-10');
check('rebought after 9 days: only £10 is a loss now', gain(a), -10);
b = sell(1, 500, '2027-02-20');
check('first sale stays at £10 once the rebuy is sold too', gain(a), -10);
check('the rest of the loss comes with the second sale', gain(b), -500);
reset(); buy(1, 1000, '2026-01-01'); a = sell(1, 400, '2026-12-01'); buy(1, 410, '2026-12-31');
check('day 30 still counts', gain(a), -10);
reset(); buy(1, 1000, '2026-01-01'); a = sell(1, 400, '2026-12-01'); buy(1, 410, '2027-01-01');
check('day 31 does not', gain(a), -600);
reset(); buy(10, 100, '2026-01-01'); a = sell(10, 40, '2026-12-01'); buy(4, 50, '2026-12-05');
check('part rebought: 4 at the new cost, 6 at the old', gain(a), 400 - 4 * 50 - 6 * 100);
reset(); buy(1, 1000, '2026-01-01'); a = sell(1, 400, '2026-12-01', true); buy(1, 410, '2026-12-10');
check('sales recorded before v3.22.0 are caught too', gain(a), -10);
reset(); buy(1, 1000, '2026-01-01'); a = sell(1, 400, '2026-12-01'); skins = [{ id: 's', name: 'AK', type: 'skin', qty: 1, buyPrice: 410, buyDate: '2026-12-10' }];
check('bought back as a play skin', gain(a), -10);
skins[0].buyDate = '';
check('play skin with no date is not guessed at', gain(a), -600);
reset(); buy(1, 1000, '2026-01-01'); a = sell(1, 400, '2026-12-01');
b = { id: 'ps', name: 'AK', type: 'skin', qty: 1, buyPrice: 50, gross: 70, feeAmount: 0, sellDate: '2026-12-15', acq: [{ qty: 1, unitCost: 50, date: '', own: true }] }; tradeHistory.push(b);
check('selling an undated play skin uses its own cost', gain(b), 20); check('and leaves other sales alone', gain(a), -600);
reset(); buy(1, 1000, '2026-01-01'); a = sell(1, 400, '2026-12-01'); buy(1, 410, '2026-12-10', 'M4');
check('a different item does not count', gain(a), -600);
reset(); buy(2, 100, '2026-01-01'); a = sell(1, 50, '2026-12-01'); b = sell(1, 50, '2026-12-02'); buy(1, 60, '2026-12-10');
check('one rebuy goes to the earliest sale', gain(a), -10); check('and not the later one', gain(b), -50);
reset(); buy(1, 100, '2026-01-01'); a = sell(1, 50, '2026-12-01'); buy(1, 60, '2026-12-10'); b = sell(1, 70, '2026-12-10');
check('same-day beats the 30-day rule', gain(b), 10); check('so the earlier sale keeps its loss', gain(a), -50);

console.log('\n=== UK average cost ===');
reset(); buy(10, 1, '2026-01-01'); buy(10, 3, '2026-02-01'); a = sell(5, 4, '2026-06-01');
check('average of what was held', gain(a), 10);
buy(10, 9, '2026-10-01'); b = sell(5, 4, '2026-12-01');
check('later purchases change later sales', gain(b), 20 - 5 * (30 + 90) / 25);
check('but not earlier ones', gain(a), 10);
reset(); buy(10, 1, '2026-01-01'); buy(5, 2, '2026-06-01'); a = sell(5, 3, '2026-06-01');
check('same day as a purchase uses that purchase', gain(a), 5);
reset(); buy(1, 100, '2026-12-05'); a = sell(1, 80, '2026-12-01');
check('sale dated before its own purchase still uses it', gain(a), -20);
reset(); buy(10, 5, ''); a = sell(4, 6, ''); check('no dates at all', gain(a), 4);

console.log('\n=== Nothing lost, nothing invented (3,000 random histories, half with old sales) ===');
let seed = 7; const rnd = n => { seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) % n; };
const day = n => new Date(Date.UTC(2026, 0, 1 + n)).toISOString().slice(0, 10);
[['UK', 'pooling'], ['CA', 'pooling'], ['US', 'fifo'], ['US', 'specific']].forEach(([j, m]) => {
  let bad = 0;
  for (let k = 0; k < 750; k++) {
    reset(j, m); let d = 0, put = 0; const oldUntil = k % 2 ? 4 : 0;
    for (let i = 0; i < 9; i++) { d += rnd(25); const h = holdings[0];
      if (!h || rnd(2)) { const q = 1 + rnd(9), p = 1 + rnd(50); buy(q, p, day(d)); put += q * p; } else sell(1 + rnd(h.qty), 5, day(d), i < oldUntil); }
    if (holdings[0]) sell(holdings[0].qty, 5, day(d + 1));
    const r = recomputeCGTGains(m); const cost = tradeHistory.reduce((s, t) => s + r[t.id].costBasis, 0);
    if (Math.abs(cost - put) > 0.01) bad++;
  }
  check(j + ' ' + m + ': total cost of all sales = total paid', bad, 0);
});

console.log('\n=== Holding dates for other countries ===');
reset('US', 'fifo'); buy(1, 10, '2025-01-01'); a = sell(1, 20, '2026-06-01');
check('US: held since the real purchase date', _disposalAcqDate(recomputeCGTGains('fifo')[a.id]), '2025-01-01');
reset('US', 'fifo'); buy(1, 10, '2025-01-01'); buy(1, 10, '2026-05-01'); a = sell(2, 20, '2026-06-01');
check('two purchases: the later date', _disposalAcqDate(recomputeCGTGains('fifo')[a.id]), '2026-05-01');
reset('US', 'fifo'); buy(1, 10, '2025-01-01'); a = sell(1, 20, '2026-06-01', true);
check('old sale: date not known', _disposalAcqDate(recomputeCGTGains('fifo')[a.id]), null);
reset('US', 'fifo'); buy(10, 1, '2026-01-01'); buy(10, 2, '2026-02-01'); a = sell(5, 5, '2026-03-01'); b = sell(10, 5, '2026-04-01');
check('FIFO: first sale at the first price', gain(a), 20); check('FIFO: second spans both', gain(b), 50 - 15);

console.log('\n=== Helpers ===');
check('splitAcq keeps every unit', JSON.stringify(splitAcq([{ qty: 3, unitCost: 1 }, { qty: 2, unitCost: 2 }], [4, 1]).map(x => x.map(y => y.qty))), '[[3,1],[1]]');
check('UK date from Excel', isoDate('05/03/2026'), '2026-03-05'); check('normal date', isoDate('2026-03-05'), '2026-03-05'); check('nonsense date', isoDate('31/02/2026'), '');
const T = Date.UTC(2026, 11, 31) / 1000;
check('hourly case prices become one a day, by sales', JSON.stringify(dailyCasePrices([{ time: T, price_median: 1, purchases: 1 }, { time: T + 3600, price_median: 2, purchases: 3 }, { time: T - 86400, price_median: 5, purchases: 2 }, { time: 1, price_median: 9, purchases: 9 }], T * 1000)), '[["2026-12-30",5,2],["2026-12-31",1.75,4]]');
console.log('\n--- ' + pass + ' passed, ' + fail + ' failed ---');
process.exit(fail ? 1 : 0);
