/* Offline tests for src/buy-orders.js. Run: node test-buy-orders.js */
const B = require('./src/buy-orders.js');
let pass = 0, fail = 0;
function check(name, got, want) {
  const ok = typeof want === 'number' ? Math.abs(got - want) < 1e-9 : got === want;
  console.log((ok ? 'PASS' : 'FAIL') + '  ' + name + '  (got ' + got + ', want ' + want + ')');
  ok ? pass++ : fail++;
}
const O = { qty: 44, filled: 0, price: 2.94, marketHash: 'SG 553 | Berry Gel Coat (Factory New)', name: 'SG 553' };
check('Order total', B.total(44, 2.94), 129.36);
check('Left, old record with no filled count', B.left({ qty: 5 }), 5);

const some = B.planFill(O, [{ qty: 12, price: 2.94 }]);
check('Part fill: left', some.left, 32); check('Part fill: cost', some.cost, 35.28);
const two = B.planFill(O, [{ qty: 10, price: 2.94 }, { qty: 2, price: 2.90 }]);
check('Two prices: quantity', two.qty, 12); check('Two prices: cost', two.cost, 35.2); check('Two prices: lines', two.lines.length, 2);
const part = { ...O, filled: 12 };
check('Rest fills: left', B.planFill(part, [{ qty: 32, price: 2.94 }]).left, 0);
check('More than is left', B.planFill(part, [{ qty: 33, price: 2.94 }]).error, 'Only 32 left on this order');
check('More than is left over two lines', !!B.planFill(part, [{ qty: 20, price: 2.94 }, { qty: 13, price: 2.9 }]).error, true);
check('Above the order price', !!B.planFill(O, [{ qty: 1, price: 2.95 }]).error, true);
check('Part unit', !!B.planFill(O, [{ qty: 1.5, price: 2 }]).error, true);
check('Zero', !!B.planFill(O, [{ qty: 0, price: 2 }]).error, true);
check('Blank price', !!B.planFill(O, [{ qty: 1, price: NaN }]).error, true);
check('No lines', !!B.planFill(O, []).error, true);

check('Good order', B.checkOrder('x', 44, 2.94, 0), null);
check('No item', B.checkOrder('', 44, 2.94, 0), 'Pick an item');
check('Cut to what has filled', !!B.checkOrder('x', 12, 2.94, 12), true);
check('Cut to one more than filled', B.checkOrder('x', 13, 2.94, 12), null);

const H = [
  { id: 'other', name: 'SG 553 | Berry Gel Coat (Minimal Wear)' },
  { id: 'bridge', marketHash: O.marketHash, steamFunded: true },
  { id: 'mine', marketHash: O.marketHash.toUpperCase() },
  { id: 'named', name: O.marketHash },
];
check('Same item only, bridge last', B.matches(O, H).map(h => h.id).join(), 'mine,named,bridge');
check('No market name: uses the name', B.matches({ name: 'recoil case' }, [{ id: 'r', name: 'Recoil Case' }]).length, 1);

console.log('\n' + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
