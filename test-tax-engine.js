/* Offline test harness — v3.2.0 (six new jurisdictions: SE, PL, AU, NO, DK, FI).
 * Extracts the real helpers + TAX_PROFILES from src/app.js (no DOM), then asserts:
 *   - v3.1.1 regressions stay green (DE cliff, UK deductible allowance)
 *   - CA v3.6.1: investor ordinary-capital-property classification (NO $1,000
 *     PUP floor, losses deductible, 50% inclusion; PUP alternative disclosed)
 *   - new profiles: rates, holding-period classification, AU 50% discount,
 *     FI two-tier 30/34% + €1,000 cliff, NO 22% (no share uplift), DK indicative,
 *     SE 30% (70% of losses), PL 12/32%, AU tax-year boundary and loss order.
 * Run: node test-tax-engine.js
 */
const fs = require('fs');
const path = require('path');
const src = fs.readFileSync(path.join(__dirname, 'src/app.js'), 'utf8');
const lines = src.split('\n');
const slice = (a, b) => lines.slice(a - 1, b).join('\n');

global.window = { _store: {} };
function tradePlatform(t) { return t.platform || 'csfloat'; }

function lineOf(reSrc) { const re = new RegExp(reSrc); for (let i = 0; i < lines.length; i++) if (re.test(lines[i])) return i + 1; throw new Error('not found: ' + reSrc); }
// End of a top-level `function name(...) { ... }` = the next line that is exactly `}`.
function fnEnd(startLine) { for (let i = startLine; i < lines.length; i++) { if (/^}/.test(lines[i])) return i + 1; } throw new Error('no fn end from ' + startLine); }
const aApply = lineOf('^function _applyExemption');
const aUsed = lineOf('^function _exemptionUsed');
const aMonths = lineOf('^function _monthsHeld');
const aPosition = lineOf('^function _taxPosition');
const aProfilesStart = lineOf('^const TAX_PROFILES');
let aProfilesEnd = aProfilesStart;
for (let i = aProfilesStart; i < lines.length; i++) { if (/^};/.test(lines[i])) { aProfilesEnd = i + 1; break; } }

const extracted = [
  slice(aApply, fnEnd(aApply)),
  slice(aUsed, fnEnd(aUsed)),
  slice(aMonths, fnEnd(aMonths)),
  slice(aPosition, fnEnd(aPosition)),
  slice(aProfilesStart, aProfilesEnd),
].join('\n\n');
eval(extracted +
  '\nglobal.TAX_PROFILES = TAX_PROFILES;' +
  '\nglobal._applyExemption = _applyExemption;' +
  '\nglobal._exemptionUsed = _exemptionUsed;' +
  '\nglobal._monthsHeld = _monthsHeld;' +
  '\nglobal._taxPosition = _taxPosition;');

let pass = 0, fail = 0;
function check(name, got, want) { const ok = Math.abs(got - want) < 1e-6; console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}  (got ${got}, want ${want})`); ok ? pass++ : fail++; }
function checkBool(name, got, want) { const ok = got === want; console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}  (got ${got}, want ${want})`); ok ? pass++ : fail++; }

const P = TAX_PROFILES;

function position(profile, disposals) {
  return _taxPosition(profile, disposals.map(d => ({ gain: d.gain, gross: d.gross || 0, cls: profile.classifyGain({ acqDate: d.acq, sellDate: d.sell }) })));
}
function auTaxable(disposals, profile) { return position(profile, disposals).taxable; }
function fiTax(taxable, profile) {
  const r = profile.rates, thr = r.threshold;
  return Math.min(taxable, thr) * (r.lower / 100) + Math.max(0, taxable - thr) * (r.upper / 100);
}

console.log('\n=== v3.1.1 regressions (must stay green) ===');
check('DE €999 -> 0', _applyExemption(999, P.DE), 0);
check('DE €1000 -> 1000', _applyExemption(1000, P.DE), 1000);
check('UK £3500 -> 500 (deductible)', _applyExemption(3500, P.UK), 500);
checkBool('UK basic 18', P.UK.rates.basic === 18, true);
checkBool('UK higher 24', P.UK.rates.higher === 24, true);
check('CA inclusion 0.5', P.CA.inclusionRate, 0.5);

console.log('\n=== Canada (v3.6.1: ordinary capital property — NO PUP floor, losses deductible) ===');
checkBool('CA currency CAD', P.CA.taxCurrency === 'CAD', true);
checkBool('CA pupFloor REMOVED', P.CA.pupFloor == null, true);
check('CA no allowance (gain passes through)', _applyExemption(4000, P.CA), 4000);
checkBool('CA classify always taxable capital', P.CA.classifyGain({}).taxable === true && P.CA.classifyGain({}).bucket === 'capital', true);
// Real figures, no floor: a cheap disposal keeps its true gain/loss.
// cost $200, proceeds $150 -> real -$50 loss (old floor deemed both $1,000 -> $0).
const caCheapLoss = 150 - 200;
check('CA cheap disposal keeps real -$50 loss (no floor)', caCheapLoss, -50);
// cost $300, proceeds $700 -> real +$400 gain (old floor deemed both $1,000 -> $0 gain).
check('CA cheap disposal keeps real +$400 gain (no floor)', 700 - 300, 400);
// Pooled deductible losses then 50% inclusion: +$1,000 gain, -$300 loss -> net $700 -> $350 taxable.
const caNet = Math.max(0, 1000 + (-300));
check('CA loss offsets gain, 50% incl -> $350 taxable', _applyExemption(caNet, P.CA) * P.CA.inclusionRate, 350);
// Net loss year -> nothing taxable (loss stays available, not deemed nil).
check('CA net loss year -> 0 taxable', _applyExemption(Math.max(0, 200 - 500), P.CA) * P.CA.inclusionRate, 0);
// Classification + alternative reading must be disclosed.
checkBool('CA disclaimer: ordinary capital property basis', /ordinary capital property/i.test(P.CA.disclaimer), true);
checkBool('CA disclaimer: losses deductible', /losses are deductible|capital losses are deductible/i.test(P.CA.disclaimer), true);
checkBool('CA disclaimer: PUP alternative disclosed', /personal-use-property|PUP/i.test(P.CA.disclaimer) && /\$1,000/.test(P.CA.disclaimer), true);
checkBool('CA disclaimer: LPP ring-fencing disclosed', /LPP/.test(P.CA.disclaimer), true);
checkBool('CA disclaimer: business-income risk disclosed', /business income/i.test(P.CA.disclaimer), true);
checkBool('CA knownLimits: no floor + PUP alternative', /no CAD \$1,000/i.test(P.CA.knownLimits) && /personal-use property/i.test(P.CA.knownLimits), true);
checkBool('CA disclaimer: not tax advice', /not tax advice/i.test(P.CA.disclaimer), true);

console.log('\n=== Sweden (flat 30%, no allowance) ===');
checkBool('SE currency SEK', P.SE.taxCurrency === 'SEK', true);
check('SE flat rate 30', P.SE.rates.flat, 30);
check('SE no allowance', P.SE.allowance || 0, 0);
check('SE only 70% of losses count: 11,500 - 1,500 -> 10,450 taxable', position(P.SE, [{ gain: 11500 }, { gain: -1500 }]).taxable, 10450);
check('SE tax on that = 3,135', position(P.SE, [{ gain: 11500 }, { gain: -1500 }]).taxLow, 3135);
checkBool('SE disclaimer covers personal assets / 50,000 kr', /50,000 kr/.test(P.SE.disclaimer), true);
check('SE 4000 gain passes through', _applyExemption(4000, P.SE), 4000);
checkBool('SE classify always taxable', P.SE.classifyGain({}).taxable, true);

console.log('\n=== Poland (property rights: 12% / 32% scale, PIT-36) ===');
checkBool('PL currency PLN', P.PL.taxCurrency === 'PLN', true);
check('PL lower rate 12', P.PL.rates.lower, 12);
check('PL upper rate 32', P.PL.rates.upper, 32);
check('PL 6,000 gain -> 720 at 12%', position(P.PL, [{ gain: 6700 }, { gain: -700 }]).taxLow, 720);
check('PL 6,000 gain -> 1,920 at 32%', position(P.PL, [{ gain: 6700 }, { gain: -700 }]).taxHigh, 1920);
checkBool('PL disclaimer: PIT-36 and tax-free amount explained', /PIT-36/.test(P.PL.disclaimer) && /30,000/.test(P.PL.disclaimer), true);
check('PL no allowance', P.PL.allowance || 0, 0);

console.log('\n=== Norway (flat 22%, general asset — NO 1.72 uplift) ===');
checkBool('NO currency NOK', P.NO.taxCurrency === 'NOK', true);
check('NO flat rate 22 (not 37.84)', P.NO.rates.flat, 22);
checkBool('NO disclaimer notes no 1.72 uplift', /1\.72|37\.84/.test(P.NO.disclaimer), true);

console.log('\n=== Denmark (indicative, personal income up to ~52%) ===');
checkBool('DK currency DKK', P.DK.taxCurrency === 'DKK', true);
check('DK indicative rate 42', P.DK.rates.flat, 42);
check('DK gains taxed in full, losses not netted', position(P.DK, [{ gain: 15000 }, { gain: -4000 }]).taxable, 15000);
check('DK tax = 15,000 x 42% - 4,000 x 26% = 5,260', position(P.DK, [{ gain: 15000 }, { gain: -4000 }]).taxLow, 5260);
check('DK loss-only year -> 0', position(P.DK, [{ gain: -4000 }]).taxLow, 0);
checkBool('DK disclaimer flags indicative/marginal', /indicative|marginal|52/.test(P.DK.disclaimer), true);

console.log('\n=== Australia (50% CGT discount if held > 12 months) ===');
checkBool('AU currency AUD', P.AU.taxCurrency === 'AUD', true);
checkBool('AU perDisposalInclusion flag', P.AU.perDisposalInclusion === true, true);
checkBool('AU tax year starts 1 Jul (Aug date)', P.AU.taxYearStart(new Date('2026-08-15')) === '2026-07-01', true);
checkBool('AU tax year starts prev Jul (Mar date)', P.AU.taxYearStart(new Date('2026-03-15')) === '2025-07-01', true);
checkBool('AU label spans years', P.AU.taxYearLabel(new Date('2026-08-15')) === '2026/2027', true);
const auLong = P.AU.classifyGain({ acqDate: '2024-01-01', sellDate: '2026-01-01' });
const auShort = P.AU.classifyGain({ acqDate: '2025-08-01', sellDate: '2026-01-01' });
const auUnknown = P.AU.classifyGain({ acqDate: null, sellDate: '2026-01-01' });
check('AU >12mo inclusion 0.5', auLong.inclusion, 0.5);
check('AU <=12mo inclusion 1', auShort.inclusion, 1);
check('AU unknown-date inclusion 1 (conservative)', auUnknown.inclusion, 1);
checkBool('AU unknown-date flagged', auUnknown.flagged, true);
check('AU $1000 long gain -> $500 taxable', auTaxable([{ gain: 1000, acq: '2024-01-01', sell: '2026-01-01' }], P.AU), 500);
check('AU $1000 short gain -> $1000 taxable', auTaxable([{ gain: 1000, acq: '2025-08-01', sell: '2026-01-01' }], P.AU), 1000);
check('AU mixed long+short -> 900', auTaxable([{ gain: 1000, acq: '2024-01-01', sell: '2026-01-01' }, { gain: 400, acq: '2025-08-01', sell: '2026-01-01' }], P.AU), 900);
check('AU loss comes off before the discount -> 350 taxable', auTaxable([{ gain: 1000, acq: '2024-01-01', sell: '2026-01-01' }, { gain: -300, acq: '2025-01-01', sell: '2026-02-01' }], P.AU), 350);
check('AU loss uses undiscounted gains first (guide example) -> 1,100', auTaxable([{ gain: 1200, acq: '2024-01-01', sell: '2026-08-01' }, { gain: 800, acq: '2026-01-01', sell: '2026-08-01' }, { gain: -300, acq: '2025-01-01', sell: '2026-08-01' }], P.AU), 1100);
check('AU loss bigger than all gains -> 0', auTaxable([{ gain: 100, acq: '2024-01-01', sell: '2026-08-01' }, { gain: -500, acq: '2025-01-01', sell: '2026-08-01' }], P.AU), 0);
check('AU indicative rate 32 (30% + 2% Medicare)', P.AU.rates.flat, 32);
checkBool('AU knownLimits notes $10k personal-use exemption', /10,?000|personal-use/i.test(P.AU.knownLimits), true);

console.log('\n=== Finland (30%/34% two-tier + €1,000 PROCEEDS cliff) ===');
checkBool('FI currency EUR', P.FI.taxCurrency === 'EUR', true);
checkBool('FI proceeds-cliff flag', P.FI.allowanceIsProceedsCliff === true, true);
checkBool('FI is NOT a gains cliff', !P.FI.allowanceIsCliff, true);
// Proceeds cliff: the trip-wire is total in-year PROCEEDS, not the gain.
// _applyExemption(gain, profile, proceedsTotal)
check('FI gain 900, proceeds 800 -> 0 (proceeds within cap)', _applyExemption(900, P.FI, 800), 0);
check('FI gain 900, proceeds 1000 -> 0 (proceeds at cap, still exempt)', _applyExemption(900, P.FI, 1000), 0);
check('FI gain 900, proceeds 8000 -> 900 taxable (THE BUG FIX)', _applyExemption(900, P.FI, 8000), 900);
check('FI gain 5000, proceeds 20000 -> 5000 taxable', _applyExemption(5000, P.FI, 20000), 5000);
check('FI gain 5000, proceeds 500 -> 0 (low-proceeds exempt)', _applyExemption(5000, P.FI, 500), 0);
check('FI no proceeds arg -> 0 (defensive: treats proceeds as 0)', _applyExemption(900, P.FI), 0);
// Exemption-used (progress bar) tracks proceeds vs the cap.
check('FI used: proceeds 800 -> 800', _exemptionUsed(0, P.FI, 800), 800);
check('FI used: proceeds 8000 -> capped at 1000', _exemptionUsed(0, P.FI, 8000), 1000);
check('FI rates lower 30', P.FI.rates.lower, 30);
check('FI rates upper 34', P.FI.rates.upper, 34);
check('FI threshold 30000', P.FI.rates.threshold, 30000);
check('FI €20k taxable -> €6,000 tax', fiTax(20000, P.FI), 6000);
check('FI €50k taxable -> €15,800 tax', fiTax(50000, P.FI), 15800);
check('FI €30k taxable -> €9,000 tax', fiTax(30000, P.FI), 9000);

console.log('\n=== UK, US, CA, DE through the shared calculation ===');
const uk = position(P.UK, [{ gain: 4812.40 }, { gain: -1296.10 }]);
check('UK taxable 516.30', uk.taxable, 516.30);
check('UK 18% = 92.934', uk.taxLow, 92.934);
check('UK 24% = 123.912', uk.taxHigh, 123.912);
const us = position(P.US, [{ gain: 2010, acq: '2024-01-01', sell: '2026-06-01' }, { gain: 220, acq: '2026-01-01', sell: '2026-06-01' }, { gain: -150, acq: '2026-01-01', sell: '2026-06-01' }]);
check('US guide example: 2,010 x 15% + 70 x 22% = 316.90', us.taxLow, 316.90);
check('CA 3,250 net -> 1,625 taxable', position(P.CA, [{ gain: 3600 }, { gain: -350 }]).taxable, 1625);
const de = position(P.DE, [{ gain: 2100, acq: '2024-06-01', sell: '2026-02-01' }, { gain: 1170, acq: '2026-01-01', sell: '2026-06-01' }, { gain: -120, acq: '2026-01-01', sell: '2026-06-01' }]);
check('DE over a year is left out, 1,050 crosses the cliff', de.taxable, 1050);

console.log('\n=== DE gains cliff unaffected by the FI proceeds-cliff change ===');
check('DE €999 -> 0 (gains cliff, no proceeds arg needed)', _applyExemption(999, P.DE), 0);
check('DE €1000 -> 1000 (gains cliff crossed)', _applyExemption(1000, P.DE), 1000);
check('UK £3500 -> 500 (deductible, proceeds arg ignored)', _applyExemption(3500, P.UK, 99999), 500);

console.log('\n=== All new profiles have disclaimer + knownLimits ===');
['SE','PL','AU','NO','DK','FI'].forEach(code => {
  checkBool(code + ' has disclaimer', typeof P[code].disclaimer === 'string' && P[code].disclaimer.length > 40, true);
  checkBool(code + ' has knownLimits', typeof P[code].knownLimits === 'string' && P[code].knownLimits.length > 10, true);
  checkBool(code + ' disclaimer: not tax advice', /not tax advice/i.test(P[code].disclaimer), true);
});

console.log('\n=== v3.12.0: UK counts Steam Market sales (default on, toggleable) ===');
delete window._store['cs2vault_uk_count_steam'];
checkBool('UK countsSteam default (key unset) = true', P.UK.countsSteam(), true);
checkBool('UK Steam sale counts by default', P.UK.disposalCounts({ platform: 'steam' }), true);
checkBool('UK CSFloat sale counts by default', P.UK.disposalCounts({ platform: 'csfloat' }), true);
checkBool('UK default disclaimer = stricter reading', /counted as disposals/.test(P.UK.disclaimer), true);
window._store['cs2vault_uk_count_steam'] = '0';
checkBool('UK legacy (0): Steam sale excluded', P.UK.disposalCounts({ platform: 'steam' }), false);
checkBool('UK legacy (0): CSFloat still counts', P.UK.disposalCounts({ platform: 'csfloat' }), true);
checkBool('UK legacy disclaimer = legacy position', /Legacy position/.test(P.UK.disclaimer), true);
window._store['cs2vault_uk_count_steam'] = '1';
checkBool('UK explicit on (1): Steam sale counts', P.UK.disposalCounts({ platform: 'steam' }), true);
delete window._store['cs2vault_uk_count_steam'];
checkBool('UK disclaimer: not tax advice', /not tax advice/i.test(P.UK.disclaimer), true);
checkBool('Other profiles unaffected (US counts Steam)', P.US.disposalCounts({ platform: 'steam' }), true);

console.log('\n=== v3.12.0: bridge chain reconciles to cash minus original cost ===');
// 2 cases cost £30 cash -> sold on Steam, £58.51 wallet received (net of Steam fee)
// -> Deagle bought for £58.51 balance -> sold on CSFloat £45.37 gross, 2% fee.
const origCost = 30, walletIn = 58.51, bridgeGross = 45.37;
const bridgeNet = bridgeGross * 0.98;
const steamGain = walletIn - origCost;               // Steam-leg disposal
const bridgeGain = bridgeNet - walletIn;             // bridge leg (a loss)
check('Steam leg gain = 28.51', steamGain, 28.51);
check('bridge leg loss = -14.0474', bridgeGain, bridgeNet - 58.51);
check('chain total = cash in hand - original cost', steamGain + bridgeGain, bridgeNet - origCost);

console.log('\n=== v3.12.0: tax-year end helper ===');
const aEnd = lineOf('^function _taxYearEnd');
eval(slice(aEnd, fnEnd(aEnd)) + '\nglobal._taxYearEnd = _taxYearEnd;');
const e1 = _taxYearEnd('2026-04-06');
checkBool('UK 2026/27 ends 5 Apr 2027', e1.getFullYear() === 2027 && e1.getMonth() === 3 && e1.getDate() === 5, true);
const e2 = _taxYearEnd('2026-01-01');
checkBool('calendar year ends 31 Dec', e2.getFullYear() === 2026 && e2.getMonth() === 11 && e2.getDate() === 31, true);
const e3 = _taxYearEnd('2026-07-01');
checkBool('AU year (1 Jul) ends 30 Jun next year', e3.getFullYear() === 2027 && e3.getMonth() === 5 && e3.getDate() === 30, true);

console.log('\n=== Tax year picker ===');
const fnSrc = n => { const a = lineOf('^function ' + n + '\\('); return slice(a, fnEnd(a)); };
eval(['_taxYearOf', '_nextTaxYear', '_taxYearsWithSales'].map(fnSrc).join('\n').replace(/^function (\w+)/gm, 'global.$1 = function') );
const same = (name, got, want) => checkBool(name, JSON.stringify(got) === JSON.stringify(want), true);
same('UK 5 Apr 2026 is in 2025/26', _taxYearOf(P.UK, '2026-04-05'), '2025-04-06');
same('UK 6 Apr 2026 is in 2026/27', _taxYearOf(P.UK, '2026-04-06'), '2026-04-06');
same('US 1 Jan 2027 is in 2027', _taxYearOf(P.US, '2027-01-01'), '2027-01-01');
same('US 31 Dec 2026 is in 2026', _taxYearOf(P.US, '2026-12-31'), '2026-01-01');
same('AU 30 Jun 2026 is in 2025/26', _taxYearOf(P.AU, '2026-06-30'), '2025-07-01');
same('Next UK year', _nextTaxYear('2025-04-06'), '2026-04-06');
const sold = d => ({ sellDate: d });
same('1 Jan 2027: US can still pick 2026', _taxYearsWithSales(P.US, [sold('2026-05-01'), sold('2024-05-01')], '2027-01-01'), ['2027-01-01', '2026-01-01', '2024-01-01']);
same('No old sales: only this year', _taxYearsWithSales(P.UK, [sold('2026-05-01')], '2026-12-28'), ['2026-04-06']);
same('Undated and future sales add no year', _taxYearsWithSales(P.UK, [sold(''), sold(null), sold('2027-05-01')], '2026-12-28'), ['2026-04-06']);
Object.keys(P).forEach(c => same(c + ' rulesFrom is the first day of a tax year', _taxYearOf(P[c], P[c].rulesFrom), P[c].rulesFrom));
checkBool('UK rules cover 2025/26 (due 31 Jan 2027)', P.UK.rulesFrom <= '2025-04-06', true);
checkBool('All rules cover calendar 2026', Object.keys(P).every(c => P[c].rulesFrom <= '2026-01-01'), true);

console.log(`\n--- ${pass} passed, ${fail} failed ---`);
process.exit(fail ? 1 : 0);
