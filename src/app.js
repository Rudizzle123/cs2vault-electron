
// ========================
// TARGET PRICE
// ========================
function openTargetModal(id) {
  const item = holdings.find(h => h.id === id);
  if (!item) return;
  document.getElementById('targetItemId').value = id;
  document.getElementById('targetItemName').textContent = item.name;
  const best = getBestPrice(item);
  document.getElementById('targetCurrentPrice').textContent = best ? fmtMoney(best, 3) : '—';
  document.getElementById('targetBuyPrice').textContent = fmtMoney(item.buyPrice, 3);
  document.getElementById('targetPriceInput').value = item.targetPrice ? item.targetPrice.toFixed(3) : '';
  // Preset buttons: 25%, 50%, 100%, 200%
  ['25','50','100','200'].forEach(pct => {
    const btn = document.getElementById('targetPreset' + pct);
    if (btn) btn.onclick = () => {
      document.getElementById('targetPriceInput').value = (item.buyPrice * (1 + parseInt(pct)/100)).toFixed(3);
      updateTargetPreview();
    };
  });
  updateTargetPreview();
  document.getElementById('targetModal').classList.add('open');
}

function updateTargetPreview() {
  const item = holdings.find(h => h.id === document.getElementById('targetItemId').value);
  if (!item) return;
  const target = parseFloat(document.getElementById('targetPriceInput').value) || 0;
  const best = getBestPrice(item);
  const sign = v => (v > 0 ? '+' : '');
  const set = (id, text, cls) => { const el = document.getElementById(id); el.textContent = text; el.className = cls; };
  const gain = (target - item.buyPrice) * item.qty;
  const colour = gain >= 0 ? 'positive' : 'negative';
  set('targetGain', target > 0 ? sign(gain) + fmtMoneyLoc(gain, 2) : '—', 'e-big ' + (target > 0 ? colour : ''));
  const pct = target > 0 && item.buyPrice > 0 ? (target - item.buyPrice) / item.buyPrice * 100 : null;
  set('targetGainPct', pct == null ? '' : sign(pct) + pct.toFixed(1) + '%', 'e-pct ' + colour);
  const move = target > 0 && best ? (target - best) / best * 100 : null;
  set('targetDistance', move == null ? '—' : sign(move) + move.toFixed(1) + '%', 'e-big');
}

function saveTarget() {
  const id     = document.getElementById('targetItemId').value;
  const target = parseFloat(document.getElementById('targetPriceInput').value);
  const item   = holdings.find(h => h.id === id);
  if (!item) return;
  if (!target || isNaN(target) || target <= 0) {
    delete item.targetPrice;
    toast('Target price cleared', 'info');
  } else {
    item.targetPrice = target;
    toast(`Target set: ${fmtMoney(target, 3)} for ${item.name}`, 'success');
  }
  saveData(holdings);
  document.getElementById('targetModal').classList.remove('open');
  renderHoldings();
}

function clearTarget() {
  const id   = document.getElementById('targetItemId').value;
  const item = holdings.find(h => h.id === id);
  if (item) { delete item.targetPrice; saveData(holdings); }
  document.getElementById('targetModal').classList.remove('open');
  renderHoldings();
  toast('Target price cleared', 'info');
}


function checkTargetsOnLoad() {
  const hits = holdings.filter(h => {
    if (!h.targetPrice) return false;
    const best = getBestPrice(h);
    return best && best >= h.targetPrice;
  });
  if (hits.length > 0) {
    setTimeout(() => {
      toast(`${hits.length} target${hits.length > 1 ? 's' : ''} hit! ${hits.map(h => h.name).join(', ')}`, 'success');
    }, 1500);
  }
}

// Safety guard in case storage-bridge didn't load
if (!window._store) window._store = {};
if (!window._storeSet) window._storeSet = function(k,v) { window._store[k]=v; try { window.cs2vault.store.set(k,v); } catch(e){} };


// ========================
// STORAGE
// ========================
const STORAGE_KEY = 'cs2vault_holdings';
const HISTORY_KEY = 'cs2vault_history';
function _readStoredHoldings() { try { return JSON.parse(window._store[STORAGE_KEY]) || []; } catch { return []; } }
// Saved holdings, plus any newer prices still only in memory. A refresh saves every
// 10 items, so a change made part-way through would otherwise bring old prices back.
function loadData() {
  const saved = _readStoredHoldings();
  if (Array.isArray(holdings) && holdings.length && Array.isArray(saved)) {
    const live = new Map(holdings.map(h => [h.id, h.prices]));
    saved.forEach(h => {
      const p = live.get(h.id);
      if (p && (p.fetchedAt || 0) > ((h.prices && h.prices.fetchedAt) || 0)) h.prices = p;
    });
  }
  return saved;
}
// Put a fetched price on the holding as it is now. Looked up by id, because a top-up,
// delete or bulk edit during a refresh replaces the objects the refresh started with.
function applyHoldingPrice(id, prices) {
  const live = holdings.find(h => h.id === id);
  if (!live || !prices) return;
  live.prices = prices;
  recordPrice(live, prices);
}
function saveData(d) { window._storeSet(STORAGE_KEY, JSON.stringify(d)); }
function loadHistory() { try { return JSON.parse(window._store[HISTORY_KEY]) || []; } catch { return []; } }
function saveHistory(d) { window._storeSet(HISTORY_KEY, JSON.stringify(d)); }

// ========================
// ACTIVITY LOG (v3.4.0)
// A record of manual entries — add / edit / delete on holdings + play skins —
// so a fat-fingered price or qty can be spotted after the fact. Read-only,
// newest-first, capped + pruned. Sells are NOT logged (Trade History covers them).
// ========================
const ACTIVITY_LOG_KEY = 'cs2vault_activity_log';
const ACTIVITY_LOG_MAX = 500;

function loadActivityLog() { try { return JSON.parse(window._store[ACTIVITY_LOG_KEY]) || []; } catch { return []; } }
function saveActivityLog(d) { window._storeSet(ACTIVITY_LOG_KEY, JSON.stringify(d)); }

// Snapshot just the user-meaningful fields of a holding/skin for the log.
function _logSnapshot(o) {
  if (!o) return {};
  return {
    name: o.name, type: o.type, qty: o.qty,
    buyPrice: o.buyPrice,
    origCurrency: o.origCurrency || 'GBP',
    origAmount: (o.origAmount != null ? o.origAmount : o.buyPrice),
    buyDate: o.buyDate || '',
    marketHash: o.marketHash || '',
    pattern: _patternText(o.pattern)
  };
}

// Compute a human-readable before -> after diff for an edit.
function _logDiff(before, after) {
  const fields = [
    ['name', 'Name'], ['type', 'Type'], ['qty', 'Qty'],
    ['origAmount', 'Buy price'], ['origCurrency', 'Currency'],
    ['buyDate', 'Buy date'], ['marketHash', 'Market hash'], ['pattern', 'Pattern']
  ];
  const out = [];
  fields.forEach(([k, label]) => {
    const b = before ? before[k] : undefined;
    const a = after ? after[k] : undefined;
    if (String(b == null ? '' : b) !== String(a == null ? '' : a)) {
      out.push({ field: label, from: (b == null ? '' : b), to: (a == null ? '' : a) });
    }
  });
  return out;
}

// action: 'add' | 'edit' | 'delete'; scope: 'holding' | 'skin'
function logActivity(action, scope, snapshot, diff) {
  try {
    const log = loadActivityLog();
    log.push({
      id: uid(),
      ts: Date.now(),
      action: action,
      scope: scope,
      item: snapshot || {},
      diff: diff || null
    });
    // Newest-first storage; prune to cap.
    log.sort((a, b) => b.ts - a.ts);
    if (log.length > ACTIVITY_LOG_MAX) log.length = ACTIVITY_LOG_MAX;
    saveActivityLog(log);
  } catch (e) { console.error('[ActivityLog] write failed', e); }
}

let _activityFilter = '';
function openActivityLog() {
  _activityFilter = '';
  const search = document.getElementById('activitySearch');
  if (search) search.value = '';
  renderActivityLog();
  openModal('activityLogModal');
}

function _fmtActivityTime(ts) {
  const d = new Date(ts);
  const pad = n => (n < 10 ? '0' + n : '' + n);
  return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) +
    ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes());
}

function _activityMoney(it) {
  // Show the originally-entered amount + currency (that's what a manual-entry
  // mistake actually looks like), falling back to the GBP buyPrice.
  const ccy = it.origCurrency || 'GBP';
  const amt = (it.origAmount != null ? it.origAmount : it.buyPrice);
  if (amt == null) return '';
  const sym = ccy === 'GBP' ? '£' : '';
  return sym + Number(amt).toFixed(2) + (ccy === 'GBP' ? '' : ' ' + ccy);
}

function renderActivityLog() {
  const body = document.getElementById('activityLogBody');
  const empty = document.getElementById('activityLogEmpty');
  if (!body) return;
  body.textContent = '';
  let log = loadActivityLog();
  const q = (_activityFilter || '').toLowerCase();
  if (q) log = log.filter(e => {
    const it = e.item || {};
    return (it.name || '').toLowerCase().includes(q) ||
           (it.marketHash || '').toLowerCase().includes(q) ||
           (e.action || '').toLowerCase().includes(q) ||
           (e.scope || '').toLowerCase().includes(q);
  });
  if (!log.length) {
    if (empty) {
      empty.style.display = 'block';
      empty.textContent = _activityFilter
        ? 'No log entries match "' + _activityFilter + '".'
        : 'No activity logged yet. Adds, edits and deletes will appear here from now on.';
    }
    return;
  }
  if (empty) empty.style.display = 'none';

  const ACTION_META = {
    add:    { label: 'Added',   color: 'var(--green, #22c55e)' },
    edit:   { label: 'Edited',  color: 'var(--blue)' },
    delete: { label: 'Deleted', color: 'var(--red, #ef4444)' }
  };

  log.forEach(e => {
    const it = e.item || {};
    const meta = ACTION_META[e.action] || { label: (e.action || ''), color: 'var(--text2)' };

    const row = document.createElement('div');
    row.style.cssText = 'padding:12px 14px;border-bottom:1px solid var(--border);display:flex;gap:12px;align-items:flex-start;';

    // Left: action badge + scope
    const left = document.createElement('div');
    left.style.cssText = 'flex:0 0 88px;display:flex;flex-direction:column;gap:3px;';
    const badge = document.createElement('span');
    badge.textContent = meta.label;
    badge.style.cssText = 'font-size:13px;font-weight:700;color:' + meta.color + ';';
    const scope = document.createElement('span');
    scope.textContent = e.scope === 'skin' ? 'Play Skin' : (e.scope === 'trade' ? 'Trade' : 'Holding');
    scope.style.cssText = 'font-size:13px;color:var(--text2);';
    left.appendChild(badge); left.appendChild(scope);

    // Middle: name + details
    const mid = document.createElement('div');
    mid.style.cssText = 'flex:1;min-width:0;';
    const nameEl = document.createElement('div');
    nameEl.textContent = it.name || '(unnamed)';
    nameEl.style.cssText = 'font-weight:600;font-size:15px;margin-bottom:2px;word-break:break-word;';
    mid.appendChild(nameEl);

    const detail = document.createElement('div');
    detail.style.cssText = 'font-size:13px;color:var(--text2,#9ca3af);';
    const bits = [];
    if (it.qty != null) bits.push(Number(it.qty).toLocaleString() + (Number(it.qty) === 1 ? ' unit' : ' units'));
    const money = _activityMoney(it);
    if (money) bits.push(money + ' each');
    if (it.type) bits.push(typeLabels[it.type] || it.type);
    if (it.buyDate) bits.push(fmtDay(it.buyDate));
    detail.textContent = bits.join('  ·  ');
    mid.appendChild(detail);

    // Edit diff lines
    if (e.action === 'edit' && e.diff && e.diff.length) {
      e.diff.forEach(d => {
        const dl = document.createElement('div');
        dl.style.cssText = 'font-size:13px;color:var(--text2);margin-top:2px;';
        const fromTxt = (d.from === '' || d.from == null) ? '(empty)' : String(d.from);
        const toTxt = (d.to === '' || d.to == null) ? '(empty)' : String(d.to);
        dl.textContent = d.field + ':  ' + fromTxt + '  →  ' + toTxt;
        mid.appendChild(dl);
      });
    }

    // Right: timestamp
    const right = document.createElement('div');
    right.style.cssText = 'flex:0 0 auto;font-size:13px;color:var(--text2);white-space:nowrap;text-align:right;';
    right.textContent = _fmtActivityTime(e.ts);

    row.appendChild(left); row.appendChild(mid); row.appendChild(right);
    body.appendChild(row);
  });
}

function filterActivityLog(v) {
  _activityFilter = (v || '').trim();
  renderActivityLog();
}

async function clearActivityLog() {
  const log = loadActivityLog();
  if (!log.length) { toast('Log is already empty', 'info'); return; }
  if (!(await confirmDialog({ title: 'Clear activity log', ok: 'Clear log', danger: true, message: 'Clear the entire activity log (' + log.length + ' entries)?\n\nThis only erases the log — it does NOT touch your holdings or play skins.' }))) return;
  saveActivityLog([]);
  renderActivityLog();
  toast('Activity log cleared', 'info');
}

async function exportActivityLog() {
  const log = loadActivityLog();
  if (!log.length) { toast('Nothing to export', 'info'); return; }
  const rows = [['When', 'Action', 'Scope', 'Name', 'Type', 'Qty', 'Buy Price', 'Currency', 'Buy Date', 'Market Hash', 'Changes']];
  log.forEach(e => {
    const it = e.item || {};
    const changes = (e.action === 'edit' && e.diff && e.diff.length)
      ? e.diff.map(d => d.field + ': ' + (d.from === '' ? '(empty)' : d.from) + ' -> ' + (d.to === '' ? '(empty)' : d.to)).join('; ')
      : '';
    rows.push([
      _fmtActivityTime(e.ts), e.action, e.scope,
      it.name || '', it.type || '', (it.qty != null ? it.qty : ''),
      (it.origAmount != null ? it.origAmount : (it.buyPrice != null ? it.buyPrice : '')),
      it.origCurrency || 'GBP', it.buyDate || '', it.marketHash || '', changes
    ]);
  });
  const csvStr = rows.map(r => r.map(c => `"${String(c).replace(/"/g, '""')}"`).join(',')).join('\n');
  if (typeof window.cs2vault !== 'undefined') {
    const result = await window.cs2vault.exportSave('cs2vault_activity_log.csv', csvStr);
    if (result && result.saved) toast('Saved to ' + result.filePath, 'success');
  }
}

// ========================
// PRICE HISTORY LOG
// ========================
const PRICE_LOG_KEY = 'cs2vault_price_log';
const PRICE_LOG_MAX_AGE_MS = 90 * 24 * 60 * 60 * 1000; // 90 days

function loadPriceLog() {
  try { return JSON.parse(window._store[PRICE_LOG_KEY]) || []; }
  catch { return []; }
}

// Entries for one item. Read-only: the parsed log is kept until the saved text changes.
let _priceIdxRaw, _priceIdx;
function priceEntries(itemId) {
  const raw = window._store[PRICE_LOG_KEY];
  if (!_priceIdx || raw !== _priceIdxRaw) {
    _priceIdxRaw = raw;
    _priceIdx = new Map();
    loadPriceLog().forEach(e => { const l = _priceIdx.get(e.id); if (l) l.push(e); else _priceIdx.set(e.id, [e]); });
  }
  return _priceIdx.get(itemId) || [];
}

function savePriceLog(log) {
  window._storeSet(PRICE_LOG_KEY, JSON.stringify(log));
}

// v3.6.3 batching: every _storeSet rewrites the WHOLE electron-store file, so
// recordPrice firing per item during a bulk refresh meant N full-file writes.
// Bulk loops call beginPriceLogBatch() first; entries then buffer in memory and
// flushPriceLogBatch() commits them all in a single write.
let _priceLogBatch = null;
function beginPriceLogBatch() { _priceLogBatch = []; }
function flushPriceLogBatch() {
  if (!_priceLogBatch) return;
  const batch = _priceLogBatch;
  _priceLogBatch = null;
  if (!batch.length) return;
  const log = loadPriceLog();
  log.push(...batch);
  savePriceLog(log);
  console.log('[PriceLog] Flushed ' + batch.length + ' entries in one write');
}

function recordPrice(item, prices) {
  if (!prices || !item || !item.id) return;
  const entry = {
    id: item.id,
    ts: Date.now(),
    best: null,
    cf: null,  // csfloat
    stm: null, // steam
  };
  if (prices.platforms) {
    entry.cf  = prices.platforms.csfloat?.lowest || null;
    entry.stm = prices.platforms.steam?.lowest || null;
  }
  // Best price MUST follow the same platform routing as getBestPrice:
  // cases/stickers/TUF/agents = Steam first, everything else = CSFloat first.
  // (Previously this took min(cf, stm), which disagreed with P&L pricing.)
  const steamFirst = item.type === 'case' || item.type === 'sticker' || item.isTuf || item.type === 'agent';
  const primary = steamFirst ? entry.stm : entry.cf;
  const secondary = steamFirst ? entry.cf : entry.stm;
  if (primary != null && primary > 0) entry.best = primary;
  else if (secondary != null && secondary > 0) entry.best = secondary;
  else entry.best = prices.lowest || prices.avg7d || null;

  if (entry.best === null) return; // Don't log if no price at all

  if (_priceLogBatch) { _priceLogBatch.push(entry); return; }
  const log = loadPriceLog();
  log.push(entry);
  savePriceLog(log);
}

function prunePriceLog() {
  const log = loadPriceLog();
  const cutoff = Date.now() - PRICE_LOG_MAX_AGE_MS;
  const pruned = log.filter(e => e.ts > cutoff);
  if (pruned.length < log.length) {
    console.log(`[PriceLog] Pruned ${log.length - pruned.length} old entries (>${90}d)`);
    savePriceLog(pruned);
  }
}

// ========================
// CASE SUPPLY LOG
// ========================
const CASE_SUPPLY_KEY = 'cs2vault_case_supply';
const CASE_SUPPLY_MAX_AGE_MS = 180 * 24 * 60 * 60 * 1000; // 6 months

function loadCaseSupply() {
  try { return JSON.parse(window._store[CASE_SUPPLY_KEY]) || {}; }
  catch { return {}; }
}

function saveCaseSupply(data) {
  window._storeSet(CASE_SUPPLY_KEY, JSON.stringify(data));
}

function recordCaseSupplySnapshot(marketHash, count) {
  if (!marketHash || count == null) return;
  const data = loadCaseSupply();
  if (!data[marketHash]) data[marketHash] = [];
  data[marketHash].push({ ts: Date.now(), count });
  saveCaseSupply(data);
}

function pruneCaseSupply() {
  const data = loadCaseSupply();
  const cutoff = Date.now() - CASE_SUPPLY_MAX_AGE_MS;
  let changed = false;
  for (const key of Object.keys(data)) {
    const before = data[key].length;
    data[key] = data[key].filter(e => e.ts > cutoff);
    if (data[key].length !== before) changed = true;
  }
  if (changed) saveCaseSupply(data);
}

// ========================
// STEAM HISTORICAL PRICE DATA
// ========================
const STEAM_HISTORY_KEY = 'cs2vault_steam_history';

function loadSteamHistory() {
  try { return JSON.parse(window._store[STEAM_HISTORY_KEY]) || {}; }
  catch { return {}; }
}

function saveSteamHistory(data) {
  window._storeSet(STEAM_HISTORY_KEY, JSON.stringify(data));
}

// Parse price history from Steam market listing page HTML
function parseSteamPriceHistory(html) {
  // Steam embeds price data as: var line1=[[...],[...],...];
  // (tolerant of whitespace variations around the assignment)
  const match = html.match(/var\s+line1\s*=\s*(\[.+?\]);/);
  if (!match) return null;
  try {
    const raw = JSON.parse(match[1]);
    // Each entry: ["Mon DD YYYY HH: +0", price, "volume"]
    return raw.map(entry => {
      const dateStr = entry[0];
      const price = entry[1];
      const volume = parseInt(entry[2]) || 0;
      // Parse date — format: "Nov 27 2013 01: +0"
      const cleaned = dateStr.replace(/: \+\d+$/, '');
      const ts = new Date(cleaned).getTime();
      if (isNaN(ts)) return null;
      return { ts, price, volume };
    }).filter(e => e != null);
  } catch(e) {
    console.error('[SteamHistory] Parse error:', e.message);
    return null;
  }
}

async function fetchSteamHistory(marketHashName) {
  if (!marketHashName) return null;
  const url = `https://steamcommunity.com/market/listings/730/${encodeURIComponent(marketHashName)}`;
  try {
    // Browser-like headers — Steam serves a stripped page (no embedded line1
    // price data) to requests that don't look like a real browser
    const res = await window.cs2vault.fetch(url, {
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
      'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      'Accept-Language': 'en-GB,en;q=0.9',
    });
    if (res.status !== 200) {
      console.warn(`[SteamHistory] ${marketHashName}: HTTP ${res.status}${res.finalUrl && res.finalUrl !== url ? ' (ended at ' + res.finalUrl + ')' : ''}`);
      return null;
    }
    const data = parseSteamPriceHistory(res.body);
    if (!data || data.length === 0) {
      // Diagnostics: figure out WHAT page we actually got
      const body = res.body || '';
      const landed = res.finalUrl && res.finalUrl !== url ? ` | landed at: ${res.finalUrl}` : '';
      const hasLine1 = body.includes('line1');
      const looksLogin = /login/i.test(res.finalUrl || '') || body.includes('id="loginForm"');
      const looksListing = body.includes('market_listing_largeimage') || body.includes('market_commodity');
      console.warn(`[SteamHistory] ${marketHashName}: No price data found in HTML` +
        ` | bytes: ${body.length} | mentions line1: ${hasLine1} | login page: ${looksLogin} | listing page: ${looksListing}${landed}`);
      return null;
    }
    console.log(`[SteamHistory] ${marketHashName}: ${data.length} data points`);
    return data;
  } catch(e) {
    console.error(`[SteamHistory] ${marketHashName}: Fetch error:`, e.message);
    return null;
  }
}

async function fetchAllSteamHistory() {
  const btn = document.getElementById('steamHistoryBtn');
  if (btn) { btn.innerHTML = '<span class="loading-spinner"></span> Fetching...'; btn.disabled = true; }

  const allItems = [...holdings, ...(skins || [])].filter(h => h.marketHash);
  const stored = loadSteamHistory();
  let fetched = 0, failed = 0;

  for (let i = 0; i < allItems.length; i++) {
    const item = allItems[i];
    if (btn) btn.innerHTML = `<span class="loading-spinner"></span> ${i+1}/${allItems.length}`;

    // Skip if already fetched within last 24 hours
    if (stored[item.marketHash]?.fetchedAt && (Date.now() - stored[item.marketHash].fetchedAt) < 24 * 60 * 60 * 1000) {
      console.log(`[SteamHistory] Skipping ${item.name} — already fresh`);
      continue;
    }

    const data = await fetchSteamHistory(item.marketHash);
    if (data) {
      stored[item.marketHash] = { data, fetchedAt: Date.now() };
      fetched++;
    } else { failed++; }

    // Steam history is the heaviest key in the store — save every 10 items for
    // crash resilience instead of rewriting the file on every single item
    if ((fetched + failed) % 10 === 0) saveSteamHistory(stored);
    // Rate limit — Steam is sensitive, 3.5s between calls
    await sleep(3500);
  }
  saveSteamHistory(stored);

  if (btn) { btn.innerHTML = 'Get Steam price history'; btn.disabled = false; }
  if (fetched > 0) toast(`Steam history: ${fetched} items fetched`, 'success');
  if (failed > 0) toast(`Steam history: ${failed} failed`, 'info');
  renderTrending();
}

// Get full Steam history for chart display
let _steamHistRaw, _steamHist;   // same idea as priceEntries()
function getSteamHistoryForChart(marketHash, days) {
  const raw = window._store[STEAM_HISTORY_KEY];
  if (!_steamHist || raw !== _steamHistRaw) { _steamHistRaw = raw; _steamHist = loadSteamHistory(); }
  const stored = _steamHist;
  const itemData = stored[marketHash]?.data;
  if (!itemData) return [];
  const cutoff = days ? Date.now() - (days * 24 * 60 * 60 * 1000) : 0;
  return itemData.filter(p => p.ts > cutoff).sort((a, b) => a.ts - b.ts);
}

function getPriceHistory(itemId, days) {
  const cutoff = days ? Date.now() - (days * 24 * 60 * 60 * 1000) : 0;
  const item = holdings.find(h => h.id === itemId) || (skins ? skins.find(s => s.id === itemId) : null);
  // Same platform routing as getBestPrice: Steam drives cases/stickers/TUF/agents,
  // CSFloat drives everything else.
  const steamPriced = !!(item && (item.type === 'case' || item.type === 'sticker' || item.isTuf || item.type === 'agent'));

  // Local refresh log — re-derive "best" per entry from the correct platform so
  // trends match P&L pricing (old entries stored min(cf, stm), which could mix platforms)
  const localData = priceEntries(itemId).filter(e => e.ts > cutoff).sort((a, b) => a.ts - b.ts).map(e => {
    let best = e.best;
    if (steamPriced && e.stm != null && e.stm > 0) best = e.stm;
    else if (!steamPriced && e.cf != null && e.cf > 0) best = e.cf;
    return { id: e.id, ts: e.ts, best, cf: e.cf, stm: e.stm, sp: e.sp || null, source: 'local' };
  });

  const steamData = item?.marketHash ? getSteamHistoryForChart(item.marketHash, days) : [];
  const steamSeries = steamData.map(p => ({
    id: itemId, ts: p.ts, best: p.price, cf: null, stm: p.price, sp: null, source: 'steam',
  }));

  if (steamPriced) {
    // Steam IS the pricing platform for these — use whichever series is richer
    return steamSeries.length > localData.length ? steamSeries : localData;
  }
  // CSFloat-priced items: the local CSFloat series is the correct platform.
  // Only fall back to Steam medians when local data is too sparse to trend
  // (flagged via source:'steam' so the UI can show it as an estimate).
  if (localData.length >= 2) return localData;
  return steamSeries.length >= 2 ? steamSeries : localData;
}

// Build sparkline SVG (inline, tiny, clickable)
function buildSparkline(itemId) {
  const history = getPriceHistory(itemId, 30);
  if (history.length < 2) return '';
  const prices = history.map(e => e.best).filter(v => v != null);
  if (prices.length < 2) return '';
  const min = Math.min(...prices);
  const max = Math.max(...prices);
  const range = max - min || 1;
  const w = 72, h = 24;
  const step = w / (prices.length - 1);
  const points = prices.map((p, i) => `${(i * step).toFixed(1)},${(h - 2 - ((p - min) / range) * (h - 4)).toFixed(1)}`).join(' ');
  const last = prices[prices.length - 1];
  const first = prices[0];
  const color = last >= first ? 'var(--green)' : 'var(--red)';
  const pctChange = ((last - first) / first * 100);
  const tooltip = `${pctChange >= 0 ? '+' : ''}${pctChange.toFixed(1)}% over 30 days. Click for the chart.`;
  return `<button class="sparkline-wrap" onclick="openPriceHistoryModal('${itemId}')" title="${tooltip}" aria-label="Price chart. ${tooltip}">
    <svg viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" style="display:block;">
      <polyline points="${points}" fill="none" stroke="${color}" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/>
    </svg>
  </button>`;
}

// ========================
// PRICE HISTORY MODAL
// ========================
let _phChart = null;
let _phItemId = null;
let _phRange = 30;

function openPriceHistoryModal(itemId) {
  _phItemId = itemId;
  _phRange = 30;
  const item = holdings.find(h => h.id === itemId) || (typeof skins !== 'undefined' ? skins.find(s => s.id === itemId) : null);
  const name = item ? item.name : itemId;
  document.getElementById('phModalTitle').textContent = `Price History: ${name}`;
  document.querySelectorAll('.ph-range-btn').forEach(b => b.classList.toggle('active', parseInt(b.dataset.days) === 30));
  document.getElementById('priceHistoryModal').classList.add('open');
  renderPriceHistoryChart();
}

function closePriceHistoryModal() {
  document.getElementById('priceHistoryModal').classList.remove('open');
  if (_phChart) { _phChart.destroy(); _phChart = null; }
}

function setPHRange(days) {
  _phRange = days;
  document.querySelectorAll('.ph-range-btn').forEach(b => b.classList.toggle('active', parseInt(b.dataset.days) === days));
  renderPriceHistoryChart();
}

function renderPriceHistoryChart() {
  if (!_phItemId) return;
  const history = getPriceHistory(_phItemId, _phRange || null);
  const _phItem = holdings.find(h => h.id === _phItemId) || (skins ? skins.find(s => s.id === _phItemId) : null);
  const hasSteamData = _phItem?.marketHash && getSteamHistoryForChart(_phItem.marketHash, _phRange || null).length > 0;
  const localLog = loadPriceLog().filter(e => e.id === _phItemId);
  const source = hasSteamData && history.length > localLog.length ? 'from Steam' : 'from your refreshes';
  document.getElementById('phDataPoints').textContent = `${history.length} price${history.length !== 1 ? 's' : ''} ${source}`;

  if (history.length === 0) {
    if (_phChart) { _phChart.destroy(); _phChart = null; }
    document.getElementById('phSummary').innerHTML = '<div style="grid-column:1/-1;text-align:center;color:var(--text2);font-size:13px;padding:20px;">No past prices yet. Get the Steam price history in Analytics, or refresh prices to start tracking.</div>';
    return;
  }

  // Clean date labels — just date, no time (for daily data)
  const labels = history.map(e => {
    const d = new Date(e.ts);
    return d.toLocaleDateString('en-GB', { day:'numeric', month:'short', year: history.length > 90 ? '2-digit' : undefined });
  });

  const bestPrices = history.map(e => e.best);
  const volumes = history.map(e => e.volume || 0);
  const hasVolume = volumes.some(v => v > 0);

  // Determine if price went up or down
  const first = bestPrices.find(v => v != null);
  const last = [...bestPrices].reverse().find(v => v != null);
  const isUp = last >= first;
  const lineColor = isUp ? '#22c55e' : '#ef4444';

  const ctx = document.getElementById('priceHistoryChart').getContext('2d');
  if (_phChart) _phChart.destroy();

  // Create gradient fill
  const gradient = ctx.createLinearGradient(0, 0, 0, 320);
  if (isUp) {
    gradient.addColorStop(0, 'rgba(34, 197, 94, 0.25)');
    gradient.addColorStop(0.5, 'rgba(34, 197, 94, 0.08)');
    gradient.addColorStop(1, 'rgba(34, 197, 94, 0.0)');
  } else {
    gradient.addColorStop(0, 'rgba(239, 68, 68, 0.2)');
    gradient.addColorStop(0.5, 'rgba(239, 68, 68, 0.06)');
    gradient.addColorStop(1, 'rgba(239, 68, 68, 0.0)');
  }

  const datasets = [];

  // Main price line
  datasets.push({
    label: 'Price',
    data: bestPrices,
    borderColor: lineColor,
    backgroundColor: gradient,
    borderWidth: 2,
    fill: true,
    tension: 0.35,
    pointRadius: history.length > 30 ? 0 : 2,
    pointHoverRadius: 5,
    pointBackgroundColor: lineColor,
    pointBorderColor: lineColor,
    pointHoverBackgroundColor: '#fff',
    pointHoverBorderColor: lineColor,
    pointHoverBorderWidth: 2,
    yAxisID: 'y',
    order: 1,
  });

  // Buy price reference line (subtle)
  const item = holdings.find(h => h.id === _phItemId) || (typeof skins !== 'undefined' ? skins.find(s => s.id === _phItemId) : null);
  if (item) {
    datasets.push({
      label: 'You paid',
      data: history.map(() => item.buyPrice),
      borderColor: 'rgba(232, 153, 60, 0.4)',
      borderWidth: 1.5,
      borderDash: [8, 4],
      pointRadius: 0,
      pointHoverRadius: 0,
      fill: false,
      yAxisID: 'y',
      order: 2,
    });
  }

  // Volume bars (if available from Steam data)
  if (hasVolume) {
    datasets.push({
      label: 'Volume',
      data: volumes,
      type: 'bar',
      backgroundColor: 'rgba(34, 197, 94, 0.15)',
      borderColor: 'rgba(34, 197, 94, 0.3)',
      borderWidth: 1,
      borderRadius: 2,
      yAxisID: 'y1',
      order: 3,
      barPercentage: 0.6,
      categoryPercentage: 0.8,
    });
  }

  const scales = {
    x: {
      ticks: {
        font: { family: "'Exo 2', sans-serif", size: 12 },
        maxRotation: 0,
        maxTicksLimit: 8,
        color: '#94a3b8',
      },
      grid: { display: false },
      border: { color: 'rgba(30,61,45,0.4)' },
    },
    y: {
      position: 'right',
      ticks: {
        font: { family: "'Exo 2', sans-serif", size: 12 },
        callback: v => fmtMoney(Number(v), 2),
        color: '#94a3b8',
        maxTicksLimit: 6,
      },
      grid: { color: 'rgba(30,61,45,0.25)', drawBorder: false },
      border: { display: false },
    },
  };

  if (hasVolume) {
    scales.y1 = {
      position: 'left',
      display: false,
      beginAtZero: true,
      max: Math.max(...volumes) * 4, // Keep bars small
    };
  }

  _phChart = new Chart(ctx, {
    type: 'line',
    data: { labels, datasets },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      interaction: { intersect: false, mode: 'index' },
      plugins: {
        legend: {
          display: true,
          position: 'top',
          align: 'end',
          labels: {
            font: { family: "'Exo 2', sans-serif", size: 12 },
            boxWidth: 12,
            padding: 16,
            usePointStyle: true,
            color: '#94a3b8',
            filter: (legendItem) => legendItem.text !== 'Volume', // Hide volume from legend
          }
        },
        tooltip: {
          backgroundColor: 'rgba(8,12,8,0.95)',
          borderColor: 'rgba(30,61,45,0.6)',
          borderWidth: 1,
          titleFont: { family: "'Exo 2', sans-serif", size: 12 },
          bodyFont: { family: "'Exo 2', sans-serif", size: 12 },
          titleColor: '#94a3b8',
          bodyColor: '#e2e8f0',
          padding: 12,
          cornerRadius: 8,
          displayColors: false,
          callbacks: {
            title: (items) => items[0]?.label || '',
            label: (ctx) => {
              if (ctx.dataset.label === 'Volume') return `Volume: ${ctx.raw.toLocaleString()}`;
              if (ctx.raw != null) return `${ctx.dataset.label}: ${fmtMoney(Number(ctx.raw), 3)}`;
              return null;
            },
          }
        }
      },
      scales,
    },
  });

  // Summary stats
  const validBest = bestPrices.filter(v => v != null);
  if (validBest.length > 0) {
    const current = validBest[validBest.length - 1];
    const firstVal = validBest[0];
    const hi = Math.max(...validBest);
    const lo = Math.min(...validBest);
    const change = ((current - firstVal) / firstVal * 100);
    const changeColor = change >= 0 ? 'var(--green)' : 'var(--red)';
    const totalVol = volumes.reduce((s, v) => s + v, 0);
    document.getElementById('phSummary').innerHTML = `
      <div class="ph-stat"><div class="ph-stat-label">Current</div><div class="ph-stat-val">${fmtMoney(current, 3)}</div></div>
      <div class="ph-stat"><div class="ph-stat-label">Change</div><div class="ph-stat-val" style="color:${changeColor};">${change >= 0 ? '+' : ''}${change.toFixed(1)}%</div></div>
      <div class="ph-stat"><div class="ph-stat-label">High</div><div class="ph-stat-val" style="color:var(--green);">${fmtMoney(hi, 3)}</div></div>
      <div class="ph-stat"><div class="ph-stat-label">Low</div><div class="ph-stat-val" style="color:var(--red);">${fmtMoney(lo, 3)}</div></div>
      ${totalVol > 0 ? `<div class="ph-stat"><div class="ph-stat-label">Volume</div><div class="ph-stat-val">${totalVol.toLocaleString()}</div></div>` : ''}
    `;
  } else {
    document.getElementById('phSummary').innerHTML = '';
  }
}

let holdings = [];
let tradeHistory = [];
let sortKey = 'name', sortDir = 1, currentFilter = '';
const REFRESH_BTN_HTML = document.getElementById('refreshBtn').innerHTML; // put back after a refresh

// ========================
// VAULT PRO — FEATURE GATING (Phase 4a)
// ========================
// Single source of truth for free vs Pro. Every gated feature routes through
// isPro() — NOTHING reads the override key directly. In Phase 4b, isPro()'s body
// swaps from "read local override" to "read validated Paddle licence token"
// (Paddle-native validation, webhook on Cloudflare Workers) with zero changes to
// any gated feature. The override flag stays respected for dev/preview use.
const PRO_OVERRIDE_KEY = 'cs2vault_pro_override';

// FEATURES map — the canonical list of every gateable capability and its tier.
// tier: 'free' (never gated) | 'pro' (gated behind isPro()).
const FEATURES = {
  // --- FREE: the core tracker ---
  holdings:        { tier: 'free', label: 'Holdings tracker' },
  playSkins:       { tier: 'free', label: 'Play Skins' },
  tradeHistory:    { tier: 'free', label: 'Trade History' },
  pricing:         { tier: 'free', label: 'Live pricing & refresh' },
  alerts:          { tier: 'free', label: 'Price alerts' },
  analytics:       { tier: 'free', label: 'Analytics' },
  healthReport:    { tier: 'free', label: 'Portfolio health' },
  csvImport:       { tier: 'free', label: 'CSV import' },
  ukTaxSummary:    { tier: 'free', label: 'UK CGT summary (on-screen)' },
  // --- PRO: the accounting & tax engine (the paywall) ---
  cashOut:         { tier: 'pro', label: 'Cash Out Calculator',
                     blurb: 'Model a full cashout — Steam sell → bridge skin → CSFloat sell → withdraw → cash — with the fee chain and a CGT estimate on the realised proceeds.' },
  csvExport:       { tier: 'pro', label: 'CSV export',
                     blurb: 'Export your holdings and trade history to CSV. Importing is always free — exporting your data out is a Vault Pro feature.' },
  multiJurisdiction: { tier: 'pro', label: 'Multi-jurisdiction tax engine (US / DE / CA)',
                       blurb: 'Unlock US (short/long-term), Germany (1-year exemption) and Canada (ACB, 50% inclusion) tax profiles, with holding-period classification and tax-currency reporting.' },
  taxReportExport:   { tier: 'pro', label: 'Tax report export',
                       blurb: 'Export the full per-jurisdiction CGT report — disposal schedule, holding-period columns, allowance/exemption lines — the document you hand your accountant.' },
  costBasisMethod:   { tier: 'pro', label: 'Cost-basis methods',
                       blurb: 'Choose your accounting methodology — FIFO or specific identification — instead of the default pooling.' },
  multiCurrencyDisplay: { tier: 'pro', label: 'Multi-currency display',
                          blurb: 'View your whole portfolio, P&L and analytics in any of 12 currencies, converted at live ECB rates. The app is fully usable in GBP on the free tier.' },
  multiCurrencyEntry:   { tier: 'pro', label: 'Multi-currency entry',
                          blurb: 'Record buys, sells and top-ups in any currency, converted to your base at the transaction-date FX rate with full provenance.' },
  storageUnitImport:    { tier: 'pro', label: 'Storage Unit import',
                          blurb: 'Read the contents of your Steam Storage Units directly — items invisible to every public inventory tool. Read-only, token-based login, nothing stored but an encrypted session.' },
};

// isPro() — the ONE check. Reads the local override for now (Phase 4a).
// Phase 4b replaces the body with a Paddle licence check; callers never change.
function isPro() {
  // Phase 4b precedence (highest → lowest):
  //   1. Dev/preview override (Settings toggle) — always wins, for dev & support.
  //   2. A validated Paddle licence (active, or within the offline grace window).
  //   3. An in-date no-card trial.
  // Any one being true unlocks Pro. The override is checked first so support can
  // always force-unlock regardless of licence/trial state.
  try {
    if (window._store[PRO_OVERRIDE_KEY] === 'true') return true;
  } catch (e) {}
  try { if (_licenceIsActive()) return true; } catch (e) {}
  try { if (_trialIsActive()) return true; } catch (e) {}
  return false;
}

// ========================
// VAULT PRO — PAYMENTS, LICENSING & TRIAL (Phase 4b)
// ========================
// Paddle (merchant of record) handles checkout + global tax. Licence validation
// is Paddle-native: a Cloudflare Worker receives Paddle webhooks and answers a
// single question — "is this licence key currently paid?" The app calls that
// Worker, caches the answer locally, and honours a ~14-day offline grace so a
// flaky connection never locks out a paying user. NO self-hosted licence server.
//
// ── EXTERNAL SETUP REQUIRED (see PADDLE-SETUP.md) ───────────────────────────
// Everything Rudi must paste in lives in PRO_CONFIG below. Until it's filled in,
// checkout shows a "not yet available" notice and validation no-ops gracefully
// (trial + override still work). Nothing here hardcodes a price — PRO_CONFIG
// carries display strings only; the real charge is whatever the Paddle price IDs
// are set to in the Paddle dashboard.
const PRO_CONFIG = {
  // ── Paddle (Billing / v2) ─────────────────────────────────────────────────
  // From Paddle dashboard → Developer Tools → Authentication / Catalog.
  paddleVendorToken: '',          // Paddle "client-side token" (starts live_ or test_)
  paddleEnvironment: 'sandbox',   // 'sandbox' while testing, 'production' when live
  priceIdMonthly:    '',          // Paddle price ID for the monthly plan (pri_...)
  priceIdAnnual:     '',          // Paddle price ID for the annual plan (pri_...)

  // ── Licence validation Worker (Cloudflare) ────────────────────────────────
  // The deployed Worker URL from PADDLE-SETUP.md, e.g.
  // 'https://cs2vault-licence.<your-subdomain>.workers.dev'. Leave blank to
  // disable network validation (trial/override still function).
  licenceApiBase: '',

  // ── Pricing DISPLAY ONLY (single source of truth for shown copy) ──────────
  // The actual amount charged is set by the Paddle price IDs above — these are
  // just the strings shown in-app. Agreed 28 Dec 2026.
  // Rudi finalises the number in Paddle; update these to match. DO NOT hardcode
  // a charge anywhere else.
  priceMonthlyDisplay: '£5.99 / mo ($6.99 outside the UK)',
  priceAnnualDisplay:  '£39 / yr ($49 outside the UK)',

  // ── Trial ─────────────────────────────────────────────────────────────────
  trialDays: 14,                  // no-card Pro trial length
  // ── Offline grace ─────────────────────────────────────────────────────────
  graceDays: 14,                  // keep Pro unlocked this long after last good check
  // ── Re-validation cadence ─────────────────────────────────────────────────
  revalidateHours: 24,            // how often to re-check a cached active licence
};
function proConfigured()  { return !!(PRO_CONFIG.paddleVendorToken && PRO_CONFIG.priceIdAnnual); }
function licenceApiReady() { return !!PRO_CONFIG.licenceApiBase; }

// ── Storage keys (loaded at launch via STORE_KEYS in index.html) ───────────
const LICENCE_KEY        = 'cs2vault_licence';        // user's licence key string
const LICENCE_STATE_KEY  = 'cs2vault_licence_state';  // cached validation JSON
const TRIAL_START_KEY    = 'cs2vault_trial_start';    // ISO date trial began

// ── Licence state cache shape ───────────────────────────────────────────────
// { status:'active'|'inactive', checkedAt:<ms>, key:<string>, plan:<string|null>,
//   cancelledAt:<ms|null> }
function _loadLicenceState() {
  try { return JSON.parse(window._store[LICENCE_STATE_KEY]) || null; }
  catch (e) { return null; }
}
function _saveLicenceState(state) {
  try { window._storeSet(LICENCE_STATE_KEY, JSON.stringify(state)); } catch (e) {}
}
function getLicenceKey() { try { return (window._store[LICENCE_KEY] || '').trim(); } catch (e) { return ''; } }

// True if we hold a licence the last check called 'active' AND that check is
// still within the offline-grace window. Network failures NEVER downgrade a
// previously-active user inside grace — that's the whole point.
function _licenceIsActive() {
  const st = _loadLicenceState();
  if (!st || st.status !== 'active') return false;
  if (!st.checkedAt) return false;
  const ageMs = Date.now() - st.checkedAt;
  const graceMs = PRO_CONFIG.graceDays * 86400000;
  return ageMs <= graceMs;
}

// ── Trial ───────────────────────────────────────────────────────────────────
// Starts automatically on first launch of a fresh install (set in initApp).
// A user who already paid never needs it; a returning free user keeps whatever
// days remain. Tampering is possible (local clock) but this is a low-value,
// honour-system trial — acceptable for a solo indie product.
function _trialStartMs() {
  const iso = window._store[TRIAL_START_KEY];
  if (!iso) return null;
  const ms = Date.parse(iso);
  return isNaN(ms) ? null : ms;
}
function ensureTrialStarted() {
  // Only begin a trial for genuinely fresh installs, and only once.
  if (_trialStartMs() != null) return;
  try {
    if (typeof isFreshInstall === 'function' && !isFreshInstall()) return;
  } catch (e) {}
  try { window._storeSet(TRIAL_START_KEY, new Date().toISOString()); } catch (e) {}
}
function trialDaysLeft() {
  const start = _trialStartMs();
  if (start == null) return 0;
  const elapsedDays = (Date.now() - start) / 86400000;
  return Math.max(0, Math.ceil(PRO_CONFIG.trialDays - elapsedDays));
}
function _trialIsActive() { return trialDaysLeft() > 0; }

// What's unlocking Pro right now? For UI copy. Order mirrors isPro().
function proStatus() {
  let override = false;
  try { override = window._store[PRO_OVERRIDE_KEY] === 'true'; } catch (e) {}
  if (override) return { tier: 'pro', reason: 'override' };
  if (_licenceIsActive()) {
    const st = _loadLicenceState();
    return { tier: 'pro', reason: 'licence', plan: st && st.plan || null };
  }
  if (_trialIsActive()) return { tier: 'pro', reason: 'trial', daysLeft: trialDaysLeft() };
  // Expired licence (out of grace) vs expired trial vs never-pro — useful for copy.
  const st = _loadLicenceState();
  if (st && st.status === 'active') return { tier: 'free', reason: 'grace-expired' };
  if (_trialStartMs() != null) return { tier: 'free', reason: 'trial-expired' };
  return { tier: 'free', reason: 'free' };
}

// ── Paddle checkout ─────────────────────────────────────────────────────────
// Opens Paddle's hosted checkout in the user's browser (via the existing
// shell.openExternal window-open handler — any <a target="_blank"> or
// window.open already routes there). We use Paddle's "pay link" hosted page so
// no Paddle.js bundle is needed inside the Electron renderer (keeps CSP simple
// and avoids shipping their SDK). The licence key Paddle issues post-purchase is
// emailed to the customer; they paste it into Settings → Activate.
function startProCheckout(plan) {
  if (!proConfigured()) {
    toast('Vault Pro isn\'t on sale yet.', 'info');
    return;
  }
  const priceId = plan === 'monthly' ? PRO_CONFIG.priceIdMonthly : PRO_CONFIG.priceIdAnnual;
  if (!priceId) { toast('That plan isn\'t configured in PRO_CONFIG yet.', 'warn'); return; }
  // Paddle Billing hosted checkout deep link. The customer completes payment in
  // their browser; Paddle fulfils + emails the licence key (Worker-generated).
  const env = PRO_CONFIG.paddleEnvironment === 'production' ? 'buy' : 'sandbox-buy';
  const url = 'https://' + env + '.paddle.com/checkout/' + encodeURIComponent(priceId);
  try { window.open(url, '_blank'); }
  catch (e) { toast('Could not open the checkout window.', 'error'); }
  toast('Opening Paddle checkout in your browser. After paying, paste the licence key from your email into Settings → Activate.', 'info');
}

// Open a bundled legal page (privacy / terms) in the user's browser. The files
// ship in the app's legal/ folder; we resolve their on-disk path via the same
// window-open handler that powers external links.
function openLegal(which) {
  const file = which === 'terms' ? 'terms.html' : 'privacy.html';
  // legal/ sits next to src/ in the packaged app. Build a file:// URL relative
  // to the running index.html so it works both packaged and in dev.
  try {
    const base = window.location.href.replace(/\/src\/index\.html.*$/, '/');
    window.open(base + 'legal/' + file, '_blank');
  } catch (e) {
    toast('Could not open the document.', 'error');
  }
}

// ── Licence activation + validation ─────────────────────────────────────────
// Called when the user pastes a licence key, and on launch for a stored key.
// Talks to the Cloudflare Worker: GET {licenceApiBase}/validate?key=...&product=cs2vault
// Worker replies { active:true|false, plan, cancelledAt }. On a network error we
// DO NOT change a within-grace active state (offline grace). Returns a result
// object for the caller to surface; never throws.
async function validateLicence(key, opts) {
  opts = opts || {};
  key = (key || getLicenceKey()).trim();
  if (!key) return { ok: false, status: 'no-key' };
  if (!licenceApiReady()) {
    // No Worker configured yet: accept the key locally as "pending" so the user
    // isn't blocked during setup, but mark it so we re-check once the URL exists.
    const pending = { status: 'active', checkedAt: Date.now(), key: key, plan: 'unverified', cancelledAt: null, pending: true };
    _saveLicenceState(pending);
    try { window._storeSet(LICENCE_KEY, key); } catch (e) {}
    return { ok: true, status: 'pending-no-api', state: pending };
  }
  const base = PRO_CONFIG.licenceApiBase.replace(/\/+$/, '');
  const url = base + '/validate?key=' + encodeURIComponent(key) + '&product=cs2vault';
  try {
    const res = await window.cs2vault.fetch(url, { 'Accept': 'application/json' });
    let data = {};
    try { data = JSON.parse(res.body || '{}'); } catch (e) { data = {}; }
    if (res.status >= 200 && res.status < 300 && typeof data.active === 'boolean') {
      const state = {
        status: data.active ? 'active' : 'inactive',
        checkedAt: Date.now(),
        key: key,
        plan: data.plan || null,
        cancelledAt: data.cancelledAt || null,
      };
      _saveLicenceState(state);
      try { window._storeSet(LICENCE_KEY, key); } catch (e) {}
      return { ok: true, status: state.status, state: state };
    }
    // Bad/blank response: treat as a soft failure (keep grace), unless the
    // Worker explicitly said the key is unknown (404).
    if (res.status === 404) {
      const state = { status: 'inactive', checkedAt: Date.now(), key: key, plan: null, cancelledAt: null };
      _saveLicenceState(state);
      return { ok: true, status: 'inactive', state: state };
    }
    return { ok: false, status: 'bad-response', httpStatus: res.status };
  } catch (e) {
    // Network failure — DO NOT touch cached state (offline grace protects us).
    return { ok: false, status: 'network-error' };
  }
}

// Re-validate a stored active licence on launch, but not more than once per
// revalidateHours, and never blocking the UI. Safe to call fire-and-forget.
async function refreshLicenceIfDue() {
  const key = getLicenceKey();
  if (!key) return;
  const st = _loadLicenceState();
  const dueMs = PRO_CONFIG.revalidateHours * 3600000;
  if (st && st.checkedAt && (Date.now() - st.checkedAt) < dueMs && !st.pending) return;
  await validateLicence(key, { silent: true });
  try { syncProUI(); } catch (e) {}
}

// User pasted a key in Settings → Activate. Validate + refresh all tier UI.
async function activateLicenceFromInput() {
  const input = document.getElementById('licenceKeyInput');
  const key = input ? (input.value || '').trim() : '';
  if (!key) { toast('Paste your licence key first.', 'warn'); return; }
  toast('Checking licence…', 'info');
  const r = await validateLicence(key);
  if (r.ok && r.status === 'active') {
    toast('Licence active — Vault Pro unlocked. Thank you!', 'success');
  } else if (r.ok && r.status === 'pending-no-api') {
    toast('Licence saved. Online validation will run once the licence server URL is configured.', 'info');
  } else if (r.ok && r.status === 'inactive') {
    toast('That licence key isn\'t active. If you just paid, give it a minute and try again.', 'warn');
  } else if (r.status === 'network-error') {
    toast('Could not reach the licence server. Check your connection and retry.', 'error');
  } else {
    toast('Licence check failed (' + (r.status || 'unknown') + '). Try again shortly.', 'error');
  }
  try { setProSurfaces(); } catch (e) {}
}

// Remove a stored licence (sign out of Pro on this machine).
async function deactivateLicence() {
  if (!(await confirmDialog({ title: 'Remove licence', ok: 'Remove', danger: true, message: 'Remove the licence from this machine? You can re-activate with the same key anytime.' }))) return;
  try { window._storeSet(LICENCE_KEY, ''); } catch (e) {}
  _saveLicenceState({ status: 'inactive', checkedAt: Date.now(), key: '', plan: null, cancelledAt: null });
  toast('Licence removed from this machine.', 'info');
  try { setProSurfaces(); } catch (e) {}
}

// Re-sync everything that changes between tiers (shared by override + licence).
function setProSurfaces() {
  try { syncProUI(); } catch (e) {}
  try { syncCostBasisSettingsUI(); } catch (e) {}
  try { populateCcySelects(); } catch (e) {}
  try { syncDisplayCcyLock(); } catch (e) {}
  try { syncJurisdictionLock(); } catch (e) {}
  try { renderHistory(); } catch (e) {}
  try { renderHoldings(); updateStats(); } catch (e) {}
  try { renderSkins(); } catch (e) {}
}

// True if a given feature key is currently usable by this user.
function featureUnlocked(key) {
  const f = FEATURES[key];
  if (!f) return true;            // unknown key → fail open (never gate by accident)
  if (f.tier === 'free') return true;
  return isPro();
}

// Dev/preview toggle (Settings) — flips the whole app between locked/unlocked
// so both states are visible without any payment system. Phase 4b keeps this as
// a dev override layered on top of the real licence check.
function syncProUI() {
  const t = document.getElementById('proOverrideToggle');
  if (t) { try { t.checked = window._store[PRO_OVERRIDE_KEY] === 'true'; } catch (e) {} }
  const ps = (function(){ try { return proStatus(); } catch (e) { return { tier: isPro() ? 'pro' : 'free', reason: 'free' }; } })();
  const badge = document.getElementById('proTierBadge');
  if (badge) {
    let txt = ps.tier === 'pro' ? 'PRO' : 'FREE';
    if (ps.tier === 'pro' && ps.reason === 'trial') txt = 'PRO · TRIAL';
    badge.textContent = txt;
    badge.className = 'pro-tier-badge ' + (ps.tier === 'pro' ? 'is-pro' : 'is-free');
  }
  try { syncLicenceUI(ps); } catch (e) {}
  try { syncProButtons(); } catch (e) {}
}

// Update the licence/checkout/activation block in Settings to match state.
function syncLicenceUI(ps) {
  ps = ps || proStatus();
  const statusEl = document.getElementById('licenceStatusLine');
  if (statusEl) {
    let msg = '';
    if (ps.reason === 'override') {
      msg = 'Pro features are unlocked on this computer.';
    } else if (ps.reason === 'licence') {
      msg = 'Licence active' + (ps.plan ? ' (' + escHtml(ps.plan) + ' plan)' : '') + ' — thank you for supporting Vault Pro.';
    } else if (ps.reason === 'trial') {
      msg = 'Free Pro trial — ' + ps.daysLeft + ' day' + (ps.daysLeft === 1 ? '' : 's') + ' remaining. No card needed.';
    } else if (ps.reason === 'grace-expired') {
      msg = 'Your licence couldn\'t be confirmed recently and the offline grace period has lapsed. Reconnect and re-activate to restore Pro.';
    } else if (ps.reason === 'trial-expired') {
      msg = 'Your free trial has ended. Upgrade to Vault Pro to keep the accounting & tax engine.';
    } else {
      msg = 'You\'re on the free tier. Upgrade to Vault Pro for the multi-jurisdiction tax engine, report export, cost-basis methods and multi-currency.';
    }
    statusEl.innerHTML = msg;
  }
  // Show the key field's current value (masked-ish — just the stored key).
  const keyInput = document.getElementById('licenceKeyInput');
  if (keyInput && !keyInput.value) { try { keyInput.value = getLicenceKey(); } catch (e) {} }
  // Pricing display strings.
  const pm = document.getElementById('proPriceMonthly');
  if (pm) pm.textContent = PRO_CONFIG.priceMonthlyDisplay;
  const pa = document.getElementById('proPriceAnnual');
  if (pa) pa.textContent = PRO_CONFIG.priceAnnualDisplay;
  // If checkout isn't configured yet, show a setup notice in place of buttons.
  const notice = document.getElementById('checkoutSetupNotice');
  const buyRow = document.getElementById('checkoutButtonsRow');
  const configured = (function(){ try { return proConfigured(); } catch (e) { return false; } })();
  if (notice) notice.style.display = configured ? 'none' : 'block';
  if (buyRow) buyRow.style.display = configured ? 'flex' : 'none';
}

// Show/hide the inline PRO badge on each gated toolbar button by tier.
function syncProButtons() {
  const map = {
    proBadgeExportCSV:  'csvExport',
    proBadgeExportHist: 'csvExport',
    proBadgeCashOut:    'cashOut',
    proBadgeCGTReport:  'taxReportExport',
    proBadgeStorageUnits: 'storageUnitImport',
  };
  Object.keys(map).forEach(id => {
    const el = document.getElementById(id);
    if (el) el.style.display = featureUnlocked(map[id]) ? 'none' : 'inline-block';
  });
}

// Standard lock-panel HTML for a gated feature (badge + explanation, no popups).
// Used inline where a Pro feature would otherwise render.
function proLockPanel(featureKey) {
  const f = FEATURES[featureKey] || {};
  const blurb = f.blurb || 'This is a Vault Pro feature.';
  return '<div class="pro-lock">'
    + '<div class="pro-lock-badge">◆ PRO</div>'
    + '<div class="pro-lock-body">'
    +   '<div class="pro-lock-title">' + escHtml(f.label || 'Vault Pro') + '</div>'
    +   '<div class="pro-lock-blurb">' + escHtml(blurb) + '</div>'
    +   '<div class="pro-lock-hint">Available in Vault Pro. See Settings.</div>'
    + '</div></div>';
}

// Small inline "PRO" badge for labels/option text.


// One-line non-naggy toast pointing at the locked feature (used when a free user
// interacts with a gated control). Not a popup — uses the existing toast system.
function showProToast(featureKey) {
  const f = FEATURES[featureKey] || {};
  toast((f.label || 'This') + ' is part of Vault Pro. See Settings.', 'info');
}

// Disable/enable the Settings display-currency dropdown by tier, clamping to GBP
// when locked. Lock visual handled by a small PRO badge in the heading (HTML).
function syncDisplayCcyLock() {
  const sel = document.getElementById('settingsDisplayCcy');
  const lock = document.getElementById('displayCcyProBadge');
  const unlocked = featureUnlocked('multiCurrencyDisplay');
  if (sel) {
    if (!unlocked) sel.value = 'GBP';
    sel.disabled = !unlocked;
    sel.style.opacity = unlocked ? '1' : '0.55';
  }
  if (lock) lock.style.display = unlocked ? 'none' : 'inline-block';
}

// Disable/enable the Settings jurisdiction dropdown's non-UK options by tier.
function syncJurisdictionLock() {
  const sel = document.getElementById('settingsJurisdiction');
  const lock = document.getElementById('jurisdictionProBadge');
  const unlocked = featureUnlocked('multiJurisdiction');
  if (sel) {
    Array.from(sel.options).forEach(o => {
      if (o.value !== 'UK') { o.disabled = !unlocked; }
    });
    if (!unlocked) sel.value = 'UK';
  }
  if (lock) lock.style.display = unlocked ? 'none' : 'inline-block';
}

// ========================
// FIRST-RUN ONBOARDING WIZARD (Phase 4a)
// ========================
// Runs ONCE on a genuinely fresh install. Skippable, never blocks the app, never
// shows again once completed or skipped (cs2vault_onboarded flag). Reuses the
// existing settings storage keys/setters — no duplicated logic. Display currency
// and tax jurisdiction are written as the user's stored PREFERENCE even on the
// free tier (the getters clamp them to GBP/UK at render time), so the choice is
// honoured automatically if the user later upgrades to Pro.

let _obStep = 1;
const _OB_LAST_STEP = 4;

function maybeStartOnboarding() {
  if (!isFreshInstall()) return;
  if (hasOnboarded()) return;
  startOnboarding();
}

function startOnboarding() {
  _obStep = 1;
  // Populate the wizard currency dropdown from the canonical list.
  const ccy = document.getElementById('obDisplayCcy');
  if (ccy && !ccy.options.length && Array.isArray(SUPPORTED_CURRENCIES)) {
    SUPPORTED_CURRENCIES.forEach(c => {
      const o = document.createElement('option');
      o.value = c.code; o.textContent = c.label || c.code;
      ccy.appendChild(o);
    });
    ccy.value = 'GBP';
  }
  // Reflect any already-stored values (defensive — usually none on fresh install).
  const jur = document.getElementById('obJurisdiction');
  if (jur) jur.value = window._store[TAX_JURISDICTION_KEY] || 'UK';
  const ak = document.getElementById('obApiKey');
  if (ak) ak.value = window._store['cs2vault_apikey'] || '';
  const pk = document.getElementById('obPricempireKey');
  if (pk) pk.value = window._store[PRICEMPIRE_KEY_STORE] || '';
  _obShowStep(1);
  const ov = document.getElementById('onboardModal');
  if (ov) ov.classList.add('open');
}

function _obShowStep(n) {
  _obStep = n;
  for (let i = 1; i <= _OB_LAST_STEP; i++) {
    const s = document.getElementById('obStep' + i);
    if (s) s.style.display = (i === n) ? 'block' : 'none';
  }
  // Progress dots
  for (let i = 1; i <= _OB_LAST_STEP; i++) {
    const d = document.getElementById('obDot' + i);
    if (d) d.className = 'ob-dot' + (i === n ? ' active' : (i < n ? ' done' : ''));
  }
  // Back button hidden on step 1
  const back = document.getElementById('obBackBtn');
  if (back) back.style.visibility = (n === 1) ? 'hidden' : 'visible';
  // Next button label: "Finish" on the last step
  const next = document.getElementById('obNextBtn');
  if (next) next.textContent = (n === _OB_LAST_STEP) ? 'Finish' : 'Next';
}

function obNext() {
  if (_obStep < _OB_LAST_STEP) { _obShowStep(_obStep + 1); return; }
  obFinish();
}

function obBack() {
  if (_obStep > 1) _obShowStep(_obStep - 1);
}

// Persist whatever the user entered, mark onboarded, close. Each field is
// optional — a blank field just leaves the existing/default value.
function obFinish() {
  try {
    const ccy = document.getElementById('obDisplayCcy');
    if (ccy && ccy.value) {
      // Store the preference directly (bypasses the Pro gate on setDisplayCurrency
      // so the choice survives a later upgrade; getDisplayCurrency() still clamps
      // free users to GBP at render time).
      window._storeSet(DISPLAY_CCY_KEY, ccy.value);
    }
    const jur = document.getElementById('obJurisdiction');
    if (jur && jur.value && JURISDICTION_METHODS[jur.value]) {
      window._storeSet(TAX_JURISDICTION_KEY, jur.value);
      if (jur.value === 'UK') window._storeSet(COST_BASIS_KEY, 'pooling');
      else window._storeSet(COST_BASIS_KEY, JURISDICTION_METHODS[jur.value]);
    }
    const ak = document.getElementById('obApiKey');
    if (ak && ak.value.trim()) saveApiKey(ak.value.trim());
    const pk = document.getElementById('obPricempireKey');
    if (pk && pk.value.trim()) window._storeSet(PRICEMPIRE_KEY_STORE, pk.value.trim());
  } catch (e) { console.warn('[onboarding] save failed:', e); }
  _finishOnboardingCommon();
  toast('Setup complete — welcome to CS2 Vault', 'success');
}

function obSkip() {
  _finishOnboardingCommon();
}

// Shared close path — set the flag, re-init currency display, refresh settings UI.
function _finishOnboardingCommon() {
  window._storeSet(ONBOARDED_KEY, 'true');
  const ov = document.getElementById('onboardModal');
  if (ov) ov.classList.remove('open');
  // Apply the chosen settings to the live UI.
  try { initDisplayCurrency().then(() => { try { renderHoldings(); updateStats(); renderSkins(); } catch(e){} }); } catch(e){}
  try { syncCostBasisSettingsUI(); } catch(e){}
  try { syncJurisdictionLock(); } catch(e){}
  try { syncDisplayCcyLock(); } catch(e){}
  try {
    const apiEl = document.getElementById('apiKeyInput');
    if (apiEl) apiEl.value = getApiKey() || '';
    const sApi = document.getElementById('settingsApiKey');
    if (sApi) sApi.value = getApiKey() || '';
  } catch(e){}
  try { checkApiStatus(); } catch(e){}
}

// Allow re-running the wizard from Settings (e.g. to reconfigure) — does not
// touch the onboarded flag's "never auto-show again" guarantee.
function reopenOnboarding() {
  startOnboarding();
}

// ========================
// API KEY
// ========================
function getApiKey() { return window._store['cs2vault_apikey'] || ''; }
function saveApiKey(key) {
  window._storeSet('cs2vault_apikey', key.trim());
  checkApiStatus();
}
function checkApiStatus() {
  const key = getApiKey();
  if (!key) {
    document.getElementById('apiStatus').className = 'status-dot offline';
    document.getElementById('apiStatusText').textContent = 'Add your CSFloat key';
    return;
  }
  window.cs2vault.fetch('https://csfloat.com/api/v1/me', { 'Authorization': key })
    .then(r => {
      const ok = r.ok;
      document.getElementById('apiStatus').className = ok ? 'status-dot' : 'status-dot offline';
      document.getElementById('apiStatusText').textContent = ok ? 'CSFloat connected' : 'API key not working';
    })
    .catch(() => {
      document.getElementById('apiStatus').className = 'status-dot offline';
      document.getElementById('apiStatusText').textContent = 'CSFloat offline';
    });
}

// ========================
// CSFLOAT PRICING
// ========================
// ========================
// FX LAYER (v2.9.0 — Phase 1 multi-currency foundation)
// Base currency is GBP: all stored amounts (buyPrice, sellPrice, gross, fees,
// price log, snapshots) remain GBP. Records carry provenance fields
// (origCurrency, origAmount, fxRate = orig→GBP at the TRANSACTION DATE).
// Display currency converts base→display at the live rate for rendering only.
// CGT / Trade History / exports are ALWAYS GBP (UK tax currency).
// ========================
const FX_CACHE_KEY = 'cs2vault_fx_cache';        // { "YYYY-MM-DD|FROM|TO": rate } — historical rates never change, cached forever
const DISPLAY_CCY_KEY = 'cs2vault_display_currency';
const SUPPORTED_CURRENCIES = [
  { code:'GBP', sym:'£',   label:'GBP — British Pound' },
  { code:'USD', sym:'$',   label:'USD — US Dollar' },
  { code:'EUR', sym:'€',   label:'EUR — Euro' },
  { code:'CAD', sym:'CA$', label:'CAD — Canadian Dollar' },
  { code:'AUD', sym:'A$',  label:'AUD — Australian Dollar' },
  { code:'CHF', sym:'CHF ',label:'CHF — Swiss Franc' },
  { code:'JPY', sym:'¥',   label:'JPY — Japanese Yen' },
  { code:'PLN', sym:'zł',  label:'PLN — Polish Złoty' },
  { code:'SEK', sym:'kr',  label:'SEK — Swedish Krona' },
  { code:'NOK', sym:'kr',  label:'NOK — Norwegian Krone' },
  { code:'DKK', sym:'kr',  label:'DKK — Danish Krone' },
  { code:'CNY', sym:'CN¥', label:'CNY — Chinese Yuan' },
];
function curSymOf(code) {
  const c = SUPPORTED_CURRENCIES.find(x => x.code === code);
  return c ? c.sym : (code + ' ');
}
// Fill all currency <select>s (entry selects show codes; settings shows full labels)
function populateCcySelects() {
  const entryUnlocked = featureUnlocked('multiCurrencyEntry');
  ['itemBuyCcy','skinBuyCcy','sellCcy','listCcy','topupCcy','orderBuyCcy','steamImportCcy','suImportCcy'].forEach(id => {
    const el = document.getElementById(id);
    if (!el) return;
    // Rebuild each time so toggling the Pro override re-locks/unlocks entry.
    el.innerHTML = '';
    if (entryUnlocked) {
      SUPPORTED_CURRENCIES.forEach(c => {
        const o = document.createElement('option');
        o.value = c.code; o.textContent = c.code;
        el.appendChild(o);
      });
      el.disabled = false;
      el.style.opacity = '1';
      el.title = '';
    } else {
      // Free tier: GBP only, locked. Entry stays fully functional in GBP.
      const o = document.createElement('option');
      o.value = 'GBP'; o.textContent = 'GBP';
      el.appendChild(o);
      el.disabled = true;
      el.style.opacity = '0.55';
      el.title = 'Multi-currency entry is a Vault Pro feature';
    }
    el.value = 'GBP';
  });
  const s = document.getElementById('settingsDisplayCcy');
  if (s && !s.options.length) {
    SUPPORTED_CURRENCIES.forEach(c => {
      const o = document.createElement('option');
      o.value = c.code; o.textContent = c.label;
      s.appendChild(o);
    });
    s.value = getDisplayCurrency();
  }
}

let _displayCcy = 'GBP';   // loaded in initDisplayCurrency()
let _displayRate = 1;      // GBP -> display, live rate; 1 while GBP or until fetched

const _fxInflight = {};    // in-flight promise memo keyed "date|from|to" ('live' for current)

function loadFxCache() { try { return JSON.parse(window._store[FX_CACHE_KEY]) || {}; } catch { return {}; } }
function saveFxCacheEntry(key, rate) {
  try { const c = loadFxCache(); c[key] = rate; window._storeSet(FX_CACHE_KEY, JSON.stringify(c)); } catch(e){}
}

// getRate(from, to, date?) — date 'YYYY-MM-DD' = historical (frankfurter.app, ECB,
// cached permanently); no date = live rate (frankfurter latest, er-api fallback).
async function getRate(from, to, date) {
  if (from === to) return 1;
  const isHist = !!(date && date < todayStr());
  const key = (isHist ? date : 'live') + '|' + from + '|' + to;
  if (isHist) {
    const cached = loadFxCache()[key];
    if (cached) return cached;
  }
  if (_fxInflight[key]) return _fxInflight[key];
  _fxInflight[key] = (async () => {
    let rate = null;
    // Primary: frankfurter.app (ECB rates, no key, supports historical)
    try {
      const path = isHist ? date : 'latest';
      const r = await window.cs2vault.fetch('https://api.frankfurter.app/' + path + '?from=' + from + '&to=' + to);
      if (r.ok) { const d = JSON.parse(r.body); rate = d.rates && d.rates[to] ? d.rates[to] : null; }
    } catch(e) {}
    // Fallback: open.er-api.com (live only — cross via its base table)
    if (!rate) {
      try {
        const r = await window.cs2vault.fetch('https://open.er-api.com/v6/latest/' + from);
        if (r.ok) { const d = JSON.parse(r.body); rate = d.rates && d.rates[to] ? d.rates[to] : null; }
      } catch(e) {}
    }
    if (rate) {
      if (isHist) saveFxCacheEntry(key, rate);
      console.log('[FX] ' + from + '->' + to + (isHist ? ' @ ' + date : ' (live)') + ': ' + rate);
    } else {
      console.warn('[FX] No rate for ' + from + '->' + to + (isHist ? ' @ ' + date : '') + ' — both sources failed');
    }
    delete _fxInflight[key];
    return rate;
  })();
  return _fxInflight[key];
}

// Display currency
function getDisplayCurrency() {
  // Multi-currency display is Pro — free users always render in GBP, even if a
  // value was stored while Pro (e.g. via the preview override) and later locked.
  if (!featureUnlocked('multiCurrencyDisplay')) return 'GBP';
  return window._store[DISPLAY_CCY_KEY] || 'GBP';
}
async function initDisplayCurrency() {
  _displayCcy = getDisplayCurrency();
  if (_displayCcy !== 'GBP') {
    const r = await getRate('GBP', _displayCcy);
    _displayRate = r || 1;
    if (!r) { _displayCcy = 'GBP'; toast('FX rate unavailable — showing GBP', 'info'); }
  } else {
    _displayRate = 1;
  }
  const sel = document.getElementById('settingsDisplayCcy');
  if (sel) sel.value = _displayCcy;
}
async function setDisplayCurrency(code) {
  if (!featureUnlocked('multiCurrencyDisplay')) {
    const sel = document.getElementById('settingsDisplayCcy');
    if (sel) sel.value = 'GBP';
    showProToast('multiCurrencyDisplay');
    return;
  }
  window._storeSet(DISPLAY_CCY_KEY, code);
  await initDisplayCurrency();
  // Re-render everything money-bearing on the current tab set
  try { renderHoldings(); updateStats(); } catch(e){}
  try { renderSkins(); } catch(e){}
  try { renderAlerts(); } catch(e){}
  try { if (typeof renderAnalytics === 'function') renderAnalytics(); } catch(e){}
  toast('Display currency: ' + code + (code !== 'GBP' ? ' (tax figures stay GBP)' : ''), 'success');
}

// Central money formatter — takes a BASE-GBP value, renders in display currency.
// dp: decimal places (JPY forced to 0). Negative renders as -£3.20.
function fmtMoney(v, dp) {
  if (v == null || isNaN(v)) return '—';
  if (dp == null) dp = 2;
  const conv = Number(v) * _displayRate;
  if (_displayCcy === 'JPY') dp = 0;
  const sym = curSymOf(_displayCcy);
  return (conv < 0 ? '-' : '') + sym + Math.abs(conv).toLocaleString('en-GB', { minimumFractionDigits: dp, maximumFractionDigits: dp });
}
// GBP-locked formatter for tax/accounting surfaces (CGT, trade history, exports)
function fmtGBP(v, dp) {
  if (v == null || isNaN(v)) return '—';
  if (dp == null) dp = 2;
  return (v < 0 ? '-' : '') + '£' + Math.abs(Number(v)).toLocaleString('en-GB', { minimumFractionDigits: dp, maximumFractionDigits: dp });
}
// Localised variant (thousands separators) for chart axes/tooltips
function fmtMoneyLoc(v, dp) {
  if (v == null || isNaN(v)) return '—';
  if (dp == null) dp = 2;
  const conv = Number(v) * _displayRate;
  if (_displayCcy === 'JPY') dp = 0;
  const sym = curSymOf(_displayCcy);
  return (conv < 0 ? '-' : '') + sym + Math.abs(conv).toLocaleString('en-GB', { minimumFractionDigits: dp, maximumFractionDigits: dp });
}
// GBP-locked with thousands separators (Trade History table)
function fmtGBPLoc(v, dp) {
  if (v == null || isNaN(v)) return '—';
  if (dp == null) dp = 2;
  return (v < 0 ? '-' : '') + '£' + Math.abs(Number(v)).toLocaleString('en-GB', { minimumFractionDigits: dp, maximumFractionDigits: dp });
}
// '2026-12-24' -> '24 Dec 2026' for display. Anything else is returned as is.
function fmtDay(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso || '');
  const mon = m && ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'][m[2] - 1];
  return mon ? Number(m[3]) + ' ' + mon + ' ' + m[1] : (iso || '—');
}
// Convert an amount entered in `ccy` on `date` to base GBP. Returns { base, fxRate } or null on FX failure.
async function toBaseGBP(amount, ccy, date) {
  if (!ccy || ccy === 'GBP') return { base: amount, fxRate: 1 };
  const r = await getRate(ccy, 'GBP', date || todayStr());
  if (!r) return null;
  return { base: amount * r, fxRate: r };
}

// Legacy wrapper — USD->GBP live rate for the CSFloat lane (prices come back in USD cents)
let _gbpRate = null;
let _gbpRatePromise = null; // kept: refresh paths reset these to force a re-fetch per bulk run
async function getGBPRate() {
  if (_gbpRate) return _gbpRate;
  if (_gbpRatePromise) return _gbpRatePromise;
  _gbpRatePromise = (async () => {
    _gbpRate = (await getRate('USD', 'GBP')) || 0.79;
    return _gbpRate;
  })();
  return _gbpRatePromise;
}

// Sticker index overrides for items CSFloat can't find by name
const STICKER_INDEXES = {
  'Sticker | Hypnoteyes (Holo)':            7921,
  'Sticker | From the Deep (Holo)':         4647,
  'Sticker | From the Deep (Glitter)':      7914,
  'Sticker | High Heat (Holo)':             7885,
  'Sticker | Chompers (Holo)':              4580,
  'Sticker | Clown Nose (Holo)':            7906,
  'Sticker | Blinky (Holo)':               4577,
  'Sticker | Flex (Holo)':                 7905,
  'Sticker | Glare (Holo)':                4648,
  'Sticker | Ribbon Tie (Holo)':           7911,
  'Sticker | Fly High (Holo)':             4590,
  'Sticker | Taste Buddy (Holo)':          7916,
  'Sticker | Bolt Strike':                 7882,
  'Sticker | Bolt Charge':                 7883,
  'Sticker | Boom Trail':                  7895,
  'Sticker | Boom Trail (Glitter)':        7900,
  'Sticker | High Heat':                   7885,
  // Legacy aliases — Elemental Craft papers were wrongly stored with "(Holo)" pre-v2.5.1
  'Sticker | Bolt Strike (Holo)':          7882,
  'Sticker | Bolt Charge (Holo)':          7883,
  'Sticker | Boom Trail (Holo)':           7895,
};

// Pattern ranges for charm variants
const CHARM_PATTERNS = {
  'Die-cast AK (Gold)':   { base: 'Charm | Die-cast AK', min: 0,     max: 10000  },
  'Die-cast AK (Orange)': { base: 'Charm | Die-cast AK', min: 10000, max: 20000  },
  'Die-cast AK (Red)':    { base: 'Charm | Die-cast AK', min: 20000, max: 24000  },
  'Die-cast AK (Blue)':   { base: 'Charm | Die-cast AK', min: 87000, max: 100000 },
  'Diamond Dog (Low ID)': { base: 'Charm | Diamond Dog', min: 0,     max: 10000  },
  'Diamond Dog':          { base: 'Charm | Diamond Dog', min: 10000, max: 100000 },
};

// Items that need def_index+paint_index lookup (not findable by market_hash_name on CSFloat)
const DEF_INDEX_ITEMS = {
  'FAMAS | Halftone Wash (Factory New)':   { def_index: 10,  paint_index: 882, max_float: 0.07 },
  'Galil AR | NV (Factory New)':           { def_index: 13,  paint_index: 939, max_float: 0.07 },
};

async function fetchCSFloatPrices(marketHashName, itemName) {
  if (!marketHashName) return null;
  const apiKey = getApiKey();
  if (!apiKey) { toast('Enter your CSFloat API key top right', 'error'); return null; }
  const gbpRate = await getGBPRate();

  // Check if this is a Die-cast AK colour variant
  const charmPattern = itemName ? CHARM_PATTERNS[itemName] : null;
  let url;
  if (charmPattern) {
    const encoded = encodeURIComponent(charmPattern.base);
    url = `https://csfloat.com/api/v1/listings?market_hash_name=${encoded}&limit=10&sort_by=lowest_price&type=buy_now&min_keychain_pattern=${charmPattern.min}&max_keychain_pattern=${charmPattern.max}`;
    console.log(`[CSFloat] Fetching ${itemName} with pattern range ${charmPattern.min}-${charmPattern.max}`);
  } else {
    const encoded = encodeURIComponent(marketHashName);
    // Use sticker_index for items that CSFloat can't find by name
    const stickerIdx = STICKER_INDEXES[marketHashName];
    if (stickerIdx) {
      url = `https://csfloat.com/api/v1/listings?sticker_index=${stickerIdx}&limit=10&sort_by=lowest_price&type=buy_now`;
      console.log(`[CSFloat] Using sticker_index=${stickerIdx} for ${marketHashName}`);
    } else if (DEF_INDEX_ITEMS[marketHashName]) {
      const d = DEF_INDEX_ITEMS[marketHashName];
      url = `https://csfloat.com/api/v1/listings?def_index=${d.def_index}&paint_index=${d.paint_index}&max_float=${d.max_float}&limit=10&sort_by=lowest_price`;
      console.log(`[CSFloat] Using def_index=${d.def_index}&paint_index=${d.paint_index} for ${marketHashName}`);
    } else {
      url = `https://csfloat.com/api/v1/listings?market_hash_name=${encoded}&limit=10&sort_by=lowest_price&type=buy_now`;
    }
  }

  try {
    let res = await window.cs2vault.fetch(url, { 'Authorization': apiKey });
    res.json = () => Promise.resolve(JSON.parse(res.body)); res.ok = res.status >= 200 && res.status < 300;
    console.log(`[CSFloat] ${res.status} for ${itemName || marketHashName}`);
    if (res.status === 429) {
      console.warn(`[CSFloat] Rate limited for ${itemName || marketHashName}, waiting 5s...`);
      await sleep(5000);
      res = await window.cs2vault.fetch(url, { 'Authorization': apiKey });
      res.json = () => Promise.resolve(JSON.parse(res.body)); res.ok = res.status >= 200 && res.status < 300;
      console.log(`[CSFloat] Retry ${res.status} for ${itemName || marketHashName}`);
    }
    if (!res.ok) {
      if (res.status === 401 || res.status === 403) toast('CSFloat API key rejected', 'error');
      return null;
    }
    const data = await res.json();
    let listings = data.data || [];
    // Fallback: if buy_now returned nothing, retry without type filter
    if (!listings.length && url.includes('type=buy_now')) {
      console.log(`[CSFloat] No buy_now listings for ${itemName}, retrying without type filter`);
      await sleep(1000);
      const fallbackUrl = url.replace('&type=buy_now', '');
      const resp2 = await window.cs2vault.fetch(fallbackUrl, { 'Authorization': apiKey });
      resp2.json = () => Promise.resolve(JSON.parse(resp2.body)); resp2.ok = resp2.status >= 200 && resp2.status < 300;
      if (resp2.ok) {
        const data2 = await resp2.json();
        // Filter out auctions from fallback — only take buy_now type
        listings = (data2.data || []).filter(l => l.type === 'buy_now');
        if (!listings.length) listings = data2.data || []; // last resort, take anything
        console.log(`[CSFloat] Fallback got ${listings.length} listings for ${itemName}`);
      }
    }
    if (!listings.length) return null;
    const prices = listings.map(l => ((l.price || 0) / 100) * gbpRate);
    const lowest = Math.min(...prices);
    const avg7d = prices.reduce((a, b) => a + b, 0) / prices.length;
    console.log(`[CSFloat] lowest=£${lowest.toFixed(4)}, avg=£${avg7d.toFixed(4)}`);
    return { lowest, lastSold: null, avg7d, source: 'csfloat' };
  } catch(e) {
    console.error(`[CSFloat] Failed for ${itemName || marketHashName}:`, e.message);
    return null;
  }
}

async function fetchSteamPrices(marketHashName) {
  if (!marketHashName) return null;
  const encoded = encodeURIComponent(marketHashName);
  const gbpRate = await getGBPRate();

  // Try priceoverview first (currency=2 = GBP, no conversion needed).
  // priceoverview is the RELIABLE path for cheap high-volume stickers (Elemental Craft
  // pack etc.) — their listing-HTML pages are huge and don't embed the var line1 history
  // block the HTML parser needs, so for them the HTML fallback returns "no price history"
  // and is NOT a real safety net. On a bulk refresh Steam rate-limits (429) the most-
  // requested cheap items first, so we retry priceoverview with backoff before giving up,
  // and on a PERSISTENT 429 we return null (no HTML attempt) so the bulk lane's adaptive
  // backoff widens the gap and the item gets a clean shot on the next pass.
  let overview429 = false;
  try {
    const url = `https://steamcommunity.com/market/priceoverview/?appid=730&currency=2&market_hash_name=${encoded}`;
    const parseGBP = s => {
      if (!s) return null;
      const cleaned = s.replace(/[^0-9.]/g, '');
      const val = parseFloat(cleaned);
      return isNaN(val) ? null : val;
    };
    const STEAM_429_BACKOFF = [4000, 8000];   // waits before retry attempt 2 and 3
    for (let attempt = 0; attempt < 3; attempt++) {
      if (attempt > 0) {
        console.warn(`[Steam] priceoverview rate limited for ${marketHashName}, waiting ${STEAM_429_BACKOFF[attempt-1]}ms (retry ${attempt})...`);
        await sleep(STEAM_429_BACKOFF[attempt - 1]);
      }
      const res = await window.cs2vault.fetch(url);
      res.json = () => Promise.resolve(JSON.parse(res.body)); res.ok = res.status >= 200 && res.status < 300;
      console.log(`[Steam] priceoverview ${res.status} for ${marketHashName}${attempt ? ` (attempt ${attempt+1})` : ''}`);
      if (res.status === 429) { overview429 = true; _steamRateLimited = true; continue; }
      overview429 = false;
      if (res.ok) {
        const data = await res.json();
        if (data.success) {
          const lowest   = parseGBP(data.lowest_price);
          const lastSold = parseGBP(data.median_price);
          console.log(`[Steam] priceoverview lowest=£${lowest?.toFixed(4)}, median=£${lastSold?.toFixed(4)}`);
          if (lowest != null || lastSold != null) {
            return { lowest, lastSold, avg7d: null, source: 'steam' };
          }
          console.log(`[Steam] priceoverview no prices for ${marketHashName}, trying HTML fallback`);
        }
      }
      break;   // non-429, non-success → fall through to HTML fallback below
    }
  } catch(e) {
    console.warn(`[Steam] priceoverview failed for ${marketHashName}:`, e.message);
  }

  // Persistent 429 on priceoverview → don't burn the (throttled, unreliable-for-these-items)
  // HTML path; return null so the bulk lane backs off and retries cleanly next pass.
  if (overview429) {
    console.warn(`[Steam] priceoverview still rate limited for ${marketHashName} after retries — skipping HTML, will retry next refresh`);
    return null;
  }

  // Fallback: parse the Steam market listing HTML page.
  // This is the most reliable method — same page the browser loads, always has price history,
  // prices already in GBP, uses our existing parseSteamPriceHistory() which is proven to work.
  try {
    const listingUrl = `https://steamcommunity.com/market/listings/730/${encoded}`;
    console.log(`[Steam] HTML listing fallback for ${marketHashName}`);
    const res = await window.cs2vault.fetch(listingUrl, {});
    if (res.status === 200) {
      const history = parseSteamPriceHistory(res.body);
      if (history && history.length > 0) {
        const lastEntry = history[history.length - 1];
        const lastSold = lastEntry.price;
        const cutoff = Date.now() - (30 * 24 * 60 * 60 * 1000);
        const recent = history.filter(e => e.ts >= cutoff);
        const avg30d = recent.length > 0
          ? recent.reduce((s, e) => s + e.price, 0) / recent.length
          : lastSold;
        console.log(`[Steam] HTML fallback lastSold=£${lastSold?.toFixed(4)}, avg30d=£${avg30d?.toFixed(4)} for ${marketHashName}`);
        return { lowest: lastSold, lastSold, avg7d: avg30d, source: 'steam' };
      }
      console.warn(`[Steam] HTML listing no price history for ${marketHashName}`);
    } else {
      console.warn(`[Steam] HTML listing HTTP ${res.status} for ${marketHashName}`);
    }
  } catch(e) {
    console.error(`[Steam] HTML fallback failed for ${marketHashName}:`, e.message);
  }

  return null;
}

// ========================
// SKINPORT REMOVED — only CSFloat and Steam are used
// ========================
// MULTI-PLATFORM PRICE FETCH
// ========================

const CHARM_NAMES = Object.keys(CHARM_PATTERNS);

// ---- Pattern template prices (v3.23.0) ----
// item.pattern = { seed, similar: [], use }. What was found is saved apart from the item,
// so a price refresh can't wipe the last price seen: { itemId: { seed, price, count, seenAt, checkedAt } }.
// price is GBP. seenAt is when a copy was last for sale, checkedAt when the app last looked.
const PATTERN_KEY = 'cs2vault_pattern_prices';
let _patRaw, _pat;
function loadPatternPrices() {
  const raw = window._store[PATTERN_KEY];
  if (!_pat || raw !== _patRaw) { _patRaw = raw; try { _pat = JSON.parse(raw) || {}; } catch { _pat = {}; } }
  return _pat;
}

// Asks for the item's own pattern first. The similar ones only count when it isn't for sale.
// CSFloat only: it's the one place the app can ask for a pattern.
async function updatePatternPrice(item) {
  if (!item.pattern || !item.marketHash || !getApiKey()) return;
  let found = null;
  for (const seed of [item.pattern.seed, ...(item.pattern.similar || [])]) {
    if (found && found.seed === item.pattern.seed) break;
    const res = await window.cs2vault.fetch('https://csfloat.com/api/v1/listings?market_hash_name=' + encodeURIComponent(item.marketHash) +
      '&paint_seed=' + seed + '&limit=10&sort_by=lowest_price&type=buy_now', { 'Authorization': getApiKey() });
    if (res.status !== 200) { console.warn('[Pattern] HTTP ' + res.status + ' for ' + item.name + ' #' + seed); return; }   // keep what was known
    const body = JSON.parse(res.body);
    const hit = patternPrices.cheapest(Array.isArray(body) ? body : body.data, seed, item.marketHash);
    if (hit && (!found || hit.cents < found.cents)) found = hit;
  }
  const now = Date.now(), rate = await getGBPRate();
  const all = {};   // only items that still exist
  const old = loadPatternPrices();
  [...holdings, ...skins].forEach(x => { if (old[x.id]) all[x.id] = old[x.id]; });
  all[item.id] = found ? { seed: found.seed, price: found.cents / 100 * rate, count: found.count, seenAt: now, checkedAt: now } : { ...all[item.id], checkedAt: now };
  window._storeSet(PATTERN_KEY, JSON.stringify(all));
}

// Sold prices. CSFloat only gives the last 40 sales of a skin, any pattern, so the app keeps
// what it sees: { marketHash: { since: '2026-12-16', checkedAt, sales: [[id, seed, GBP, day], ...] } }.
// Every pattern is kept, so changing the similar ones later still has sales to use.
const PATTERN_SALES_KEY = 'cs2vault_pattern_sales';
let _patSalesRaw, _patSales;
function loadPatternSales() {
  const raw = window._store[PATTERN_SALES_KEY];
  if (!_patSales || raw !== _patSalesRaw) { _patSalesRaw = raw; try { _patSales = JSON.parse(raw) || {}; } catch { _patSales = {}; } }
  return _patSales;
}
// Charms whose sold prices are shown, at Rudi's request. The ranges are in CHARM_PATTERNS.
const CHARM_SALES = ['Die-cast AK (Gold)', 'Die-cast AK (Orange)', 'Die-cast AK (Red)', 'Die-cast AK (Blue)', 'Diamond Dog (Low ID)'];
const CHARM_SALES_DAYS = 90;
function _charmSales(item) {
  const c = CHARM_SALES.includes(item.name) ? CHARM_PATTERNS[item.name] : null;
  return c ? { base: c.base, min: c.min, max: c.max === 100000 ? 100001 : c.max } : null;
}

// ---- CSFloat sales (v3.26.0) ----
// One request per market name gives its last 40 sales. It feeds the sold prices above and how
// fast each thing sells: { key: { checkedAt, n, price (GBP), seen: [[ms, perDay], ...] } }.
// key is the market name, or the charm's own name where only part of its patterns count.
const SALES_SPEED_KEY = 'cs2vault_sales_speed';
function loadSalesSpeed() { try { return JSON.parse(window._store[SALES_SPEED_KEY]) || {}; } catch { return {}; } }
function _salesHash(item) {
  if (item.type === 'agent') return '';   // CSFloat doesn't sell them
  const c = CHARM_PATTERNS[item.name];
  return c ? c.base : item.marketHash || '';
}
const _tracksPattern = item => !!(item.pattern || _charmSales(item));

async function checkSales(hash) {
  const res = await window.cs2vault.fetch('https://csfloat.com/api/v1/history/' + encodeURIComponent(hash) + '/sales', { 'Authorization': getApiKey() });
  if (res.status !== 200) { console.warn('[Sales] HTTP ' + res.status + ' for ' + hash); return res.status; }
  const body = JSON.parse(res.body), rate = await getGBPRate(), now = Date.now();
  const sales = (Array.isArray(body) ? body : body.data) || [];

  const mine = [...holdings, ...skins].filter(x => _salesHash(x) === hash);
  if (mine.some(_tracksPattern)) {
    const ranges = CHARM_SALES.map(n => _charmSales({ name: n })).filter(c => c.base === hash);
    const opts = ranges.length ? { field: 'keychain_pattern', days: CHARM_SALES_DAYS, keep: n => ranges.some(c => n >= c.min && n < c.max) } : {};
    window._storeSet(PATTERN_SALES_KEY, JSON.stringify({ ...loadPatternSales(), [hash]: patternPrices.addSales(loadPatternSales()[hash], sales, rate, hash, now, opts) }));
  }

  const speed = loadSalesSpeed();
  const look = (key, list) => { speed[key] = salesSpeed.add(speed[key], salesSpeed.measure(list.map(l => ({ at: Date.parse(l.sold_at || l.created_at), price: l.price / 100 * rate })), now), now); };
  const charms = [...new Set(mine.map(x => x.name).filter(n => CHARM_PATTERNS[n]))];
  charms.forEach(n => { const c = CHARM_PATTERNS[n]; look(n, sales.filter(l => l.item && l.item.keychain_pattern >= c.min && (l.item.keychain_pattern < c.max || c.max === 100000))); });
  if (!charms.length) look(hash, sales);
  window._storeSet(SALES_SPEED_KEY, JSON.stringify(speed));
  return 200;
}

// Works through what is due, one at a time and spaced out. Runs after price refreshes.
// Tracked patterns are due hourly because their sales are easily missed, the rest every 6 hours.
let _salesRunning = false, _salesPausedUntil = 0, _salesNote = '';
async function updateSales(items) {
  if (_salesRunning || !getApiKey() || Date.now() < _salesPausedUntil) return;
  const all = items || [...holdings, ...skins], speed = loadSalesSpeed(), due = new Map();
  all.forEach(x => {
    const hash = _salesHash(x);
    if (!hash) return;
    const at = (speed[CHARM_PATTERNS[x.name] ? x.name : hash] || {}).checkedAt || 0;
    if (Date.now() - at > (_tracksPattern(x) ? 1 : 6) * 3600000) due.set(hash, Math.min(due.has(hash) ? due.get(hash) : Infinity, at));
  });
  if (!due.size) return;
  _salesRunning = true;
  let done = 0;
  try {
    for (const [hash] of [...due].sort((a, b) => a[1] - b[1])) {   // longest since checked goes first
      done++;
      if (due.size > 1) { _salesNote = 'Checking CSFloat sales, ' + done + ' of ' + due.size; document.getElementById('speedNote').textContent = _salesNote; }
      let status = 0;
      try { status = await checkSales(hash); } catch (e) { console.warn('[Sales] Failed for ' + hash + ':', e.message); }
      if (status === 429) { _salesPausedUntil = Date.now() + 3600000; console.warn('[Sales] CSFloat asked to slow down, pausing for an hour'); break; }
      if (done < due.size) await sleep(1500);
    }
    // Forget things no longer held
    const keep = new Set([...holdings, ...skins].map(x => CHARM_PATTERNS[x.name] ? x.name : _salesHash(x))), now = loadSalesSpeed();
    const left = Object.fromEntries(Object.entries(now).filter(([k]) => keep.has(k)));
    if (Object.keys(left).length !== Object.keys(now).length) window._storeSet(SALES_SPEED_KEY, JSON.stringify(left));
  } finally {
    _salesRunning = false;
    _salesNote = '';
    renderSpeedTable(); renderHoldings(); renderSkins();
  }
}

// ---- How fast it sells (Analytics) ----
let _speedShare = 0.1;
function setSpeedShare(v, btn) {
  _speedShare = v;
  document.querySelectorAll('.speed-share').forEach(b => b.classList.toggle('active', b === btn));
  renderSpeedTable();
}
// Steam sales a day over the last 7 full days. Cases only: it comes with their price history.
function _steamPerDay(hash) {
  const today = new Date().toISOString().slice(0, 10);
  const d = ((loadCaseHistory()[hash] || {}).days || []).filter(x => x[2] > 0 && x[0] < today).slice(-7);
  return d.length ? d.reduce((a, x) => a + x[2], 0) / d.length : null;
}
function speedRow(x, playSkin, speed) {
  const charm = CHARM_PATTERNS[x.name], hash = _salesHash(x), saved = speed[charm ? x.name : hash];
  const row = { x, playSkin, checked: !!saved, rate: salesSpeed.perDay(saved), price: saved ? saved.price : null, note: '' };
  if (x.pattern) {   // the whole skin's sales say nothing about one pattern
    const seen = loadPatternSales()[hash], a = patternPrices.average(x.pattern, seen);
    const days = seen ? Math.max(1, (Date.now() - Date.parse(seen.since)) / 86400000) : 0;
    row.checked = !!seen; row.rate = seen ? (a ? a.count / days : 0) : null; row.price = a ? a.price : null;
    row.note = 'Pattern ' + x.pattern.seed + (a && !a.own ? ', similar ones' : '');
  }
  row.steam = x.type === 'case' ? _steamPerDay(x.marketHash) : null;
  row.days = salesSpeed.daysToSell(x.qty, row.rate, _speedShare);
  row.steamDays = row.steam ? salesSpeed.daysToSell(x.qty, row.steam, _speedShare) : null;
  return row;
}
function renderSpeedTable() {
  const body = document.getElementById('speedBody');
  if (!body) return;
  const speed = loadSalesSpeed();
  const rows = [...holdings.map(x => speedRow(x, false, speed)), ...skins.map(x => speedRow(x, true, speed))].filter(r => _salesHash(r.x));
  // Slowest first. Not selling at all is slower than anything; not checked goes last.
  const order = r => !r.checked ? -1 : r.days == null ? Infinity : r.days;
  rows.sort((a, b) => order(b) === order(a) ? 0 : order(b) - order(a));
  const waiting = rows.filter(r => !r.checked).length;
  document.getElementById('speedNote').textContent = _salesNote ? _salesNote : !rows.length ? '' : !getApiKey() ? 'Add your CSFloat key in Settings to see this' : waiting ? waiting + ' still to check. They fill in after a price refresh.' : '';
  body.innerHTML = rows.map(r => {
    const later = '<span class="soft">Not checked yet</span>';
    return '<tr>' +
      '<td><div class="item-name">' + escHtml(r.x.name) + (r.playSkin || r.note ? '<small>' + [r.playSkin ? 'Play skin' : '', r.note].filter(Boolean).join(', ') + '</small>' : '') + '</div></td>' +
      '<td class="mono r">' + r.x.qty.toLocaleString() + '</td>' +
      '<td class="r case-n">' + (r.checked ? salesSpeed.rateText(r.rate) : later) + (r.steam ? '<small>Steam ' + salesSpeed.rateText(r.steam) + '</small>' : '') + '</td>' +
      '<td class="mono r">' + (r.price ? fmtMoneyLoc(r.price, 2) : '\u2014') + '</td>' +
      '<td class="r case-n">' + (!r.checked ? '\u2014' : r.rate > 0 ? salesSpeed.daysText(r.days) : r.x.pattern ? 'No sales seen yet' : 'No sales found') + (r.steamDays != null ? '<small>Steam ' + salesSpeed.daysText(r.steamDays).toLowerCase() + '</small>' : '') + '</td>' +
    '</tr>';
  }).join('') || '<tr><td colspan="5" class="soft">Nothing held yet</td></tr>';
  if (rows.length) foldRows('speedBody', 'items');
}

// The pattern price, if the item is set to use it and one has been seen.
function getPatternPrice(item) {
  const saved = item.pattern && item.pattern.use ? loadPatternPrices()[item.id] : null;
  return patternPrices.valid(item.pattern, saved) ? saved.price : null;
}

// What the current pattern price is: "from £3.93 on CSFloat", "last seen ..." and so on
function _patternNow(item, d) {
  const day = d.seenAt ? fmtDay(localDateStr(new Date(d.seenAt))) : '';
  if (d.state === 'unchecked') return item.marketHash ? 'price not checked yet' : 'add a market name to track it';
  if (d.state === 'none') return 'none for sale';
  return (d.own ? '' : 'none for sale, similar #' + d.seed + ' ') + (d.state === 'listed' ? 'from ' + fmtMoneyLoc(d.price, 2) : 'last seen at ' + fmtMoneyLoc(d.price, 2) + ' on ' + day);
}

// The line under an item's name: what the pattern has sold for. The current price is in the
// CSFloat column when it's the one being used, otherwise it's here too.
function charmSalesHtml(item, charm) {
  const saved = loadPatternSales()[charm.base], t = patternPrices.typical(charm, saved);
  const text = t ? (t.count > 1 ? 'Recent sales around ' + fmtMoneyLoc(t.price, 2) + ', ' + t.count + ' sales' : 'Sold for ' + fmtMoneyLoc(t.price, 2) + ', 1 sale') + ' since ' + fmtDay(t.since)
    : saved ? 'No sales seen since ' + fmtDay(saved.since) : 'Sales not checked yet';
  return '<small class="pattern" title="The middle price of the CSFloat sales in this pattern range that this app has seen, over the last ' + CHARM_SALES_DAYS + ' days. CSFloat only shows the last 40 sales, so some are missed while the app is closed. Not used for profit.">' + text + '</small>';
}
function patternHtml(item) {
  const charm = _charmSales(item);
  if (charm) return charmSalesHtml(item, charm);
  const d = patternPrices.describe(item.pattern, loadPatternPrices()[item.id]);
  if (!d) return '';
  const parts = getPatternPrice(item) != null ? [] : [_patternNow(item, d)];
  const saved = loadPatternSales()[item.marketHash], h = patternPrices.average(item.pattern, saved);
  if (h) parts.push((h.own ? '' : 'similar ') + 'sold for ' + fmtMoneyLoc(h.price, 2) + (h.count > 1 ? ' on average, ' + h.count + ' sales' : ', 1 sale') + ' since ' + fmtDay(h.since));
  else if (saved) parts.push('no sales seen since ' + fmtDay(saved.since));
  if (!parts.length) parts.push('sales not checked yet');
  return '<small class="pattern" title="CSFloat sales in the same wear that this app has seen. CSFloat only shows the last 40 sales of a skin, so some are missed while the app is closed.">Pattern ' + item.pattern.seed + ': ' + parts.join(' \u00b7 ') + '</small>';
}

// The CSFloat column when the pattern price is the one used for profit
function patternCell(item, normal) {
  const d = patternPrices.describe(item.pattern, loadPatternPrices()[item.id]);
  const label = d.state === 'last-seen' ? 'Last seen ' + fmtDay(localDateStr(new Date(d.seenAt))) : 'Pattern ' + d.seed;
  return '<td class="mono plat-price pat" title="Cheapest ' + (d.own ? 'pattern ' : 'similar pattern, ') + d.seed + ' on CSFloat in the same wear. Used for profit."><div class="plat-cell"><span class="plat-icon">' + PLAT_ICONS.csfloat.icon + '</span><span class="plat-val">' +
    fmtMoneyLoc(d.price, 2) + '</span></div><small>' + label + '</small>' + (normal != null ? '<small>Normal ' + fmtMoneyLoc(normal, 2) + '</small>' : '') + '</td>';
}

function patternForm(prefix, item) {
  const p = item && item.pattern;
  document.getElementById(prefix + 'Pattern').value = p ? p.seed : '';
  document.getElementById(prefix + 'Similar').value = p ? (p.similar || []).join(', ') : '';
  document.getElementById(prefix + 'PatternUse').checked = !!(p && p.use);
}
// Returns the pattern typed in, null for none, or undefined (after a message) if it's wrong
function readPattern(prefix) {
  const val = id => document.getElementById(prefix + id).value;
  const own = patternPrices.parseSeeds(val('Pattern')), similar = patternPrices.parseSeeds(val('Similar'));
  if (!own || own.length > 1) { toast('The pattern template is one number from 0 to 1000', 'error'); return undefined; }
  if (!similar || similar.length > 10) { toast('Similar patterns are up to 10 numbers from 0 to 1000', 'error'); return undefined; }
  if (!own.length) { if (similar.length) { toast('Enter your own pattern template first', 'error'); return undefined; } return null; }
  return { seed: own[0], similar: similar.filter(n => n !== own[0]), use: document.getElementById(prefix + 'PatternUse').checked };
}
const _patternText = p => p ? [p.seed, ...(p.similar || [])].join(', ') + (p.use ? ' (used for profit)' : '') : '';

// CSFloat lane — skip for agents (not tradeable on CSFloat). Returns prices object or null.
async function fetchCSFloatLane(item) {
  if (item.type === 'agent') return null;
  try { await updatePatternPrice(item); } catch (e) { console.warn('[Pattern] Failed for ' + item.name + ':', e.message); }
  try {
    return await fetchCSFloatPrices(item.marketHash, item.name);
  } catch(e) { console.warn('[MultiPrice] CSFloat failed:', e.message); return null; }
}

// Steam lane — always tried (free, no auth). Returns prices object or null.
// Stickers have marketHash like "Sticker | Blinky (Holo)" for CSFloat sticker_index lookups,
// but Steam may list them without the variant suffix e.g. just "Sticker | Blinky".
// Strategy: try exact hash first, then retry with variant suffix stripped if nothing returned.
async function fetchSteamLane(item) {
  try {
    let steamHash = item.marketHash;
    // If bare name (no "Sticker | " prefix), add it for Steam — but NOT for capsules/packs,
    // which are listed on Steam under their plain name (e.g. "Austin 2025 Legends Sticker Capsule")
    if (item.type === 'sticker' && steamHash && !steamHash.startsWith('Sticker |') && !/(capsule|pack)/i.test(steamHash)) {
      steamHash = 'Sticker | ' + steamHash;
    }
    // Fix known capitalisation mismatches between CSFloat and Steam naming
    steamHash = steamHash.replace('From the Deep', 'From The Deep');
    steamHash = steamHash.replace('| Axia', '| AXIA');
    _steamRateLimited = false;
    let stm = await fetchSteamPrices(steamHash);
    // If no result and the hash ends with a variant suffix, try stripping it —
    // but NOT if the null came from a 429 (the stripped hash would just trigger
    // another rate-limit storm; the original hash is fine, Steam is just throttling).
    if (!stm && !_steamRateLimited && item.type === 'sticker') {
      const stripped = steamHash.replace(/\s*\((Holo|Glitter|Foil|Lenticular)\)\s*$/, '').trim();
      if (stripped !== steamHash) {
        console.log(`[MultiPrice] Retrying Steam with stripped hash: ${stripped}`);
        stm = await fetchSteamPrices(stripped);
      }
    }
    return stm || null;
  } catch(e) { console.warn('[MultiPrice] Steam failed:', e.message); return null; }
}

// Combine per-platform results into the stored prices shape (shared by fetchPrices + refresh engine)
function combinePlatformPrices(multi) {
  const allLowest = [multi.csfloat?.lowest, multi.steam?.lowest].filter(v => v != null && v > 0);
  const allLastSold = [multi.csfloat?.lastSold, multi.steam?.lastSold].filter(v => v != null && v > 0);
  const allAvg = [multi.csfloat?.avg7d].filter(v => v != null && v > 0);
  return {
    lowest: allLowest.length ? Math.min(...allLowest) : null,
    lastSold: allLastSold.length ? Math.min(...allLastSold) : null,
    avg7d: allAvg.length ? allAvg[0] : null,
    source: 'multi',
    platforms: multi,
  };
}

// Single-item fetch (↻ buttons, autocomplete etc.) — sequential, unchanged behaviour
async function fetchAllPlatformPrices(item) {
  const results = {};
  const cf = await fetchCSFloatLane(item);
  if (cf) results.csfloat = cf;
  const stm = await fetchSteamLane(item);
  if (stm) results.steam = stm;
  if (Object.keys(results).length === 0) return null;
  return results;
}

// Fetch both platforms, return combined prices object
async function fetchPrices(item) {
  const multi = await fetchAllPlatformPrices(item);
  return multi ? combinePlatformPrices(multi) : null;
}

function getScopedHoldings() {
  const typeFilter = document.getElementById('filterType')?.value || '';
  const catFilters = ['character','elemental','austin','graphic','gallery'];
  if (!typeFilter) return holdings;
  if (typeFilter === 'tuf') return holdings.filter(h => h.isTuf);
  if (catFilters.includes(typeFilter)) return holdings.filter(h => h.category === typeFilter);
  if (typeFilter === 'sticker') return holdings.filter(h => h.type === 'sticker');
  if (typeFilter === 'armory') return holdings.filter(h => h.type === 'armory');
  if (typeFilter === 'skin') return holdings.filter(h => h.type === 'skin');
  if (typeFilter === 'case') return holdings.filter(h => h.type === 'case');
  if (typeFilter === 'knife') return holdings.filter(h => h.type === 'knife');
  return holdings;
}

function updateRefreshScopeLabel() {
  const el = document.getElementById('refreshScopeLabel');
  if (!el) return;
  const scoped = getScopedHoldings();
  const total = holdings.length;
  if (scoped.length === total) { el.textContent = ''; return; }
  el.textContent = `With this type picked, Refresh prices updates ${scoped.length} of ${total} items`;
}

// ========================
// TWO-LANE BULK REFRESH ENGINE (v2.7.0)
// CSFloat lane runs in a parallel pool (API-keyed, tolerant); Steam lane stays
// sequential with an adaptive delay (rate-limit sensitive). An item completes
// when BOTH lanes have processed it. Roughly halves a full-refresh wall time.
// ========================
const FRESH_TTL_MS = 30 * 60 * 1000;   // prices younger than this are skipped on refresh
const CSFLOAT_CONCURRENCY = 6;          // parallel CSFloat requests
const STEAM_BASE_DELAY_MS = 1500;       // between Steam items; doubles on failure up to 6s
let _steamRateLimited = false;          // set by fetchSteamPrices on a 429; lane widens its delay
let _refreshBusy = false;               // guards manual vs auto refresh collisions

function isPriceFresh(item) {
  return !!(item && item.prices && item.prices.fetchedAt && (Date.now() - item.prices.fetchedAt) < FRESH_TTL_MS);
}

// Generic small worker pool (used by alert checks too)
async function runPool(items, concurrency, fn) {
  let idx = 0;
  const n = Math.min(concurrency, items.length);
  const workers = [];
  for (let w = 0; w < n; w++) {
    workers.push((async () => {
      while (idx < items.length) { const i = idx++; await fn(items[i], i); }
    })());
  }
  await Promise.all(workers);
}

async function runTwoLaneRefresh(items, opts = {}) {
  const onProgress = opts.onProgress || (() => {});
  const onItemDone = opts.onItemDone || (() => {});
  const hasKey = !!getApiKey();
  const work = items.filter(it => it.marketHash);
  const noHash = items.length - work.length;
  let done = 0, updated = 0, failed = 0;

  // Per-item lane state: an item finalises only when both lanes are done
  const state = new Map();
  for (const it of work) state.set(it.id, { item: it, csfloat: null, steam: null, cfDone: false, stDone: false });

  const finalize = (st) => {
    if (!st.cfDone || !st.stDone) return;
    done++;
    const multi = {};
    if (st.csfloat) multi.csfloat = st.csfloat;
    if (st.steam) multi.steam = st.steam;
    if (Object.keys(multi).length) {
      updated++;
      onItemDone(st.item, { ...combinePlatformPrices(multi), fetchedAt: Date.now() });
    } else {
      failed++;
      onItemDone(st.item, null);
    }
    onProgress(done, work.length);
  };

  // CSFloat lane — parallel pool (skipped for agents, or entirely if no API key)
  const cfQueue = hasKey ? work.filter(it => it.type !== 'agent') : [];
  for (const it of work) {
    if (!cfQueue.includes(it)) { const st = state.get(it.id); st.cfDone = true; finalize(st); }
  }
  const cfLane = runPool(cfQueue, CSFLOAT_CONCURRENCY, async (it) => {
    const st = state.get(it.id);
    try { st.csfloat = await fetchCSFloatLane(it); } catch(e) { /* lane already logs */ }
    st.cfDone = true;
    finalize(st);
  });

  // Steam lane — sequential, adaptive delay (back off on failure = likely rate limit)
  const stLane = (async () => {
    let delay = opts.steamDelayMs || STEAM_BASE_DELAY_MS;
    for (let i = 0; i < work.length; i++) {
      const it = work[i];
      const st = state.get(it.id);
      _steamRateLimited = false;
      try { st.steam = await fetchSteamLane(it); } catch(e) { /* lane already logs */ }
      st.stDone = true;
      finalize(st);
      // Back off on a failed lookup OR a detected 429 (even if the retry rescued it) —
      // a 429 means Steam is throttling, so widen the gap before the next item.
      const ok = st.steam && !_steamRateLimited;
      delay = ok ? (opts.steamDelayMs || STEAM_BASE_DELAY_MS) : Math.min(delay * 2, 6000);
      if (i < work.length - 1) await sleep(delay);
    }
  })();

  await Promise.all([cfLane, stLane]);
  return { updated, failed, noHash, total: work.length };
}

// ========================
// SCHEDULED BACKGROUND AUTO-REFRESH (v2.7.0)
// Silently refreshes STALE prices (>30 min old) for holdings + play skins on a
// timer, plus once shortly after launch. Manual refreshes still work as normal
// and are guarded against overlapping with an auto run.
// ========================
const AUTO_REFRESH_KEY = 'cs2vault_autorefresh';
let _autoRefreshTimer = null;

function getAutoRefreshHours() {
  const v = parseFloat(window._store[AUTO_REFRESH_KEY]);
  return isNaN(v) ? 3 : v; // default: every 3 hours
}

function saveAutoRefreshSetting() {
  const sel = document.getElementById('settingsAutoRefresh');
  if (!sel) return;
  window._storeSet(AUTO_REFRESH_KEY, sel.value);
  initAutoRefreshTimer();
  const hrs = parseFloat(sel.value);
  toast(hrs ? `Auto-refresh: every ${hrs} hour${hrs > 1 ? 's' : ''}` : 'Auto-refresh: off', 'success');
}

function initAutoRefreshTimer() {
  if (_autoRefreshTimer) { clearInterval(_autoRefreshTimer); _autoRefreshTimer = null; }
  const hrs = getAutoRefreshHours();
  if (!hrs || hrs <= 0) return;
  _autoRefreshTimer = setInterval(() => { runAutoRefresh().then(() => { updateSales(); return updateCaseData(true); }).catch(e => console.warn('[AutoRefresh]', e)); }, hrs * 60 * 60 * 1000);
}

async function runAutoRefresh() {
  if (_refreshBusy) { console.log('[AutoRefresh] Skipped — a refresh is already running'); return; }
  const staleHoldings = holdings.filter(h => h.marketHash && !isPriceFresh(h));
  const staleSkins = skins.filter(s => s.marketHash && !isPriceFresh(s));
  if (!staleHoldings.length && !staleSkins.length) { console.log('[AutoRefresh] Nothing stale — skipped'); return; }
  console.log(`[AutoRefresh] Refreshing ${staleHoldings.length} holding(s) + ${staleSkins.length} play skin(s)`);

  _gbpRate = null; _gbpRatePromise = null;
  _refreshBusy = true;
  const btn = document.getElementById('refreshBtn');
  const origDisabled = btn ? btn.disabled : false;
  let updated = 0;
  let _saveCounter = 0;
  beginPriceLogBatch();
  try {
    if (staleHoldings.length) {
      const r = await runTwoLaneRefresh(staleHoldings, {
        onProgress: (done, total) => { if (btn) { btn.innerHTML = `<span class="loading-spinner"></span> Auto ${done}/${total}`; btn.disabled = true; } },
        onItemDone: (item, prices) => {
          applyHoldingPrice(item.id, prices);
          if (++_saveCounter % 10 === 0) saveData(holdings);
          renderHoldings();
        },
      });
      updated += r.updated;
      saveData(holdings);
    }
    if (staleSkins.length) {
      const r = await runTwoLaneRefresh(staleSkins, {
        onItemDone: (skin, prices) => mergeSkinPrices(skin, prices, true),
      });
      updated += r.updated;
      saveSkins(skins);
      renderSkins();
    }
  } finally {
    _refreshBusy = false;
    flushPriceLogBatch();
    if (btn) { btn.innerHTML = REFRESH_BTN_HTML; btn.disabled = origDisabled; }
  }
  if (updated > 0) {
    updateStats();
    try { recordValueSnapshot(); } catch (e) {}   // today's point on the value chart uses these prices
    captureHeatmapSnapshot();
    if (heatmapVisible) renderHeatmap();
    checkAlertsAgainstHoldings();
    toast(`Auto-refresh: ${updated} price(s) updated`, 'success');
  }
}

function initAutoRefresh() {
  initAutoRefreshTimer();
  // One pass shortly after launch so prices are already warm when you start looking
  if (getAutoRefreshHours() > 0) {
    setTimeout(() => { runAutoRefresh().then(() => { updateSales(); return updateCaseData(true); }).catch(e => console.warn('[AutoRefresh]', e)); }, 15000);
  }
}

async function refreshAllPrices() {
  if (_refreshBusy) { toast('A refresh is already running', 'info'); return; }
  _gbpRate = null; _gbpRatePromise = null;
  const btn = document.getElementById('refreshBtn');
  const scoped = getScopedHoldings();
  const isFiltered = scoped.length < holdings.length;
  const filterEl = document.getElementById('filterType');
  const scopeLabel = isFiltered ? filterEl.options[filterEl.selectedIndex].text.replace('↳ ','') : 'All';

  // Staleness skip: items fetched <30 min ago are skipped.
  // If EVERYTHING is fresh, the click clearly means "refresh anyway" — so do all of them.
  let work = scoped.filter(it => !isPriceFresh(it));
  let skippedFresh = scoped.length - work.length;
  if (work.length === 0 && scoped.length > 0) { work = scoped; skippedFresh = 0; }

  if (!getApiKey() && work.some(it => it.type !== 'agent')) {
    toast('No CSFloat API key — refreshing Steam prices only', 'info');
  }

  _refreshBusy = true;
  btn.innerHTML = `<span class="loading-spinner"></span> Fetching ${scopeLabel}...`;
  btn.disabled = true;
  work.forEach(it => { if (it.marketHash) updateRowPriceLoading(it.id); });

  let res = { updated: 0, failed: 0, noHash: 0 };
  let _saveCounter = 0;
  beginPriceLogBatch();
  try {
    res = await runTwoLaneRefresh(work, {
      onProgress: (done, total) => { btn.innerHTML = `<span class="loading-spinner"></span> ${done}/${total} ${scopeLabel}`; },
      onItemDone: (item, prices) => {
        applyHoldingPrice(item.id, prices);
        // Throttled persistence: full-file store writes are expensive, so save
        // every 10th item for crash resilience; the finally block does the last one
        if (++_saveCounter % 10 === 0) saveData(holdings);
        renderHoldings();
      },
    });
  } finally {
    _refreshBusy = false;
    saveData(holdings);
    flushPriceLogBatch();
    btn.innerHTML = REFRESH_BTN_HTML;
    btn.disabled = false;
  }
  captureHeatmapSnapshot();
  if (heatmapVisible) renderHeatmap();
  updateStats();
  // Refresh updated today's prices — re-record today's value point so the value
  // chart reflects the latest figures (deduped per day, latest write wins).
  if (res.updated > 0) { try { recordValueSnapshot(); } catch(e) {} }
  const failed = res.failed + res.noHash;
  if (res.updated > 0) {
    const skipNote = skippedFresh > 0 ? ` (${skippedFresh} skipped, <30m fresh)` : '';
    toast(`Updated ${res.updated} ${isFiltered ? scopeLabel + ' ' : ''}item(s)${skipNote} — CSFloat + Steam`, 'success');
  } else if (skippedFresh > 0 && res.updated === 0 && work.length === 0) {
    toast('All prices already fresh (<30m)', 'info');
  }
  checkAlertsAgainstHoldings();
  updateSales();   // carries on in the background
  if (failed > 0) toast(`${failed} item(s) failed — check API key`, 'info');
}

async function refreshSingleItem(id) {
  const item = holdings.find(h => h.id === id);
  if (!item) return;
  if (!item.marketHash) { openPriceModal(id); return; }
  updateRowPriceLoading(id);
  const prices = await fetchPrices(item);
  if (prices) { applyHoldingPrice(id, { ...prices, fetchedAt: Date.now() }); toast(`Updated: ${item.name}`, 'success'); }
  else toast(`Failed to fetch ${item.name}`, 'error');
  saveData(holdings);
  renderHoldings();
  updateStats();
  updateSales([item]);
}

function updateRowPriceLoading(id) {
  const row = document.querySelector(`tr[data-id="${id}"]`);
  if (!row) return;
  // Cover both compare mode (plat-cell) and legacy mode (priceLowest etc)
  ['priceLowest','priceLastSold','priceAvg'].forEach(cls => { const el = row.querySelector(`.${cls}`); if (el) el.innerHTML = '<span class="loading-spinner"></span>'; });
  row.querySelectorAll('.plat-cell').forEach(el => { el.innerHTML = '<span class="loading-spinner"></span>'; });
}

function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }

// ========================
// PRICE COLUMN RENDERING
// ========================
const PLAT_ICONS = {
  csfloat: { icon: '🟠', label: 'FLT', cls: 'plat-csfloat' },
  steam:   { icon: '🟦', label: 'STM', cls: 'plat-steam' },
};

function renderPriceColumns(item, p, ago) {
  const fmt = v => v != null ? `${fmtMoneyLoc(Number(v), 2)}` : '—';

  if (p.platforms) {
    const platHtml = (name) => {
      const info = PLAT_ICONS[name];
      const val = getPlatformPrice(item, name);
      return `<td class="mono plat-price">
        <div class="plat-cell">
          <span class="plat-icon">${info.icon}</span>
          <span class="plat-val">${val != null ? fmt(val) : '<span class="price-loading">—</span>'}</span>
        </div>
      </td>`;
    };
    return (getPatternPrice(item) != null ? patternCell(item, getPlatformPrice(item, 'csfloat')) : platHtml('csfloat')) + platHtml('steam');
  }

  // Fallback for items not yet refreshed with platform data
  return `<td class="mono r priceLowest" title="Updated: ${ago}">${fmt(p.lowest)}</td><td class="mono r">—</td>`;
}

// ========================
// RENDER
// ========================
const typeLabels = { agent:'Agent', charm:'Charm', skin:'Skin', case:'Case', sticker:'Sticker', armory:'Armory', knife:'Knife/Glove' };
const typeBadge  = { skin:'badge-skin', case:'badge-case', sticker:'badge-sticker', armory:'badge-armory', knife:'badge-knife' };

function getBestPrice(item) {
  const pattern = getPatternPrice(item);
  return pattern != null ? pattern : getMarketPrice(item);
}
// The ordinary price, whatever the pattern. Price history is made of these.
function getMarketPrice(item) {
  if (!item.prices) return null;
  if (item.prices.platforms) {
    const plats = item.prices.platforms;
    // Cases, stickers, TUF-tagged skins, and agents all use Steam price first
    if (item.type === 'case' || item.type === 'sticker' || item.isTuf || item.type === 'agent') {
      const stm = plats.steam?.lowest || plats.steam?.lastSold || null;
      if (stm != null && stm > 0) return stm;
      // Fallback to CSFloat if Steam has nothing
      const cf = plats.csfloat?.lowest || plats.csfloat?.avg7d || null;
      if (cf != null && cf > 0) return cf;
    } else {
      // Skins, knives, armory, charms — CSFloat first
      const cf = plats.csfloat?.lowest || plats.csfloat?.avg7d || null;
      if (cf != null && cf > 0) return cf;
      const stm = plats.steam?.lowest || plats.steam?.lastSold || null;
      if (stm != null && stm > 0) return stm;
    }
  }
  return item.prices.avg7d || item.prices.lowest || item.prices.lastSold || null;
}

// Get per-platform price for display
function getPlatformPrice(item, platform) {
  if (!item.prices?.platforms?.[platform]) return null;
  const p = item.prices.platforms[platform];
  return p.lowest || p.lastSold || p.avg7d || p.suggested || null;
}

// Find which platform drives the P&L price for this item
function getPricingPlatform(item) {
  if (item.type === 'case' || item.type === 'sticker' || item.isTuf || item.type === 'agent') return 'steam';
  return 'csfloat';
}

function renderHoldings() {
  const tbody = document.getElementById('holdingsBody');
  const empty = document.getElementById('holdingsEmpty');
  const q = currentFilter.toLowerCase();
  const typeFilter = document.getElementById('filterType').value;
  const categoryFilters = ['character','elemental','austin'];
  const statusFilter = document.getElementById('filterStatus').value;

  let filtered = holdings.filter(h => {
    if (q && !h.name.toLowerCase().includes(q)) return false;
    if (typeFilter) {
      const catFilters = ['character','elemental','austin','graphic','gallery'];
      if (typeFilter === 'tuf') { if (!h.isTuf) return false; }
      else if (catFilters.includes(typeFilter)) { if (h.category !== typeFilter) return false; }
      else if (h.type !== typeFilter) return false;
    }
    if (statusFilter) {
      const best = getBestPrice(h);
      const pnl = best ? (best - h.buyPrice) * h.qty : 0;
      if (statusFilter === 'profit' && pnl <= 0) return false;
      if (statusFilter === 'loss' && pnl >= 0) return false;
    }
    return true;
  });

  filtered.sort((a, b) => {
    let av = a[sortKey], bv = b[sortKey];
    if (sortKey === 'pnl') {
      av = getBestPrice(a) ? (getBestPrice(a) - a.buyPrice) * a.qty : -Infinity;
      bv = getBestPrice(b) ? (getBestPrice(b) - b.buyPrice) * b.qty : -Infinity;
    } else if (sortKey === 'totalInvested') {
      av = a.buyPrice * a.qty;
      bv = b.buyPrice * b.qty;
    }
    if (typeof av === 'string') return sortDir * av.localeCompare(bv);
    return sortDir * ((av || 0) - (bv || 0));
  });

  document.querySelectorAll('#holdingsTable th[data-key]').forEach(th => {
    if (th.dataset.key === sortKey) th.dataset.dir = sortDir; else delete th.dataset.dir;
  });
  if (_rowMenuId && !filtered.some(h => h.id === _rowMenuId)) closeRowMenu();   // stay open while prices refresh
  empty.style.display = filtered.length ? 'none' : 'block';
  document.getElementById('holdingsTable').style.display = filtered.length ? '' : 'none';
  renderFound(filtered, !!(q || typeFilter || statusFilter));
  const listings = loadListings();
  tbody.innerHTML = filtered.map(item => {
    const listed = sellListings.listedQty(listings, item.id);
    const p = item.prices || {};
    const best = getBestPrice(item);
    const pnl = best != null ? (best - item.buyPrice) * item.qty : null;
    const pnlPct = (best != null && item.buyPrice > 0) ? ((best - item.buyPrice) / item.buyPrice * 100) : null;
    const pnlHtml = pnl != null
      ? `<div class="gain ${pnl >= 0 ? 'positive' : 'negative'}">${pnl >= 0 ? '+' : ''}${fmtMoneyLoc(pnl, 2)}${pnlPct != null ? `<small>${pnlPct >= 0 ? '+' : ''}${pnlPct.toFixed(1)}%</small>` : ''}</div>`
      : '<span class="price-loading">No price yet</span>';
    const ago = p.fetchedAt ? timeAgo(p.fetchedAt) : null;
    const isOld = p.fetchedAt && Date.now() - p.fetchedAt > 86400000;
    const refreshedHtml = ago ? `<span class="${isOld ? 'old-price' : ''}" title="${new Date(p.fetchedAt).toLocaleString()}">${ago}</span>` : 'Never';
    // Wear goes on the second line, so long skin names stay on one
    const [, shortName, wear] = item.name.match(/^(.*?)(?: \((Factory New|Minimal Wear|Field-Tested|Well-Worn|Battle-Scarred)\))?$/s);
    const sub = [wear, item.marketHash && item.notes ? escHtml(item.notes.slice(0, 50)) : ''].filter(Boolean).join(' · ');
    const subHtml = (sub ? '<small>' + sub + '</small>' : '') + (item.marketHash ? '' : '<small class="warn">No market name, so no prices</small>');
    // Target price logic
    const target = item.targetPrice || null;
    let targetHtml = '';
    if (target) {
      const currentP = best || item.buyPrice;
      const pct = ((currentP - target) / target * 100);
      const hit = currentP >= target;
      const progress = Math.min(100, Math.max(0, (currentP / target) * 100));
      if (hit) {
        targetHtml = `<div class="target-hit" title="The price is at or above your target">Target ${fmtMoneyLoc(target, 2)} reached</div>`;
      } else {
        targetHtml = `<div class="target-progress" title="Target: ${fmtMoney(target, 2)}">
          <span>Target ${fmtMoneyLoc(target, 2)}</span><i><b style="width:${progress}%"></b></i><span>${Math.abs(pct).toFixed(0)}% to go</span>
        </div>`;
      }
    }

    return `<tr data-id="${item.id}" ${target && best && best >= target ? 'class="on-target"' : ''}>
      <td class="bulk-col" style="text-align:center;"><input type="checkbox" class="bulk-cb" ${_bulkSel.has(item.id) ? 'checked' : ''} onclick="bulkToggleOne('${item.id}', this.checked)"></td>
      <td><div class="item-name">${escHtml(shortName)}${item.isTuf ? '<span class="tuf-badge">TUF</span>' : ''}${item.steamFunded ? '<span class="bridge-badge" title="Bought with Steam balance — sell before the tax year ends">Bridge</span>' : ''}${listed ? '<span class="selling-badge" title="On the Orders tab">' + listed + ' selling</span>' : ''}${subHtml}${patternHtml(item)}${targetHtml}</div></td>
      <td><span class="type-badge ${typeBadge[item.type] || 'badge-skin'}">${typeLabels[item.type] || 'Other'}</span></td>
      <td class="mono r">${item.qty.toLocaleString()}</td>
      <td class="mono r">${fmtMoneyLoc(Number(item.buyPrice), 2)}</td>
      <td class="mono r">${fmtMoneyLoc(item.buyPrice * item.qty, 2)}</td>
      ${renderPriceColumns(item, p, ago)}
      <td class="trend-col">${buildSparkline(item.id)}</td>
      <td class="r">${pnlHtml}</td>
      <td class="soft">${fmtDay(item.buyDate)}</td>
      <td class="soft">${refreshedHtml}</td>
      <td><div class="action-btns">
        <button class="btn btn-secondary" onclick="openSellModal('${item.id}')">Sell</button>
        <button class="btn btn-secondary" onclick="openListModal('${item.id}')" title="Note units you have listed for sale">List</button>
        <button class="btn btn-secondary" onclick="openTopupModal('${item.id}')" title="Add more units">Add</button>
        <button class="btn btn-secondary icon" onclick="openRowMenu(this, '${item.id}')" title="More" aria-label="More actions" aria-haspopup="menu"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h.01M12 12h.01M19 12h.01" stroke-width="3"/></svg></button>
      </div></td>
    </tr>`;
  }).join('');
}

// Line above the table while a search or filter is on, and the message when nothing shows
function renderFound(list, filtering) {
  const el = id => document.getElementById(id);
  const found = el('holdingsFound');
  found.style.display = filtering && list.length ? '' : 'none';
  if (filtering && list.length) {
    const pv = calcPortfolioValue(list), m = pv.market;
    found.innerHTML = '<span><b>' + list.length + '</b> of ' + holdings.length + '</span><span>Paid <b>' + fmtMoneyLoc(pv.invested, 2) + '</b></span><span>Worth <b>' + fmtMoneyLoc(m.value, 2) + '</b></span>' +
      '<span class="' + (m.pnl >= 0 ? 'positive' : 'negative') + '">' + (m.pnl >= 0 ? '+' : '') + fmtMoneyLoc(m.pnl, 2) + ' (' + (m.pnlPct >= 0 ? '+' : '') + m.pnlPct.toFixed(1) + '%)</span>' +
      (m.unpriced ? '<span>' + m.unpriced + ' with no price left out of the profit</span>' : '') +
      '<button class="link" onclick="clearHoldingFilters()">Clear filters</button>';
  }
  const none = !holdings.length;
  el('holdingsEmptyTitle').textContent = none ? 'No items yet' : 'No matches';
  el('holdingsEmptyText').textContent = none ? 'Add your first item, or import from Steam under More' : 'Nothing you hold fits that search and those filters';
  el('holdingsEmptyBtn').textContent = none ? 'Add item' : 'Clear filters';
  el('holdingsEmptyBtn').onclick = none ? openAddModal : clearHoldingFilters;
}
function clearHoldingFilters() {
  ['searchInput', 'filterType', 'filterStatus'].forEach(id => { document.getElementById(id).value = ''; });
  filterTable('');
  updateRefreshScopeLabel();
  renderAllocBar();
}

// Row menu on the Holdings table. One shared element, placed next to the button
// with fixed position so the table can't cut it off.
let _rowMenuId = null;
function openRowMenu(btn, id) {
  const menu = document.getElementById('rowMenu');
  if (_rowMenuId === id) { closeRowMenu(); return; }
  const icon = d => '<svg viewBox="0 0 24 24" aria-hidden="true">' + d + '</svg>';
  const row = (fn, label, d, cls) => '<button role="menuitem"' + (cls ? ' class="' + cls + '"' : '') + ' onclick="closeRowMenu();' + fn + '(\'' + id + '\')">' + icon(d) + label + '</button>';
  menu.innerHTML =
    row('openEditModal', 'Edit', '<path d="M4 20h4L19 9l-4-4L4 16z"/>') +
    row('openTargetModal', 'Set a target price', '<circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="3"/>') +
    row('refreshSingleItem', 'Refresh this price', '<path d="M20 11a8 8 0 1 0-2.3 6.3"/><path d="M20 5v6h-6"/>') +
    row('openPriceModal', 'Enter a price by hand', '<path d="M17 6a4 4 0 0 0-7 3v7a3 3 0 0 1-3 3h11M7 13h7"/>') +
    '<hr>' + row('deleteItem', 'Delete', '<path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"/>', 'danger');
  menu.classList.add('open');
  _rowMenuId = id;
  const b = btn.getBoundingClientRect(), m = menu.getBoundingClientRect();
  const below = b.bottom + 6 + m.height <= window.innerHeight;
  menu.style.top = Math.max(8, below ? b.bottom + 6 : b.top - 6 - m.height) + 'px';
  menu.style.left = Math.max(8, b.right - m.width) + 'px';
}
function closeRowMenu() {
  _rowMenuId = null;
  document.getElementById('rowMenu').classList.remove('open');
}
document.addEventListener('click', e => {
  if (_rowMenuId && !e.target.closest('#rowMenu') && !e.target.closest('[aria-haspopup="menu"]')) closeRowMenu();
  const more = document.getElementById('holdingsMore');
  if (more.open && !more.contains(e.target)) more.open = false;
});
document.addEventListener('keydown', e => {
  if (e.key === 'Escape') { closeRowMenu(); document.getElementById('holdingsMore').open = false; }
});
window.addEventListener('scroll', () => { if (_rowMenuId) closeRowMenu(); }, true);
// Table headings stick just under the app header, whose height changes when it wraps
new ResizeObserver(([x]) => document.documentElement.style.setProperty('--head-h', x.target.offsetHeight + 'px')).observe(document.querySelector('header'));

// CSFloat takes 2% of each sale (withdrawal fees not included).
const CSFLOAT_SALE_FEE = 0.02;

// Price an item would list at on CSFloat. Items with no per-platform data
// (typed in by hand) use the price that was entered, as the table does.
function getCashPrice(item) {
  const pattern = getPatternPrice(item);
  if (pattern != null) return pattern;
  if (!item.prices) return null;
  if (item.prices.platforms) return getPlatformPrice(item, 'csfloat');
  return getBestPrice(item);
}

// Two separate views of the portfolio, never mixed:
//   market = getBestPrice, no fees. P&L equals the sum of the table's P&L column.
//   cash   = CSFloat price minus the CSFloat fee.
// Items without a price are left out of value AND cost, and counted, so a
// missing price never shows up as a loss.
function calcPortfolioValue(list) {
  const out = { invested: 0, items: 0,
    market: { value: 0, cost: 0, unpriced: 0 },
    cash:   { value: 0, cost: 0, unpriced: 0 } };
  const add = (view, price, h) => {
    if (price == null) { view.unpriced++; return; }
    view.value += price * h.qty;
    view.cost += h.buyPrice * h.qty;
  };
  list.forEach(h => {
    out.invested += h.buyPrice * h.qty;
    out.items += h.qty;
    add(out.market, getBestPrice(h), h);
    const cash = getCashPrice(h);
    add(out.cash, cash != null ? cash * (1 - CSFLOAT_SALE_FEE) : null, h);
  });
  [out.market, out.cash].forEach(v => {
    v.pnl = v.value - v.cost;
    v.pnlPct = v.cost ? (v.pnl / v.cost * 100) : 0;
  });
  return out;
}

// Fee on a recorded sale: the amount saved at the time, else worked out from the %.
function tradeFee(t) {
  return (t.feeAmount != null) ? Number(t.feeAmount) : (t.sellPrice * t.qty) * (t.feePercent / 100);
}

function updateStats() {
  const pv = calcPortfolioValue(holdings);
  let realised = 0, fees = 0;
  tradeHistory.forEach(t => {
    const fee = tradeFee(t);
    fees += fee;
    realised += t.sellPrice * t.qty - fee - (t.buyPrice * t.qty);
  });
  const el = id => document.getElementById(id);
  const signed = v => (v >= 0 ? '+' : '') + fmtMoneyLoc(v, 2);
  const signedPct = v => (v >= 0 ? '+' : '') + v.toFixed(2) + '%';
  const tone = v => v >= 0 ? 'positive' : 'negative';
  const unpriced = n => n ? ' · ' + n + ' unpriced' : '';
  el('stat-invested').textContent = fmtMoneyLoc(pv.invested, 2);
  el('stat-items').textContent = pv.items.toLocaleString() + ' item' + (pv.items !== 1 ? 's' : '') + unpriced(pv.market.unpriced);
  el('stat-value').textContent = fmtMoneyLoc(pv.market.value, 2);
  el('stat-value-pnl').textContent = signed(pv.market.pnl) + ' (' + signedPct(pv.market.pnlPct) + ')';
  el('stat-value-pnl').className = 'stat-sub ' + tone(pv.market.pnl);
  el('stat-cash').textContent = fmtMoneyLoc(pv.cash.value, 2);
  el('stat-cash-sub').textContent = 'after 2% fee' + (pv.cash.unpriced !== pv.market.unpriced ? unpriced(pv.cash.unpriced) : '');
  el('stat-pnl').textContent = signed(pv.cash.pnl);
  el('stat-pnl').className = 'stat-value ' + tone(pv.cash.pnl);
  el('stat-pnl-card').className = 'stat-card ' + (pv.cash.pnl >= 0 ? 'green' : 'red');
  el('stat-pnl-pct').textContent = signedPct(pv.cash.pnlPct);
  el('stat-realised').textContent = signed(realised);
  el('stat-realised').className = 'stat-value ' + tone(realised);
  el('stat-realised-card').className = 'stat-card ' + (realised >= 0 ? 'green' : 'red');
  el('stat-trades').textContent = tradeHistory.length + ' trade' + (tradeHistory.length !== 1 ? 's' : '');
  el('stat-fees').textContent = fmtMoneyLoc(fees, 2);
  renderAllocBar();
  renderAnalytics();
  syncNavCount();
}

// ---- Holdings allocation strip (v2.5.0) ----
// Stacked bar of portfolio value by bucket. TUF items are their own bucket
// regardless of underlying type; everything else groups by item type.
// Clicking a segment/legend chip applies the matching type filter (click again to clear).
const ALLOC_BUCKETS = [
  { key:'case',    label:'Cases',    color:'#38bdf8', filter:'case' },
  { key:'sticker', label:'Stickers', color:'#a78bfa', filter:'sticker' },
  { key:'tuf',     label:'TUF',      color:'#22c55e', filter:'tuf' },
  { key:'skin',    label:'Skins',    color:'#fbbf24', filter:'skin' },
  { key:'knife',   label:'Knives',   color:'#f97316', filter:'knife' },
  { key:'armory',  label:'Armory',   color:'#ef4444', filter:'armory' },
  { key:'other',   label:'Other',    color:'#64748b', filter:null },
];

function allocBucketFor(h) {
  if (h.isTuf) return 'tuf';
  if (['case','sticker','skin','knife','armory'].includes(h.type)) return h.type;
  return 'other';
}

function renderAllocBar() {
  const wrap = document.getElementById('allocBarWrap');
  if (!wrap) return;
  const totals = {};
  let total = 0;
  holdings.forEach(h => {
    const best = getBestPrice(h);
    const val = (best != null ? best : h.buyPrice) * h.qty;
    const b = allocBucketFor(h);
    totals[b] = (totals[b] || 0) + val;
    total += val;
  });
  if (!total) { wrap.style.display = 'none'; return; }
  wrap.style.display = 'block';

  const active = ALLOC_BUCKETS.filter(b => totals[b.key] > 0);
  const curFilter = document.getElementById('filterType')?.value || '';

  document.getElementById('allocBar').innerHTML = active.map(b => {
    const pct = (totals[b.key] / total) * 100;
    const dim = curFilter && curFilter !== b.filter;
    return '<div onclick="allocFilterClick(\'' + (b.filter || '') + '\')" ' +
      'title="' + b.label + ': ' + fmtMoney(totals[b.key], 0) + ' (' + pct.toFixed(1) + '%)" ' +
      'style="width:' + pct + '%;background:' + b.color + ';cursor:' + (b.filter ? 'pointer' : 'default') + ';' +
      (dim ? 'opacity:.25;' : '') + 'transition:opacity .15s;"></div>';
  }).join('');

  document.getElementById('allocLegend').innerHTML = active.map(b => {
    const pct = (totals[b.key] / total) * 100;
    const dim = curFilter && curFilter !== b.filter;
    return '<span class="alloc-key" onclick="allocFilterClick(\'' + (b.filter || '') + '\')" ' +
      'style="cursor:' + (b.filter ? 'pointer' : 'default') + ';' + (dim ? 'opacity:.4;' : '') + '">' +
      '<i style="background:' + b.color + ';"></i>' +
      b.label + ' <span>' + fmtMoneyLoc(totals[b.key], 0) + ' · ' + (pct < 1 ? '<1' : pct.toFixed(0)) + '%</span></span>';
  }).join('');

  document.getElementById('allocFilterHint').textContent = curFilter ? 'Click again to show everything' : 'Click a type to filter';
}

function allocFilterClick(filter) {
  if (!filter) return;
  const sel = document.getElementById('filterType');
  if (!sel) return;
  sel.value = (sel.value === filter) ? '' : filter;
  filterTable(document.getElementById('searchInput')?.value || '');
  if (typeof updateRefreshScopeLabel === 'function') updateRefreshScopeLabel();
  renderAllocBar();
}

// ========================
// CGT (CAPITAL GAINS TAX) TRACKER
// ========================
// ========================
// TAX PROFILES (v3.0.0 — Vault Pro Phase 3: Multi-Jurisdiction Tax Engine)
// ========================
// Each jurisdiction is a pluggable TaxProfile. The Phase 2 lot/matching engine
// (recomputeCGTGains) is REUSED untouched — profiles only decide what happens to
// the per-disposal gains afterward: which disposals count, how they're classified
// (holding period), the tax-year boundary, allowance/exemption, rates, and the
// currency tax figures render in. Selected by getTaxJurisdiction().
//
// Schema (per profile):
//   code, name, taxCurrency
//   taxYearStart(now) -> 'YYYY-MM-DD'   (year boundary)
//   taxYearLabel(now) -> string         (e.g. '2025/26' or '2026')
//   rulesFrom 'YYYY-MM-DD'              (start of the first tax year these rates and allowance
//                                        apply to. Earlier years show gains only, no tax)
//   allowance                           (annual exemption/Freigrenze in tax currency; 0 = none)
//   allowanceIsCliff                    (DE: allowance is a Freigrenze — total gains < it
//                                        are fully tax-free, but at/above it the WHOLE gain
//                                        is taxable from the first unit. UK/CA: deductible.)
//   allowanceIsProceedsCliff            (FI: like a cliff, but the trip-wire is total in-year
//                                        sale PROCEEDS, not gains. Below the threshold of
//                                        proceeds the whole gain is tax-free; at/above it the
//                                        whole gain is taxable. Caller passes proceedsTotal.)
//   rates { ...bands }                  (for the estimate)
//   disposalCounts(trade) -> bool       (disposal definition — UK excludes Steam Wallet)
//   classifyGain(disp)    -> { bucket, taxable, label, flagged }
//   feeDeductible                       (all true currently)
//   disclaimer                          (per-jurisdiction wording)
//   knownLimits                         (optional: short in-product "known limits" note)

// Apply a profile's annual exemption to a net gain, returning the gain that remains
// taxable AFTER the exemption. Three regimes:
//   - Proceeds cliff (FI small-sales exemption): the trip-wire is total in-year sale
//     PROCEEDS, not gains. If total proceeds are strictly below the threshold the whole
//     gain is tax-free (returns 0); at/above it the ENTIRE gain is taxable. The caller
//     must pass proceedsTotal (in the same currency as the gain being rolled up).
//   - Cliff (Freigrenze, DE): gains strictly below the threshold are fully tax-free
//     (returns 0); at/above it the ENTIRE gain is taxable (returns netGain).
//   - Deductible (UK allowance, default): the threshold is subtracted (returns
//     max(0, netGain - allowance)).
// inclusionRate (CA 50%) is applied by the caller AFTER this, on the taxable remainder.
function _applyExemption(netGain, profile, proceedsTotal) {
  const allowance = profile.allowance || 0;
  const g = Math.max(0, netGain);
  if (allowance <= 0) return g;
  if (profile.allowanceIsProceedsCliff) {                       // FI proceeds cliff
    const proceeds = Math.max(0, proceedsTotal || 0);
    return proceeds <= allowance ? 0 : g;
  }
  if (profile.allowanceIsCliff) return g < allowance ? 0 : g; // Freigrenze cliff
  return Math.max(0, g - allowance);                          // deductible allowance
}

// "Exemption used" for the progress bar. For a proceeds cliff it tracks proceeds vs the
// threshold (all-or-nothing once proceeds cross it); for a gains cliff it's all-or-nothing
// on gains; for a deductible allowance it's the portion of the allowance consumed.
function _exemptionUsed(netGain, profile, proceedsTotal) {
  const allowance = profile.allowance || 0;
  const g = Math.max(0, netGain);
  if (allowance <= 0) return 0;
  if (profile.allowanceIsProceedsCliff) {
    const proceeds = Math.max(0, proceedsTotal || 0);
    return Math.min(proceeds, allowance);
  }
  if (profile.allowanceIsCliff) return g < allowance ? Math.min(g, allowance) : allowance;
  return Math.min(g, allowance);
}

// Every tax total for a set of disposals, in whatever currency the amounts are in.
// Used by calculateCGT, the Trade History cards and the report, so they can't drift.
// items: [{ gain, gross, cls }] where cls is the profile's classifyGain() result.
//   - perDisposalInclusion (AU): losses come off undiscounted gains first, then
//     discounted ones, and the 50% discount applies to what is left.
//   - lossFactor (SE): only this share of a loss is deductible.
//   - lossReliefRate (DK): gains are taxed in full and losses can't be netted; a loss
//     is a separate deduction worth this percentage.
function _taxPosition(profile, items) {
  let gains = 0, losses = 0, proceeds = 0;
  let fullGains = 0, discGains = 0, discInclusion = 1;
  const buckets = {};
  items.forEach(i => {
    if (i.cls.taxable === false) return; // exempt, e.g. DE held over a year
    proceeds += i.gross || 0;
    const b = i.cls.bucket || 'cgt';
    buckets[b] = (buckets[b] || 0) + i.gain;
    if (i.gain > 0) {
      gains += i.gain;
      if (i.cls.inclusion != null && i.cls.inclusion < 1) { discGains += i.gain; discInclusion = i.cls.inclusion; }
      else fullGains += i.gain;
    } else losses += Math.abs(i.gain);
  });
  const net = gains - losses;

  let taxable;
  if (profile.perDisposalInclusion) {
    const lossLeft = Math.max(0, losses - fullGains);
    taxable = _applyExemption(Math.max(0, fullGains - losses) + Math.max(0, discGains - lossLeft) * discInclusion, profile, proceeds);
  } else if (profile.lossReliefRate != null) {
    taxable = _applyExemption(gains, profile, proceeds);
  } else {
    const factor = profile.lossFactor != null ? profile.lossFactor : 1;
    const inclusion = profile.inclusionRate != null ? profile.inclusionRate : 1;
    taxable = _applyExemption(gains - losses * factor, profile, proceeds) * inclusion; // CA: 50% inclusion
  }
  taxable = +taxable.toFixed(6);

  const r = profile.rates || {};
  let taxLow, taxHigh;
  if (profile.code === 'UK') {
    taxLow = taxable * (r.basic / 100);
    taxHigh = taxable * (r.higher / 100);
  } else if (profile.code === 'US') {
    // Losses net within long and short first, then across.
    const longNet = Math.max(0, buckets.long || 0), shortNet = Math.max(0, buckets.short || 0);
    const tot = longNet + shortNet;
    const tLong = tot > 0 ? taxable * (longNet / tot) : 0;
    const tShort = tot > 0 ? taxable * (shortNet / tot) : 0;
    taxLow = tLong * (r.longLow / 100) + tShort * (r.shortLow / 100);
    taxHigh = tLong * (r.longHigh / 100) + tShort * (r.shortHigh / 100);
  } else if (profile.code === 'FI') {
    const thr = r.threshold || 30000;
    taxLow = taxHigh = Math.min(taxable, thr) * (r.lower / 100) + Math.max(0, taxable - thr) * (r.upper / 100);
  } else if (profile.code === 'PL') {
    taxLow = taxable * (r.lower / 100);
    taxHigh = taxable * (r.upper / 100);
  } else {
    const relief = profile.lossReliefRate != null ? losses * (profile.lossReliefRate / 100) : 0;
    taxLow = taxHigh = Math.max(0, taxable * ((r.flat != null ? r.flat : 30) / 100) - relief);
  }
  return { gains, losses, net, proceeds, buckets, taxable, taxLow, taxHigh, allowanceUsed: _exemptionUsed(net, profile, proceeds) };
}

// Holding-period helper: months between an acquisition date and a disposal date.
function _monthsHeld(acqDate, sellDate) {
  if (!acqDate || !sellDate) return null;
  const a = new Date(acqDate), s = new Date(sellDate);
  if (isNaN(a) || isNaN(s)) return null;
  return (s - a) / (365.25 / 12 * 86400000);
}

// A disposal's acquisition date for the holding-period tests (US, DE, AU). With several
// purchases it is the latest, so no part counts as held longer than it was. Null when any
// part has no date (older sales), and each profile then takes the cautious reading.
function _disposalAcqDate(rc) {
  if (!rc || !Array.isArray(rc.lotMatches)) return null;
  const dates = [];
  rc.lotMatches.forEach(m => {
    if (Array.isArray(m.dateParts)) m.dateParts.forEach(p => dates.push(p.date || ''));
    else dates.push(m.date || '');
  });
  return dates.length && dates.every(Boolean) ? dates.sort()[dates.length - 1] : null;
}

const TAX_PROFILES = {
  UK: {
    code: 'UK', name: 'United Kingdom', taxCurrency: 'GBP',
    rulesFrom: '2025-04-06',
    taxYearStart(now) {
      now = now || new Date();
      const y = now.getFullYear(), m = now.getMonth() + 1;
      if (m > 4 || (m === 4 && now.getDate() >= 6)) return y + '-04-06';
      return (y - 1) + '-04-06';
    },
    taxYearLabel(now) {
      now = now || new Date();
      const y = now.getFullYear(), m = now.getMonth() + 1;
      if ((m >= 4 && now.getDate() >= 6) || m > 4) return y + '/' + (y + 1);
      return (y - 1) + '/' + y;
    },
    allowance: 3000,                 // £3,000 annual exempt amount (2024/25 to 2027/28, Autumn Budget Oct 2026)
    rates: { basic: 18, higher: 24 },
    feeDeductible: true,
    // v3.12.0: Steam-Wallet sales COUNT as disposals by default (the stricter,
    // safer reading — an asset-for-asset exchange is a disposal, CG12700 /
    // CRYPTO22100). Settings can switch back to the legacy position where only
    // real-money cashouts count. Unset key = counted. Stored as '1' / '0'.
    countSteamKey: 'cs2vault_uk_count_steam',
    countsSteam() {
      const v = (typeof window !== 'undefined' && window._store) ? window._store['cs2vault_uk_count_steam'] : undefined;
      return v !== '0' && v !== false && v !== 0;
    },
    disposalCounts(t) { return TAX_PROFILES.UK.countsSteam() || tradePlatform(t) !== 'steam'; },
    // Single CGT bucket — no holding-period split in the UK.
    classifyGain() { return { bucket: 'cgt', taxable: true, label: '', flagged: false }; },
    get disclaimer() {
      return TAX_PROFILES.UK.countsSteam()
        ? 'Estimated only. Steam Market sales are counted as disposals at the Steam Wallet value received (the stricter reading: exchanging one asset for another is a disposal). A bridge skin bought with that balance takes the balance spent as its cost, so its conversion loss offsets the Steam gain \u2014 finish each Steam \u2192 bridge \u2192 cash chain inside the same tax year. Whether a Valve-licensed skin is "property" at all remains legally undecided. This is not tax advice; consult a digital-asset-literate accountant before filing.'
        : 'Estimated only. Legacy position: Steam Wallet sales aren\u2019t taxable; CGT applies on real-money cashout. The "incl. Steam" figure shows the stricter reading where a Steam-to-Steam disposal also counts \u2014 an unsettled area (whether a Valve-licensed skin is "property" at all remains legally undecided). This is not tax advice; consult a digital-asset-literate accountant before filing.';
    },
  },
  US: {
    code: 'US', name: 'United States', taxCurrency: 'USD',
    rulesFrom: '2025-01-01',
    taxYearStart(now) { return (now || new Date()).getFullYear() + '-01-01'; },
    taxYearLabel(now) { return String((now || new Date()).getFullYear()); },
    allowance: 0,                    // no blanket annual capital-gains exemption
    // Indicative bands: long-term 0/15/20%; short-term taxed as ordinary income
    // (shown as an indicative ordinary band — the app can't know the user's bracket).
    rates: { longLow: 15, longHigh: 20, shortLow: 22, shortHigh: 37 },
    feeDeductible: true,
    disposalCounts() { return true; }, // every sale is a disposal
    // Short-term (held \u226412mo) vs long-term (>12mo). Unknown acq date -> short-term (conservative).
    classifyGain(disp) {
      const held = _monthsHeld(disp.acqDate, disp.sellDate);
      if (held == null) return { bucket: 'short', taxable: true, label: 'short-term (acq. date unknown)', flagged: true };
      return held > 12
        ? { bucket: 'long', taxable: true, label: 'long-term', flagged: false }
        : { bucket: 'short', taxable: true, label: 'short-term', flagged: false };
    },
    disclaimer: 'Estimated only and not tax advice. The US taxes every disposal: short-term gains (assets held 12 months or less) are taxed as ordinary income; long-term gains (held more than 12 months) use the 0/15/20% bands. Edge case not modelled: knives and rare items may qualify as "collectibles", whose long-term gains are taxed at up to 28% (not the 0/15/20% bands shown) \u2014 review high-value items with a CPA. 1099-K: marketplaces may report your GROSS proceeds to the IRS (federal reporting threshold reverted to $20,000 AND 200+ transactions for 2025 onward under the OBBB Act; individual states may set lower thresholds); the app\u2019s per-disposal cost-basis records are your defence for reporting the actual gain rather than the gross. Disposals whose acquisition date is unknown (imported before lot tracking) are treated as short-term. Consult a qualified tax professional / CPA.',
    knownLimits: 'Collectibles rate (up to 28% on long-term gains for knives/rare items) is not modelled \u2014 the 0/15/20% bands are shown. 1099-K marketplace reporting is gross-proceeds; keep your cost-basis records.',
  },
  DE: {
    code: 'DE', name: 'Germany', taxCurrency: 'EUR',
    rulesFrom: '2024-01-01',
    taxYearStart(now) { return (now || new Date()).getFullYear() + '-01-01'; },
    taxYearLabel(now) { return String((now || new Date()).getFullYear()); },
    allowance: 1000,                 // \u00a723 EStG Freigrenze (\u20ac600 historically, \u20ac1,000 from 2024)
    allowanceIsCliff: true,          // Freigrenze: total in-year gains < \u20ac1,000 are tax-free,
                                     // at/above \u20ac1,000 the WHOLE gain is taxable from the first euro
    rates: { flat: 30 },             // indicative personal income-tax rate on sub-12mo private sales
    feeDeductible: true,
    disposalCounts() { return true; },
    // \u00a723 EStG private sale: gain is TAX-FREE if the asset was held > 1 year.
    // Only sub-12-month disposals are taxable. Unknown acq date -> treat as taxable (conservative).
    classifyGain(disp) {
      const held = _monthsHeld(disp.acqDate, disp.sellDate);
      if (held == null) return { bucket: 'taxable', taxable: true, label: 'taxable (acq. date unknown)', flagged: true };
      return held > 12
        ? { bucket: 'exempt', taxable: false, label: 'exempt (held > 1 year)', flagged: false }
        : { bucket: 'taxable', taxable: true, label: 'taxable (held \u2264 1 year)', flagged: false };
    },
    disclaimer: 'Estimated only and not tax advice (keine Steuerberatung). Under \u00a7 23 EStG, private sales of an asset held longer than one year are tax-free; only disposals within the 1-year holding period are taxable. The \u20ac1,000 Freigrenze is a cliff, not an allowance: if your total taxable private-sale gains for the year stay below \u20ac1,000 they are entirely tax-free, but once they reach \u20ac1,000 the whole amount is taxable from the first euro. The Freigrenze pools ALL of your private sales in the year (crypto, gold, other valuables \u2014 not just skins), so this skins-only view is necessarily partial: add your other \u00a7 23 disposals before judging whether the \u20ac1,000 cliff is crossed. Disposals whose acquisition date is unknown (imported before lot tracking) are treated as taxable. Consult a Steuerberater.',
    knownLimits: 'The \u20ac1,000 Freigrenze covers ALL your \u00a7 23 EStG private sales for the year, not just skins \u2014 combine with any other private-sale gains (crypto, gold, etc.) before judging the cliff.',
  },
  CA: {
    code: 'CA', name: 'Canada', taxCurrency: 'CAD',
    rulesFrom: '2025-01-01',
    taxYearStart(now) { return (now || new Date()).getFullYear() + '-01-01'; },
    taxYearLabel(now) { return String((now || new Date()).getFullYear()); },
    allowance: 0,                    // no separate annual capital-gains exemption for this asset class
    inclusionRate: 0.5,              // only 50% of a net capital gain is taxable
                                     // Classification (v3.6.1): skins held for investment are
                                     // ORDINARY CAPITAL PROPERTY (ITA s.54 PUP is a use test -
                                     // "primarily for personal use or enjoyment" - which
                                     // investment holdings fail). So NO $1,000 PUP floor
                                     // (s.46(1)) and losses ARE deductible (s.40(2)(g)(iii)
                                     // loss denial doesn't engage). The alternative PUP
                                     // reading is disclosed in the disclaimer/knownLimits.
    rates: { flat: 25 },             // indicative marginal rate applied to the taxable (50%) portion
    feeDeductible: true,
    disposalCounts() { return true; },
    classifyGain() { return { bucket: 'capital', taxable: true, label: '', flagged: false }; },
    disclaimer: 'Estimated only and not tax advice. Canada uses the adjusted cost base (ACB / pooling) and includes 50% of a net capital gain in taxable income (the inclusion rate). This app treats skins held for investment as ordinary capital property: gains and losses are computed on real cost and proceeds, and capital losses are deductible against capital gains in the normal way. Alternative reading: if you hold skins primarily for personal use or enjoyment rather than investment, the CRA personal-use-property (PUP) rules apply instead \u2014 cost and proceeds are each deemed to be at least CAD $1,000 per disposal, losses are generally denied (deemed nil), and listed-personal-property (LPP) losses can only offset LPP gains; this app does NOT apply those rules. Note also that frequent, business-like flipping can be assessed as business income (100% taxable) rather than capital gains. The estimate applies an indicative marginal rate to the taxable (50%) portion. Consult a qualified Canadian tax professional.',
    knownLimits: 'Skins are treated as investor-held ordinary capital property: losses deductible, no CAD $1,000 personal-use-property floor. If your skins are genuinely personal-use property (held for enjoyment, not investment), the $1,000 floor and denied-loss / LPP ring-fencing rules apply instead \u2014 review with an accountant. Business-like trading may be taxed as income, not capital gains.',
  },
  SE: {
    code: 'SE', name: 'Sweden', taxCurrency: 'SEK',
    rulesFrom: '2025-01-01',
    taxYearStart(now) { return (now || new Date()).getFullYear() + '-01-01'; },
    taxYearLabel(now) { return String((now || new Date()).getFullYear()); },
    allowance: 0,                    // no general allowance for this asset class (the SEK 50k
                                     // personal-asset exemption is real-property/personalty specific; not relied on here)
    rates: { flat: 30 },             // flat 30% on capital income (kapitalvinst)
    lossFactor: 0.7,                 // only 70% of a loss is deductible (Skatteverket, andra tillg\u00e5ngar)
    lossNote: '70% of losses deductible',
    feeDeductible: true,
    disposalCounts() { return true; },
    classifyGain() { return { bucket: 'capital', taxable: true, label: '', flagged: false }; },
    disclaimer: 'Estimated only and not tax advice (ej skatter\u00e5dgivning). Skatteverket says virtual goods such as skins that you buy and later sell for money or other payment outside the game are taxed as a sale of other assets, as capital income. This app treats your skins as investments (kapitalplaceringstillg\u00e5ngar): gains are taxed at 30%, only 70% of a loss is deductible, cost is worked out by the average method and there is no allowance. Report on form K4, section D. Skins you mainly use in the game may instead count as personal assets, where up to 50,000 kr of gains a year is tax-free but losses can\u2019t be deducted. The app does not apply that rule. Consult a Swedish skatter\u00e5dgivare / revisor.',
    knownLimits: 'The 50,000 kr allowance for personal assets is not applied, because skins held as an investment don\u2019t qualify. Every sale is counted, including Steam Market sales, although Skatteverket refers to payment received outside the game.',
  },
  PL: {
    code: 'PL', name: 'Poland', taxCurrency: 'PLN',
    rulesFrom: '2025-01-01',
    taxYearStart(now) { return (now || new Date()).getFullYear() + '-01-01'; },
    taxYearLabel(now) { return String((now || new Date()).getFullYear()); },
    allowance: 0,                    // the 30,000 z\u0142 tax-free amount covers ALL income on the scale, so
                                     // salary usually uses it up; the app can't see it (disclosed)
    // Skins are property rights (prawa maj\u0105tkowe, art. 18 PIT), taxed on the progressive
    // scale and reported on PIT-36: KIS ruling 0115-KDIT3.4011.777.2025.1.PS, 4 Dec 2025.
    // Before v3.20.0 this profile used the flat 19% that applies to shares and crypto.
    rates: { lower: 12, upper: 32, threshold: 120000 },
    feeDeductible: true,
    disposalCounts() { return true; },
    classifyGain() { return { bucket: 'capital', taxable: true, label: '', flagged: false }; },
    disclaimer: 'Estimated only and not tax advice (to nie jest porada podatkowa). The Polish tax authority (KIS) treats in-game items such as skins as property rights, so occasional private sales are taxed on the normal income tax scale: 12%, or 32% on income above 120,000 z\u0142 a year. The estimate shows both. Report on PIT-36. The 30,000 z\u0142 tax-free amount covers all of your scale income together, so if your salary already uses it there is nothing left for skins, and if you have little other income you may owe less than shown. Documented purchase costs and fees are deductible. Regular, organised trading can be treated as a business, with different rates. Consult a Polish doradca podatkowy.',
    knownLimits: 'The app can\u2019t see your other income, so it doesn\u2019t apply the 30,000 z\u0142 tax-free amount or choose between 12% and 32%. Business treatment and carrying losses to later years are not modelled.',
  },
  AU: {
    code: 'AU', name: 'Australia', taxCurrency: 'AUD',
    rulesFrom: '2024-07-01',
    // Australian tax year: 1 July \u2013 30 June.
    taxYearStart(now) {
      now = now || new Date();
      const y = now.getFullYear(), m = now.getMonth() + 1;
      return (m >= 7 ? y : y - 1) + '-07-01';
    },
    taxYearLabel(now) {
      now = now || new Date();
      const y = now.getFullYear(), m = now.getMonth() + 1;
      const start = (m >= 7 ? y : y - 1);
      return start + '/' + (start + 1);
    },
    allowance: 0,
    // The 50% CGT discount is HOLDING-PERIOD GATED (only gains on assets held >12mo),
    // so inclusion is decided per disposal, not as a flat profile rate.
    perDisposalInclusion: true,
    rates: { flat: 32 },             // indicative: 30% bracket ($45k to $135k) + 2% Medicare levy
    feeDeductible: true,
    disposalCounts() { return true; },
    // >12mo held -> eligible for the 50% CGT discount (incl 0.5); else full gain (incl 1.0).
    // Unknown acq date -> no discount (conservative, full inclusion), flagged.
    classifyGain(disp) {
      const held = _monthsHeld(disp.acqDate, disp.sellDate);
      if (held == null) return { bucket: 'full', taxable: true, label: 'no discount (acq. date unknown)', flagged: true, inclusion: 1 };
      return held > 12
        ? { bucket: 'discount', taxable: true, label: 'discounted (50% \u2014 held > 1 year)', flagged: false, inclusion: 0.5 }
        : { bucket: 'full', taxable: true, label: 'full (held \u2264 1 year)', flagged: false, inclusion: 1 };
    },
    disclaimer: 'Estimated only and not tax advice. Australia includes net capital gains in your assessable income and taxes them at your marginal rate; the figures here use an indicative rate because the app can\u2019t know your bracket. The 50% CGT discount applies only to assets held more than 12 months \u2014 the app applies it per disposal based on the matched lot dates. Disposals whose acquisition date is unknown (imported before lot tracking) get NO discount (full gain), flagged. Note: assets acquired for $10,000 or less may be exempt as a personal-use asset (and personal-use-asset losses are disregarded) \u2014 the app does NOT apply this exemption, so low-value items may be over-counted. Losses are taken off gains before the discount, using undiscounted gains first. The law changes on 1 July 2027: gains that build up from then get cost-base indexation and a 30% minimum tax instead of the discount. Gains built up before that date keep it. This profile covers sales up to 30 June 2027. Consult a registered Australian tax agent.',
    knownLimits: 'The $10,000 personal-use-asset CGT exemption is NOT applied (low-value items may be over-counted). The marginal rate is indicative (30% plus the 2% Medicare levy). The rules for gains from 1 July 2027 (indexation and a 30% minimum tax) are law but not yet modelled.',
  },
  NO: {
    code: 'NO', name: 'Norway', taxCurrency: 'NOK',
    rulesFrom: '2025-01-01',
    taxYearStart(now) { return (now || new Date()).getFullYear() + '-01-01'; },
    taxYearLabel(now) { return String((now || new Date()).getFullYear()); },
    allowance: 0,
    // Skins are treated as a general asset (like crypto), taxed at the flat 22% ordinary
    // capital-income rate \u2014 NOT the 1.72 share/dividend uplift (that's shares-only).
    rates: { flat: 22 },
    feeDeductible: true,
    disposalCounts() { return true; },
    classifyGain() { return { bucket: 'capital', taxable: true, label: '', flagged: false }; },
    disclaimer: 'Estimated only and not tax advice (ikke skatter\u00e5dgivning). Norway taxes general capital gains (including crypto-like assets) as ordinary income at a flat 22%, regardless of holding period. The 1.72 upward adjustment factor that pushes shares/dividends to an effective 37.84% does NOT apply to this asset class \u2014 skins are treated as a general asset, not a share. Cost basis uses FIFO. Losses are deductible against income. Consult a Norwegian skatter\u00e5dgiver.',
    knownLimits: 'Treated as a general (crypto-like) asset at 22%, not a share \u2014 if the tax office were to treat skins as a financial instrument the 1.72 uplift (eff. 37.84%) could apply. Verify classification.',
  },
  DK: {
    code: 'DK', name: 'Denmark', taxCurrency: 'DKK',
    rulesFrom: '2026-01-01',
    taxYearStart(now) { return (now || new Date()).getFullYear() + '-01-01'; },
    taxYearLabel(now) { return String((now || new Date()).getFullYear()); },
    allowance: 0,
    // Denmark taxes speculative personal-asset gains as PERSONAL INCOME at the user's
    // marginal rate. 2026: about 37-38%, 44.57% ceiling above 641,200 kr, 52.07% above
    // 777,900 kr, 57.07% above 2,592,700 kr. The app can't know the bracket.
    rates: { flat: 42 },             // indicative
    lossReliefRate: 26,              // losses go in box 58 (assessed deduction, worth about 26%) and
                                     // can't be netted against gains in box 20 (skat.dk, skins)
    lossNote: 'Losses can\u2019t be netted: deducted separately at about 26%',
    feeDeductible: true,
    disposalCounts() { return true; },
    classifyGain() { return { bucket: 'income', taxable: true, label: '', flagged: false }; },
    disclaimer: 'Estimated only and not tax advice (ikke skatter\u00e5dgivning). Skattestyrelsen says profit on skins you buy or win in order to resell is taxable as other personal income, wherever you sell them, including the Steam Market. Your rate depends on your income: in 2026 roughly 37% to 38% for most people, up to about 45% above 641,200 kr, about 52% above 777,900 kr and about 57% above 2,592,700 kr. The app shows an indicative 42%. No labour market contribution (AM-bidrag) is due on these gains. Losses can\u2019t be netted against gains: gains go in box 20 and losses in box 58, where a loss is worth roughly 26%. The estimate works that way. Cost uses FIFO, in DKK. Skins you bought to use yourself fall outside these rules. VAT (moms) can apply if you sell for more than 50,000 kr in a year. Consult a Danish revisor / skatter\u00e5dgiver before filing.',
    knownLimits: 'The 42% rate and the 26% value of losses are indicative and depend on your income and municipality. VAT is not modelled. Every skin is treated as bought for resale.',
  },
  FI: {
    code: 'FI', name: 'Finland', taxCurrency: 'EUR',
    rulesFrom: '2025-01-01',
    taxYearStart(now) { return (now || new Date()).getFullYear() + '-01-01'; },
    taxYearLabel(now) { return String((now || new Date()).getFullYear()); },
    // \u20ac1,000 small-sales exemption: tax-free only if TOTAL annual sale proceeds are
    // at or below \u20ac1,000 (TVL \u00a748.6), not a gains cliff. Modelled as a proceeds cliff.
    allowance: 1000,
    allowanceIsProceedsCliff: true,
    rates: { lower: 30, upper: 34, threshold: 30000 }, // 30% up to \u20ac30k capital income, 34% above
    feeDeductible: true,
    disposalCounts() { return true; },
    classifyGain() { return { bucket: 'capital', taxable: true, label: '', flagged: false }; },
    disclaimer: 'Estimated only and not tax advice (ei veroneuvontaa). Finland taxes capital income at 30% up to \u20ac30,000 of capital income per year and 34% above that. A small-sales exemption makes your gains tax-free if your TOTAL sale proceeds for the year stay at or below \u20ac1,000 (TVL \u00a748.6); once your total proceeds cross \u20ac1,000, the whole gain is taxable. The app tracks your total in-year proceeds against this threshold. Each disposal (including swaps) is a taxable event; cost basis can use actual cost or the deemed-acquisition-cost (hankintameno-olettama) rule, which the app does NOT apply. Report on form 9. Consult a Finnish veroasiantuntija.',
    knownLimits: 'The \u20ac1,000 small-sales exemption is keyed off your total in-year sale proceeds (correct per TVL \u00a748.6). The proceeds total only covers items tracked in the app \u2014 add any other virtual-currency sales before judging the boundary. The deemed-acquisition-cost (hankintameno-olettama) option is not modelled (the app uses actual cost, so it may overstate tax). The 30%/34% split is on total capital income, which the app sees only partially.',
  },
};

function getActiveTaxProfile() {
  return TAX_PROFILES[getTaxJurisdiction()] || TAX_PROFILES.UK;
}

// --- Back-compat shims (UK-derived) ---------------------------------------
function getTaxYearStart() { return getActiveTaxProfile().taxYearStart(new Date()); }

// Resolve the effective platform for a trade record.
// Explicit platform wins. For older records that predate consistent platform
// capture, infer from the fee rate: ~15% = Steam Market, anything else = CSFloat.
// (Steam Market total fee is 15%; CSFloat is 2%.) This stops a 15%-fee Steam
// sale from being mislabelled "CSFloat" and wrongly counted toward CGT.
function tradePlatform(t) {
  if (t.platform) return t.platform;
  if (t.feePercent != null && t.feePercent >= 13) return 'steam';
  return 'csfloat';
}

// ========================
// COST BASIS ENGINE (v2.10.0 — Vault Pro Phase 2)
// ========================
// Lots are the source of truth for tax. Each holding carries a `lots[]` array;
// `buyPrice`/`qty` on the holding are a derived weighted-average MIRROR so the
// 100+ existing read sites keep working untouched.
//
// A disposal consumes lots per the active cost-basis method:
//   - pooling  : average cost. The UK adds same-day and 30-day matching (_matchUK)
//   - fifo     : oldest lots first (US default, Germany)
//   - specific : consume the item's own lots in stored order (current behaviour)
// The method is a per-jurisdiction setting; UK = pooling, locked for now.

const COST_BASIS_KEY = 'cs2vault_cost_basis_method';
const TAX_JURISDICTION_KEY = 'cs2vault_tax_jurisdiction';

// Jurisdiction → cost-basis method. UK is locked to pooling for now; the others
// are declared so the engine + future tax profiles can plug straight in.
const JURISDICTION_METHODS = {
  UK: 'pooling',
  US: 'fifo',
  DE: 'fifo',
  CA: 'pooling',
  AU: 'pooling',   // ATO accepts methods; pooling/average is a reasonable default
  SE: 'pooling',   // Sweden uses genomsnittsmetoden (average-cost) for securities-like assets
  NO: 'fifo',      // Norway uses FIFO for crypto-like assets
  FI: 'fifo',      // Finland FIFO (hankintameno actual-cost; FIFO ordering)
  DK: 'fifo',      // Denmark FIFO
  PL: 'fifo',      // Poland — FIFO a reasonable default
};

function getTaxJurisdiction() {
  // Multi-jurisdiction is a Pro feature — free users are clamped to UK
  // regardless of any stored value (so the engine, exports and badges all
  // behave as UK without touching the gated-feature code itself).
  if (!featureUnlocked('multiJurisdiction')) return 'UK';
  const j = window._store[TAX_JURISDICTION_KEY];
  return (j && JURISDICTION_METHODS[j]) ? j : 'UK';
}

// The effective method. For UK it is force-locked to pooling regardless of any
// stored override (pooling is mandatory under HMRC S.104). Other jurisdictions
// fall back to their default but may be overridden by the stored method —
// but choosing a non-default method is a Pro feature, so free users get the
// jurisdiction default only.
function getCostBasisMethod() {
  const j = getTaxJurisdiction();
  if (j === 'UK') return 'pooling';
  if (!featureUnlocked('costBasisMethod')) return JURISDICTION_METHODS[j] || 'pooling';
  const stored = window._store[COST_BASIS_KEY];
  if (stored === 'pooling' || stored === 'fifo' || stored === 'specific') return stored;
  return JURISDICTION_METHODS[j] || 'pooling';
}

function costBasisMethodLabel(m) {
  return m === 'pooling' ? 'Average cost (Section 104 pool)'
       : m === 'fifo'    ? 'FIFO (first-in, first-out)'
       : m === 'specific'? 'Specific identification'
       : m;
}

// Has any disposal already happened in the current tax year? (used to warn on
// a mid-year method change, which would re-base already-reported gains).
function _hasDisposalsThisTaxYear() {
  try {
    const start = getTaxYearStart();
    return (Array.isArray(tradeHistory) ? tradeHistory : []).some(t => t.sellDate && t.sellDate >= start);
  } catch (e) { return false; }
}

async function setTaxJurisdiction(j) {
  if (!JURISDICTION_METHODS[j]) j = 'UK';
  // Non-UK jurisdictions are a Pro feature. Free users are kept on UK.
  if (j !== 'UK' && !featureUnlocked('multiJurisdiction')) {
    const sel = document.getElementById('settingsJurisdiction');
    if (sel) sel.value = 'UK';
    showProToast('multiJurisdiction');
    return;
  }
  if (_hasDisposalsThisTaxYear()) {
    if (!(await confirmDialog({ title: 'Change tax country?', ok: 'Change', danger: false, message: 'You already have disposals recorded in the current tax year. Changing jurisdiction changes how their cost basis is matched, which will alter your reported gains for this year. Continue?' }))) {
      // revert the dropdown to the stored value
      const sel = document.getElementById('settingsJurisdiction');
      if (sel) sel.value = getTaxJurisdiction();
      return;
    }
  }
  window._storeSet(TAX_JURISDICTION_KEY, j);
  // UK forces pooling; otherwise default the method to the jurisdiction default.
  if (j === 'UK') window._storeSet(COST_BASIS_KEY, 'pooling');
  else window._storeSet(COST_BASIS_KEY, JURISDICTION_METHODS[j]);
  syncCostBasisSettingsUI();
  try { renderHistory(); } catch (e) {}
  toast('Tax jurisdiction set to ' + j, 'success');
}

async function setCostBasisMethod(m) {
  const j = getTaxJurisdiction();
  if (j === 'UK') {
    // Locked — pooling is mandatory under HMRC S.104.
    toast('UK is locked to Section 104 pooling', 'info');
    syncCostBasisSettingsUI();
    return;
  }
  // Choosing a method is a Pro feature (free non-UK users get the default).
  if (!featureUnlocked('costBasisMethod')) {
    syncCostBasisSettingsUI();
    showProToast('costBasisMethod');
    return;
  }
  if (m !== 'pooling' && m !== 'fifo' && m !== 'specific') return;
  if (_hasDisposalsThisTaxYear()) {
    if (!(await confirmDialog({ title: 'Change cost-basis method?', ok: 'Change', danger: false, message: 'Changing the cost-basis method mid-year re-bases gains for disposals already recorded in this tax year. Continue?' }))) {
      syncCostBasisSettingsUI();
      return;
    }
  }
  window._storeSet(COST_BASIS_KEY, m);
  syncCostBasisSettingsUI();
  try { renderHistory(); } catch (e) {}
  toast('Cost basis method: ' + costBasisMethodLabel(m), 'success');
}

// v3.12.0: UK — count Steam Market (wallet) sales as CGT disposals.
async function setUkCountSteam(on) {
  const cur = TAX_PROFILES.UK.countsSteam();
  if (!!on === cur) return;
  if (_hasDisposalsThisTaxYear()) {
    if (!(await confirmDialog({ title: 'Change what counts for CGT?', ok: 'Change', danger: false, message: 'This changes which of this tax year\u2019s recorded sales count toward CGT, so your reported gains will change. Continue?' }))) {
      syncCostBasisSettingsUI();
      return;
    }
  }
  window._storeSet(TAX_PROFILES.UK.countSteamKey, on ? '1' : '0');
  syncCostBasisSettingsUI();
  try { renderHistory(); } catch (e) {}
  try { renderHoldings(); } catch (e) {}
  toast(on ? 'Steam sales now count toward CGT' : 'Steam sales excluded from CGT (legacy position)', 'success');
}

// Reflect stored jurisdiction/method into the Settings dropdowns + lock state.
function syncCostBasisSettingsUI() {
  const j = getTaxJurisdiction();
  const m = getCostBasisMethod();
  const jSel = document.getElementById('settingsJurisdiction');
  const mSel = document.getElementById('settingsCostBasis');
  const note = document.getElementById('costBasisNote');
  const methodUnlocked = featureUnlocked('costBasisMethod');
  if (jSel) jSel.value = j;
  const stmRow = document.getElementById('ukCountSteamRow');
  if (stmRow) stmRow.style.display = (j === 'UK') ? 'flex' : 'none';
  const stmCb = document.getElementById('ukCountSteam');
  if (stmCb) stmCb.checked = TAX_PROFILES.UK.countsSteam();
  if (mSel) {
    mSel.value = m;
    // Disabled for UK (locked to pooling) OR when the method-choice feature is
    // gated (free tier gets the jurisdiction default only).
    const disabled = (j === 'UK') || !methodUnlocked;
    mSel.disabled = disabled;
    mSel.style.opacity = disabled ? '0.55' : '1';
  }
  if (note) {
    if (j === 'UK') {
      note.textContent = 'UK is locked to Section 104 pooling (average cost) with same-day + 30-day rules.';
    } else if (!methodUnlocked) {
      note.textContent = 'Active method: ' + costBasisMethodLabel(m) + '. Choosing a different method is a Vault Pro feature.';
    } else {
      note.textContent = 'Active method: ' + costBasisMethodLabel(m) + '. Changing it mid-year re-bases recorded gains.';
    }
  }
}

// Build a single lot from a holding-like buy. unitCost is GBP (the internal base).
function makeLot(qty, unitCost, date, origCurrency, fxRate, origAmount, lotId) {
  return {
    id: lotId || uid(),
    qty: qty,
    unitCost: +(+unitCost).toFixed(6),
    date: date || '',
    origCurrency: origCurrency || 'GBP',
    fxRate: (fxRate != null) ? fxRate : 1,
    origAmount: (origAmount != null) ? origAmount : +(+unitCost).toFixed(6),
  };
}

// Ensure a holding has a lots[] array. Lossless: a holding with no lots becomes
// a single lot from its existing buyPrice/qty/buyDate + FX provenance.
function ensureLots(h) {
  if (Array.isArray(h.lots) && h.lots.length) return h.lots;
  h.lots = [ makeLot(h.qty, h.buyPrice, h.buyDate, h.origCurrency, h.fxRate, h.origAmount) ];
  return h.lots;
}

// Reduce a holding's lots in place by `qty`, per the chosen method, so the
// stored lot structure reflects what's actually been sold. For pooling the
// drain is proportional across lots (the pool has one average anyway); for
// FIFO/specific the oldest/stored-order lots go first.
function consumeLotsInPlace(h, qty, method) {
  const used = [];
  if (!Array.isArray(h.lots) || !h.lots.length) return used;
  let remaining = qty;
  if (method === 'fifo') {
    h.lots = [...h.lots].sort((a, b) => (a.date || '') < (b.date || '') ? -1 : (a.date || '') > (b.date || '') ? 1 : 0);
  }
  for (const l of h.lots) {
    if (remaining <= 0) break;
    const d = Math.min(l.qty, remaining);
    if (d > 0) used.push({ qty: d, unitCost: lotPaid(l), date: l.date || '' });
    l.qty -= d; remaining -= d;
  }
  h.lots = h.lots.filter(l => l.qty > 1e-9);
  recalcHoldingFromLots(h);
  return used;
}

// Take `qty` sold units out of a holding. Returns what each of them cost, and `acq`: the
// purchases they came from at the price really paid, which is saved on the sale.
// Pooling: the average, and the units left keep that same average.
// FIFO/specific: the actual cost of the lots used up.
// Either way, cost sold + cost left = cost before.
// RULE: open purchases + every sale's `acq` = everything ever bought. The tax matching
// needs that, so pooling keeps the real price in `paid` when it writes the average.
function takeFromHolding(h, qty) {
  const method = getCostBasisMethod();
  const avg = h.buyPrice, costBefore = h.buyPrice * h.qty;
  // Lots that don't add up to the holding's quantity would lose units here, so rebuild them
  if (Math.abs(ensureLots(h).reduce((a, l) => a + l.qty, 0) - h.qty) > 1e-6) { h.lots = null; ensureLots(h); }
  const acq = consumeLotsInPlace(h, qty, method);
  if (!h.lots.length) { h.qty = 0; return { buyPrice: avg, acq }; }
  if (method === 'pooling') {
    h.lots.forEach(l => { l.paid = lotPaid(l); l.unitCost = avg; });
    recalcHoldingFromLots(h);
    return { buyPrice: avg, acq };
  }
  return { buyPrice: +((costBefore - h.buyPrice * h.qty) / qty).toFixed(6), acq };
}
function lotPaid(l) { return l.paid != null ? l.paid : l.unitCost; }

// Share one sale's purchases between several sale lines, in order.
function splitAcq(acq, quantities) {
  const left = acq.map(a => ({ ...a }));
  return quantities.map(q => {
    const out = [];
    for (const a of left) {
      if (q <= 1e-9) break;
      const d = Math.min(a.qty, q);
      if (d > 0) { out.push({ ...a, qty: d }); a.qty -= d; q -= d; }
    }
    return out;
  });
}

// Recompute a holding's derived qty + weighted-average buyPrice from its lots.
// Called after any lot mutation (add / top-up). Keeps every legacy read correct.
function recalcHoldingFromLots(h) {
  if (!Array.isArray(h.lots) || !h.lots.length) return h;
  let q = 0, cost = 0;
  h.lots.forEach(l => { q += l.qty; cost += l.qty * l.unitCost; });
  h.qty = q;
  h.buyPrice = q > 0 ? +(cost / q).toFixed(6) : 0;
  // Surface the most recent lot date as the holding buyDate (display only)
  const dated = h.lots.map(l => l.date).filter(Boolean).sort();
  if (dated.length) h.buyDate = dated[dated.length - 1];
  return h;
}

// Group buys (lots) and sells (trades) by a stable item key. Trades reference the
// item by name+type (that's all the history stores), so we key on the same.
function _itemKey(name, type) {
  return (name || '').trim().toLowerCase() + '|' + (type || '').trim().toLowerCase();
}

// Core matcher: given a chronological list of timeline events for ONE item, run
// the chosen method and annotate each disposal with { costBasis, gain, lotMatches }.
// events: [{ kind:'buy', date, lots:[...] } | { kind:'sell', date, trade }]  (already sorted)
function _matchItemTimeline(events, method) {
  // Working pool of lots (clones, so we never mutate stored data)
  let pool = [];
  const results = []; // disposal results in event order

  const consumeFromPool = (qtyNeeded) => {
    // Consume by method from the current pool. Returns total cost consumed and the
    // set of source lot dates consumed (with qty), so the caller can classify the
    // disposal's holding period (US long/short, DE 1-year exemption).
    let cost = 0, remaining = qtyNeeded;
    const dateParts = []; // [{ qty, date }]
    if (method === 'pooling') {
      // Section 104: single average price across the whole pool
      const poolQty = pool.reduce((a, l) => a + l.qty, 0);
      const poolCost = pool.reduce((a, l) => a + l.qty * l.unitCost, 0);
      const avg = poolQty > 0 ? poolCost / poolQty : 0;
      const take = Math.min(remaining, poolQty);
      cost = take * avg;
      // Oldest units go first for the dates, and what is left stays at the average
      pool.forEach(l => { l.unitCost = avg; });
      let drain = take;
      for (const l of pool) {
        if (drain <= 0) break;
        const d = Math.min(l.qty, drain);
        if (d > 0) dateParts.push({ qty: d, date: l.date });
        l.qty -= d; drain -= d;
      }
      pool = pool.filter(l => l.qty > 1e-9);
      remaining -= take;
    } else if (method === 'fifo') {
      for (const l of pool) {
        if (remaining <= 0) break;
        const d = Math.min(l.qty, remaining);
        if (d > 0) dateParts.push({ qty: d, date: l.date });
        cost += d * l.unitCost; l.qty -= d; remaining -= d;
      }
      pool = pool.filter(l => l.qty > 1e-9);
    } else { // specific — consume in stored lot order (mirrors current row behaviour)
      for (const l of pool) {
        if (remaining <= 0) break;
        const d = Math.min(l.qty, remaining);
        if (d > 0) dateParts.push({ qty: d, date: l.date });
        cost += d * l.unitCost; l.qty -= d; remaining -= d;
      }
      pool = pool.filter(l => l.qty > 1e-9);
    }
    return { cost, shortfall: remaining, dateParts };
  };

  for (const ev of events) {
    if (ev.kind === 'buy') {
      // Clone lots into the pool, each with its acquisition date
      ev.lots.forEach(l => pool.push({ qty: l.qty, unitCost: l.unitCost, date: l.date || '' }));
      continue;
    }
    // sell
    const t = ev.trade;
    const qty = t.qty;
    let matchedCost = 0, matchedQty = 0;
    const lotMatches = [];

    const r = consumeFromPool(qty);
    matchedCost = r.cost;
    matchedQty = qty - r.shortfall;
    if (matchedQty > 0) lotMatches.push({ qty: matchedQty, unitCost: +(matchedCost / matchedQty).toFixed(6), rule: method, dateParts: r.dateParts });

    // Fallback: if we couldn't match all qty from lots (e.g. legacy data with
    // sells but no recorded buys), back-fill the shortfall at the trade's stored
    // buyPrice so the gain still reconciles instead of overstating.
    if (matchedQty < qty) {
      const short = qty - matchedQty;
      const fallbackUnit = (t.buyPrice != null) ? t.buyPrice : 0;
      matchedCost += short * fallbackUnit;
      matchedQty += short;
      lotMatches.push({ qty: short, unitCost: +(+fallbackUnit).toFixed(6), rule: 'legacy-fallback' });
    }

    results.push(_disposalResult(t, matchedCost, lotMatches));
  }
  return results;
}
function _disposalResult(t, cost, lotMatches) {
  const gross = (t.gross != null) ? t.gross : t.sellPrice * t.qty;
  const fee = (t.feeAmount != null) ? t.feeAmount : gross * (t.feePercent / 100);
  return { id: t.id, costBasis: +cost.toFixed(6), gain: +(gross - fee - cost).toFixed(6), lotMatches };
}

// UK share matching (TCGA 1992 s.104 to s.106A) for ONE item. Each sale is matched with:
//   1. purchases on the same day
//   2. purchases in the 30 days AFTER it, earliest sale and earliest purchase first
//   3. the average cost of everything else held at that point
// buys:  [{ qty, unitCost, date }] every purchase at the price really paid
// sells: [trade]. Sales saved before v3.22.0 have no `acq`, so what they came from is
// not known: those keep the cost saved at the time unless rule 1 or 2 finds a match.
function _matchUK(buys, sells) {
  const isDay = d => /^\d{4}-\d{2}-\d{2}$/.test(d || '');
  const dayNo = d => Date.parse(d + 'T00:00:00Z') / 86400000;
  const lots = buys.map(b => ({ qty: b.qty, unitCost: b.unitCost, date: isDay(b.date) ? b.date : '', tradeId: b.tradeId }))
    .sort((a, b) => a.date < b.date ? -1 : a.date > b.date ? 1 : 0);
  const rows = sells.map((t, i) => ({ t, i, date: isDay(t.sellDate) ? t.sellDate : '', need: t.qty, cost: 0, matches: [] }))
    .sort((a, b) => a.date < b.date ? -1 : a.date > b.date ? 1 : a.i - b.i);
  // An undated play skin only ever counts towards its own sale
  const isOwn = t => Array.isArray(t.acq) && t.acq.some(a => a.own);
  const take = (row, lot, rule) => {
    const q = Math.min(row.need, lot.qty);
    if (q <= 1e-9) return;
    row.need -= q; lot.qty -= q; row.cost += q * lot.unitCost;
    row.matches.push({ qty: q, unitCost: +lot.unitCost.toFixed(6), rule, date: lot.date });
  };
  // Same-day matches for every sale come before any 30-day match
  rows.forEach(r => { if (r.date) lots.forEach(l => { if (l.date === r.date) take(r, l, 'same-day'); }); });
  rows.forEach(r => { if (r.date) lots.forEach(l => {
    const gap = l.date ? dayNo(l.date) - dayNo(r.date) : 0;
    if (gap > 0 && gap <= 30) take(r, l, 'bed-and-breakfast');
  }); });

  let poolQty = 0, poolCost = 0, next = 0;
  const pool = (q, c) => { poolQty += q; poolCost += c; };
  rows.forEach(r => {
    for (; next < lots.length && lots[next].date <= r.date; next++) { pool(lots[next].qty, lots[next].qty * lots[next].unitCost); lots[next].qty = 0; }
    if (!Array.isArray(r.t.acq) || isOwn(r.t)) {
      const own = r.t.buyPrice != null ? r.t.buyPrice : 0;
      if (r.need > 1e-9) { r.cost += r.need * own; r.matches.push({ qty: r.need, unitCost: own, rule: 'as-recorded' }); }
      pool(r.t.qty - r.need, (r.t.qty - r.need) * own);   // units a rebuy was matched to instead are still held
      r.need = 0;
      return;
    }
    if (r.need > 1e-9 && poolQty > 1e-9) {
      const q = Math.min(r.need, poolQty), avg = poolCost / poolQty;
      r.need -= q; r.cost += q * avg; pool(-q, -q * avg);
      r.matches.push({ qty: q, unitCost: +avg.toFixed(6), rule: 'section-104' });
    }
    // Dates typed in the wrong order: the sale came before its own purchase
    if (r.need > 1e-9) lots.forEach(l => { if (l.tradeId === r.t.id) take(r, l, 'as-recorded'); });
    if (r.need > 1e-9) { const own = r.t.buyPrice || 0; r.cost += r.need * own; r.matches.push({ qty: r.need, unitCost: own, rule: 'as-recorded' }); r.need = 0; }
  });
  return rows.map(r => _disposalResult(r.t, r.cost, r.matches));
}

// Recompute cost basis + gain for every disposal in history, using the active
// method. Returns a map { tradeId -> { costBasis, gain, method, lotMatches } }.
// Trades whose item has no buy lots at all (pure legacy) are left for the caller
// to grandfather via stored figures (they won't appear in the returned map).
function recomputeCGTGains(method) {
  method = method || getCostBasisMethod();
  const jurisdiction = getTaxJurisdiction();
  const ukRules = (jurisdiction === 'UK' && method === 'pooling');
  const out = {};

  // Everything ever bought = what is still held + what each sale used up (its `acq`).
  // Older sales have no `acq`, so they add back their quantity at the saved cost.
  const buysByKey = {};   // key -> [{qty, unitCost, date, eventDate}]
  const sellsByKey = {};  // key -> [trade]
  const bought = (key, b) => (buysByKey[key] = buysByKey[key] || []).push(b);

  (Array.isArray(holdings) ? holdings : []).forEach(h => {
    const lots = ensureLots(h);
    const key = _itemKey(h.name, h.type);
    lots.forEach(l => bought(key, { qty: l.qty, unitCost: lotPaid(l), date: l.date || '' }));
  });
  // Play skins are the same asset to HMRC, so buying one back there counts too. Ones with
  // no purchase date are left out: whether they were held at the time isn't known.
  if (ukRules) (Array.isArray(skins) ? skins : []).forEach(s => {
    if (!s.buyDate) return;
    bought(_itemKey(s.name, s.type || 'skin'), { qty: Number(s.qty) || 1, unitCost: s.buyPrice || 0, date: s.buyDate });
  });

  (Array.isArray(tradeHistory) ? tradeHistory : []).forEach(t => {
    const key = _itemKey(t.name, t.type);
    (sellsByKey[key] = sellsByKey[key] || []).push(t);
    if (Array.isArray(t.acq) && !(ukRules && t.acq.some(a => a.own))) t.acq.forEach(a => bought(key, { qty: a.qty, unitCost: a.unitCost, date: a.date || '', tradeId: t.id,
      eventDate: t.sellDate && a.date > t.sellDate ? t.sellDate : a.date }));
    else if (!ukRules) bought(key, { qty: t.qty, unitCost: (t.buyPrice != null ? t.buyPrice : 0), date: '', eventDate: t.sellDate || '' });
  });

  const allKeys = new Set([...Object.keys(buysByKey), ...Object.keys(sellsByKey)]);
  allKeys.forEach(key => {
    const buys = (buysByKey[key] || []);
    const sells = (sellsByKey[key] || []);
    if (!sells.length) return; // nothing to recompute for this item

    const save = res => res.forEach(r => { if (r.id) out[r.id] = { costBasis: r.costBasis, gain: r.gain, method, lotMatches: r.lotMatches }; });
    if (ukRules) { save(_matchUK(buys, sells)); return; }

    // Timeline: buys before sells on the same date
    const events = [];
    buys.forEach(b => events.push({ kind: 'buy', date: (b.eventDate != null ? b.eventDate : b.date) || '', lots: [{ qty: b.qty, unitCost: b.unitCost, date: b.date || '' }] }));
    sells.forEach(t => events.push({ kind: 'sell', date: t.sellDate || '', trade: t }));
    events.sort((a, b) => {
      const da = a.date || '', db = b.date || '';
      if (da < db) return -1;
      if (da > db) return 1;
      const rank = e => (e.kind === 'buy' ? 0 : 1);
      return rank(a) - rank(b);
    });

    save(_matchItemTimeline(events, method));
  });

  return out;
}

// Build a per-disposal record enriched with the recomputed cost basis, gain,
// derived acquisition date, and the active profile's holding-period classification.
function _enrichDisposal(t, gainMap, profile) {
  const gross = (t.gross != null) ? t.gross : t.sellPrice * t.qty;
  const fee = (t.feeAmount != null) ? t.feeAmount : gross * (t.feePercent / 100);
  const netRealised = (t.netRealised != null) ? t.netRealised : gross - fee;
  const rc = (t.id && gainMap[t.id]) ? gainMap[t.id] : null;
  const costBasis = rc ? rc.costBasis : t.buyPrice * t.qty;
  const gain = rc ? rc.gain : (gross - fee - costBasis);
  const acqDate = _disposalAcqDate(rc);
  const cls = profile.classifyGain({ acqDate, sellDate: t.sellDate, gain });
  const rebuy = rc && rc.lotMatches.find(m => m.rule === 'bed-and-breakfast');
  return { trade: t, gross, fee, netRealised, costBasis, gain, acqDate, rebuyDate: rebuy ? rebuy.date : null, classification: cls };
}

// Tax year helpers. A year is identified by its first day, 'YYYY-MM-DD'. Dates are read
// at midday so a time zone can't move a sale into the day (or tax year) before.
function _taxYearOf(profile, dateStr) { return profile.taxYearStart(new Date(dateStr.slice(0, 10) + 'T12:00:00')); }
function _nextTaxYear(yearStart) { return (Number(yearStart.slice(0, 4)) + 1) + yearStart.slice(4); }
// Years to offer: this one, plus every earlier one with a dated sale. Newest first.
function _taxYearsWithSales(profile, trades, today) {
  const now = _taxYearOf(profile, today);
  const years = new Set([now]);
  trades.forEach(t => {
    if (!/^\d{4}-\d{2}-\d{2}/.test(t.sellDate || '')) return;
    const y = _taxYearOf(profile, t.sellDate);
    if (y < now) years.add(y);
  });
  return Array.from(years).sort().reverse();
}
let _cgtYear = null; // year picked on Trade History, null = the current one

// The picked year if it is still on offer (it may not be after a country change).
function _pickedTaxYear() {
  return _cgtYear && _taxYearsWithSales(getActiveTaxProfile(), tradeHistory, todayStr()).indexOf(_cgtYear) >= 0 ? _cgtYear : null;
}
function setCgtYear(v) { _cgtYear = v; renderCGTSummary(); }

function renderCgtYearPicker() {
  const sel = document.getElementById('cgtYearSel');
  if (!sel) return;
  const profile = getActiveTaxProfile();
  const years = tradeHistory.length ? _taxYearsWithSales(profile, tradeHistory, todayStr()) : [];
  const picked = _pickedTaxYear() || years[0];
  sel.style.display = years.length > 1 ? '' : 'none';
  sel.innerHTML = years.map((y, i) => '<option value="' + y + '"' + (y === picked ? ' selected' : '') + '>' +
    escHtml(profile.taxYearLabel(new Date(y + 'T12:00:00'))) + (i === 0 ? ' (this year)' : '') + '</option>').join('');
  document.getElementById('cgtTitle').textContent = !years.length || picked === years[0] ? 'Tax so far' : 'Tax for ' + profile.taxYearLabel(new Date(picked + 'T12:00:00'));
}

// yearStart: first day of the tax year to work out. Leave it out for the current year.
function calculateCGT(yearStart) {
  const profile = getActiveTaxProfile();
  const currentYear = _taxYearOf(profile, todayStr());
  const taxYearStart = yearStart || currentYear;
  const taxYear = profile.taxYearLabel(new Date(taxYearStart + 'T12:00:00'));
  const taxYearNext = _nextTaxYear(taxYearStart);
  const method = getCostBasisMethod();
  const allowance = profile.allowance || 0;
  const inclusionRate = profile.inclusionRate != null ? profile.inclusionRate : 1;

  // Recompute per-disposal cost basis from lots using the active method.
  let gainMap = {};
  try { gainMap = recomputeCGTGains(method); } catch (e) { console.warn('[CGT] recompute failed, using stored cost basis:', e); gainMap = {}; }

  // Roll up a set of disposals. `exemptFilter` drops disposals the profile treats
  // as non-taxable on holding-period grounds (e.g. DE > 1yr) from the gain totals,
  // while still counting them so the report can show them as exempt.
  const rollup = (disposals) => {
    let totalFees = 0, exemptGain = 0, exemptCount = 0, flaggedCount = 0;
    disposals.forEach(d => {
      totalFees += d.fee;
      if (d.classification.flagged) flaggedCount++;
      if (d.classification.taxable === false) { exemptGain += d.gain; exemptCount++; }
    });
    const tradeCount = disposals.length;
    const pos = _taxPosition(profile, disposals.map(d => ({ gain: d.gain, gross: d.gross, cls: d.classification })));
    const totalGains = pos.gains, totalLosses = pos.losses, netGain = pos.net, totalProceeds = pos.proceeds;
    const buckets = pos.buckets, taxableGain = pos.taxable, allowanceUsed = pos.allowanceUsed;
    const allowancePct = allowance > 0 ? Math.min(100, (allowanceUsed / allowance) * 100) : (netGain > 0 ? 100 : 0);
    const taxBasic = pos.taxLow, taxHigher = pos.taxHigh; // UK: 18% / 24%
    return {
      totalGains, totalLosses, totalFees, netGain, taxableGain,
      allowanceUsed, allowancePct, taxBasic, taxHigher, tradeCount,
      exemptGain, exemptCount, flaggedCount, buckets, inclusionRate, allowance,
      totalProceeds,
    };
  };

  const inYear = tradeHistory.filter(t => t.sellDate >= taxYearStart && t.sellDate < taxYearNext);

  // CHOSEN position: apply the profile's disposal definition (UK excludes Steam Wallet;
  // other profiles count every sale). This is the live, default figure.
  const chosenTrades = inYear.filter(t => profile.disposalCounts(t));
  const chosenDisp = chosenTrades.map(t => _enrichDisposal(t, gainMap, profile));
  const chosen = rollup(chosenDisp);

  // STRICTER reading: count ALL in-year disposals regardless of disposal definition
  // (generalises the v2.4.2 "incl. Steam" view per jurisdiction — only meaningful
  // when the profile actually excludes something, i.e. UK).
  const allDisp = inYear.map(t => _enrichDisposal(t, gainMap, profile));
  const inclSteam = rollup(allDisp);

  // yearTrades kept as the raw trade array (back-compat with existing callers).
  const yearTrades = chosenTrades;

  return Object.assign({
    taxYear, taxYearStart, isPastYear: taxYearStart < currentYear, rulesKnown: taxYearStart >= profile.rulesFrom, yearTrades, inYear, inclSteam, method, gainMap,
    profile, taxCurrency: profile.taxCurrency, disposals: chosenDisp,
    allDisposals: allDisp, excludesAny: chosenTrades.length !== inYear.length,
  }, chosen);
}

// Async sibling: resolve every disposal's tax-currency figures at TRANSACTION-DATE
// rates so non-UK profiles render in their own currency (USD/EUR/CAD) without a
// blended/year-end rate. Buy legs convert at the buy/acquisition-date rate, sell
// legs at the sell-date rate — preserving the real FX gain/loss component.
// Returns the calculateCGT() object plus a `taxFx` map { tradeId -> {grossTax,
// costBasisTax, feeTax, gainTax} } and rendered string fields. UK short-circuits
// (taxCurrency GBP) so figures pass through unchanged and round-trip exactly.
async function calculateCGTWithTaxCurrency(yearStart) {
  const cgt = calculateCGT(yearStart);
  const ccy = cgt.taxCurrency;
  cgt.taxFx = {};
  if (ccy === 'GBP') return cgt; // UK: no conversion needed

  const convert = async (gbp, date) => {
    const r = await getRate('GBP', ccy, date || todayStr());
    return { val: (r != null) ? gbp * r : null, rate: r };
  };

  for (const d of cgt.allDisposals) {
    const t = d.trade;
    // Sell-side figures at the SELL-date rate.
    const sellRate = await getRate('GBP', ccy, t.sellDate || todayStr());
    // Cost basis at the ACQUISITION-date rate (falls back to sell date if unknown).
    const buyRate = await getRate('GBP', ccy, d.acqDate || t.sellDate || todayStr());
    const grossTax = (sellRate != null) ? d.gross * sellRate : null;
    const feeTax = (sellRate != null) ? d.fee * sellRate : null;
    const costBasisTax = (buyRate != null) ? d.costBasis * buyRate : null;
    // v3.6.1: the CA $1,000 PUP floor was REMOVED here - skins held for investment
    // are ordinary capital property (not personal-use property), so real cost and
    // proceeds are used and losses stay deductible. See the CA profile disclaimer.
    const gainTax = (grossTax != null && feeTax != null && costBasisTax != null)
      ? grossTax - feeTax - costBasisTax : null;
    cgt.taxFx[t.id] = { grossTax, feeTax, costBasisTax, gainTax, sellRate, buyRate };
  }
  return cgt;
}

// Tax-currency formatter for a profile. UK -> fmtGBP. Others -> symbol + value
// already converted to the tax currency. Returns '—' on null (FX failure).
function fmtTaxCcy(v, ccy, dp) {
  if (v == null || isNaN(v)) return '—';
  if (dp == null) dp = 2;
  if (ccy === 'GBP') return fmtGBPLoc(v, dp);
  const sym = curSymOf(ccy);
  return (v < 0 ? '-' : '') + sym + Math.abs(Number(v)).toLocaleString('en-GB', { minimumFractionDigits: dp, maximumFractionDigits: dp });
}

let _cgtRun = 0; // a slow exchange-rate lookup must not overwrite a newer pick
async function renderCGTSummary() {
  const el = document.getElementById('cgtSummary');
  if (!el) return;
  renderCgtYearPicker();
  const year = _pickedTaxYear(), run = ++_cgtRun;
  if (!tradeHistory.length) { el.innerHTML = ''; return; }

  el.style.opacity = '.35'; // old figures stay faded until the new ones are ready
  let cgt;
  try { cgt = await calculateCGTWithTaxCurrency(year); }
  finally { if (run === _cgtRun) el.style.opacity = ''; }
  if (run !== _cgtRun) return;
  const profile = cgt.profile;
  const ccy = cgt.taxCurrency;
  const isUK = profile.code === 'UK';

  // For non-UK profiles, sum the tax-currency figures from the per-disposal taxFx
  // map (transaction-date rates). For UK, GBP figures are already correct.
  let gainsTax = cgt.totalGains, lossesTax = cgt.totalLosses, netTax = cgt.netGain;
  let allowanceUsedTax = cgt.allowanceUsed, taxableGainTax = cgt.taxableGain;
  let taxBasicTax = cgt.taxBasic, taxHigherTax = cgt.taxHigher;
  let fxIncomplete = false;
  let proceedsTax = 0; // FI: total in-year proceeds in tax currency (drives the proceeds cliff)
  if (!isUK) {
    const items = [];
    cgt.disposals.forEach(d => {
      const fx = cgt.taxFx[d.trade.id];
      if (d.classification.taxable === false) return; // exempt (e.g. DE >1yr)
      if (!fx || fx.gainTax == null) { fxIncomplete = true; return; }
      items.push({ gain: fx.gainTax, gross: fx.grossTax, cls: d.classification });
    });
    const pos = _taxPosition(profile, items);
    gainsTax = pos.gains; lossesTax = pos.losses; netTax = pos.net; proceedsTax = pos.proceeds;
    allowanceUsedTax = pos.allowanceUsed; taxableGainTax = pos.taxable;
    taxBasicTax = pos.taxLow; taxHigherTax = pos.taxHigh;
  }

  const allowance = profile.allowance || 0;
  const allowancePct = allowance > 0 ? Math.min(100, (allowanceUsedTax / allowance) * 100) : (netTax > 0 ? 100 : 0);
  const barColor = allowancePct >= 90 ? 'var(--red)' : allowancePct >= 60 ? 'var(--accent)' : 'var(--green)';
  const f = (v, dp) => fmtTaxCcy(v, ccy, dp);

  // Dual-view (stricter reading) — only meaningful when the profile excludes something.
  const incl = cgt.inclSteam;
  const steamDiffers = isUK && cgt.excludesAny && (incl.tradeCount !== cgt.tradeCount);
  const inclBarColor = incl.allowancePct >= 90 ? 'var(--red)' : incl.allowancePct >= 60 ? 'var(--accent)' : 'var(--green)';

  // US short/long breakdown + DE exempt count for the footer chips.
  const usBreakdown = (profile.code === 'US');
  const flagged = cgt.flaggedCount || 0;
  const rebuys = cgt.disposals.filter(d => d.rebuyDate);
  const exemptCount = cgt.exemptCount || 0;

  const allowanceCardLabel = profile.code === 'DE' ? 'Freigrenze'
                           : profile.code === 'FI' ? 'Small-Sales Exemption (proceeds)'
                           : allowance > 0 ? 'Allowance used' : 'Taxable amount';
  const ccyTag = isUK ? 'GBP' : ccy;
  // DE Freigrenze is a gains cliff; FI small-sales exemption is a PROCEEDS cliff.
  // Show whether the year has crossed the relevant threshold.
  const isGainsCliff = !!profile.allowanceIsCliff;
  const isProceedsCliff = !!profile.allowanceIsProceedsCliff;
  const isCliff = isGainsCliff || isProceedsCliff;
  const cliffTripped = isProceedsCliff
    ? (proceedsTax > allowance)
    : (isGainsCliff && Math.max(0, netTax) >= allowance);
  const cliffNote = !isCliff ? ''
    : isProceedsCliff
      ? (cliffTripped
          ? '<span style="color:var(--red);">proceeds over ' + f(allowance, 0) + ' — gains taxable</span>'
          : '<span style="color:var(--green);">proceeds within ' + f(allowance, 0) + ' — gains tax-free</span>')
      : (cliffTripped
          ? '<span style="color:var(--red);">cliff crossed — entire gain taxable</span>'
          : '<span style="color:var(--green);">below cliff — fully tax-free</span>');

  el.innerHTML = `
    <div class="cgt-summary">
      <div class="cgt-card">
        <div class="cgt-card-label">Tax year</div>
        <div class="cgt-card-val">${cgt.taxYear}</div>
        <div style="font-size:12px;color:var(--text2);margin-top:2px;">${profile.name} · ${cgt.tradeCount} disposal${cgt.tradeCount !== 1 ? 's' : ''}</div>
      </div>
      <div class="cgt-card">
        <div class="cgt-card-label">Gains</div>
        <div class="cgt-card-val" style="color:var(--green);">+${f(gainsTax, 2)}</div>
      </div>
      <div class="cgt-card">
        <div class="cgt-card-label">Losses</div>
        <div class="cgt-card-val" style="color:var(--red);">-${f(lossesTax, 2)}</div>
      </div>
      <div class="cgt-card">
        <div class="cgt-card-label">Net gain</div>
        <div class="cgt-card-val" style="color:${netTax >= 0 ? 'var(--green)' : 'var(--red)'};">${netTax >= 0 ? '+' : ''}${f(netTax, 2)}</div>
        ${profile.code === 'CA' ? `<div style="font-size:12px;color:var(--text2);margin-top:2px;">50% inclusion applied to taxable</div>` : ''}
        ${profile.lossNote && lossesTax > 0 ? `<div style="font-size:12px;color:var(--text2);margin-top:2px;">${profile.lossNote}</div>` : ''}
      </div>
      ${!cgt.rulesKnown ? `<div class="cgt-card">
        <div class="cgt-card-label">Total sales</div>
        <div class="cgt-card-val">${f(isUK ? cgt.totalProceeds : proceedsTax, 2)}</div>
        <div style="font-size:12px;color:var(--text2);margin-top:2px;">before fees</div>
      </div>` : `<div class="cgt-card">
        <div class="cgt-card-label">${allowanceCardLabel}</div>
        <div style="display:flex;align-items:center;gap:6px;">
          <div class="cgt-card-val">${allowance > 0 ? f(allowanceUsedTax, 0) + ' / ' + fmtTaxCcy(allowance, ccy, 0) : f(taxableGainTax, 0)}</div>
          ${isUK ? '' : '<span class="plat-badge plat-badge-cf">' + ccyTag + '</span>'}
        </div>
        ${allowance > 0 ? `<div class="cgt-allowance-bar"><div class="cgt-allowance-fill" style="width:${allowancePct}%;background:${barColor};"></div></div>` : ''}
        ${cliffNote ? `<div style="font-size:12px;margin-top:3px;">${cliffNote}</div>` : ''}
        ${steamDiffers ? `
        <div style="display:flex;align-items:center;gap:6px;margin-top:8px;">
          <div class="cgt-card-val" style="color:var(--text2);">${fmtGBP(incl.allowanceUsed, 0)} / £${(profile.allowance||0).toLocaleString()}</div>
          <span class="plat-badge plat-badge-stm" style="font-size:12px;">incl. Steam</span>
        </div>
        <div class="cgt-allowance-bar" style="opacity:.55;"><div class="cgt-allowance-fill" style="width:${incl.allowancePct}%;background:${inclBarColor};"></div></div>
        <div style="font-size:12px;color:var(--text2);margin-top:3px;">hypothetical if Steam sales counted (${incl.tradeCount} disposals)</div>
        ` : ''}
      </div>
      <div class="cgt-card">
        <div class="cgt-card-label">Estimated tax</div>
        <div class="cgt-card-val" style="color:${taxableGainTax > 0 ? 'var(--red)' : 'var(--green)'};">${taxableGainTax > 0 ? f(taxBasicTax, 2) + (taxHigherTax !== taxBasicTax ? ' – ' + f(taxHigherTax, 2) : '') : f(0, 2)}</div>
        <div style="font-size:12px;color:var(--text2);margin-top:2px;">${taxableGainTax > 0 ? _rateBandLabel(profile) : (allowance > 0 ? 'Within allowance' : 'No taxable gain')}</div>
        ${steamDiffers && incl.taxableGain > 0 ? `<div style="font-size:12px;color:var(--text2);margin-top:4px;">incl. Steam: ${fmtGBP(incl.taxBasic, 2)} – ${fmtGBP(incl.taxHigher, 2)}</div>` : ''}
      </div>
`}
    </div>
    <div class="cgt-foot">
      Cost basis: ${costBasisMethodLabel(cgt.method)}${cgt.method === 'pooling' && isUK ? ', with same-day and 30-day rules' : ''}${!isUK ? '. Figures in ' + ccy + ' at the exchange rate on each trade date' : ''}.
      ${!cgt.rulesKnown ? '<div style="color:var(--accent);">' + _oldYearNote(profile) + '</div>' : ''}
      ${usBreakdown ? '<div>' + _usBucketChips(cgt, f) + '</div>' : ''}
      ${exemptCount > 0 ? `<div style="color:var(--green);">${exemptCount} disposal${exemptCount !== 1 ? 's' : ''} exempt (held over 1 year)</div>` : ''}
      ${rebuys.length ? `<div style="color:var(--accent);">Bought back within 30 days, so HMRC uses the new purchase as the cost: ${rebuys.map(d => escHtml(d.trade.name) + ' (sold ' + fmtDay(d.trade.sellDate) + ', bought ' + fmtDay(d.rebuyDate) + ')').join('; ')}</div>` : ''}
      ${flagged > 0 ? `<div style="color:var(--accent);">${flagged} disposal${flagged !== 1 ? 's' : ''} with no purchase date (treated conservatively)</div>` : ''}
      ${fxIncomplete ? `<div style="color:var(--accent);">Some exchange rates are unavailable, so totals may be incomplete</div>` : ''}
      <details><summary>How this is worked out</summary>
        ${profile.knownLimits ? `<p>Known limit: ${profile.knownLimits}</p>` : ''}
        <p>${profile.disclaimer}</p>
      </details>
    </div>
    ${_cgtPlannerStrip(cgt, netTax, f)}`;
}

// v3.12.0: tax-year planner strip under the CGT cards — days left, gain headroom
// before the allowance is used up, and any bridge skins (bought with Steam
// balance) still unsold. An unsold bridge skin at year end splits a chain: the
// Steam-sale gain lands in this year, the bridge conversion loss in the next.
function _taxYearEnd(startStr) {
  const d = new Date(startStr + 'T00:00:00');
  d.setFullYear(d.getFullYear() + 1);
  d.setDate(d.getDate() - 1);
  return d;
}
function _openBridgeHoldings() {
  const out = [];
  (Array.isArray(holdings) ? holdings : []).forEach(h => { if (h && h.steamFunded && (Number(h.qty) || 0) > 0) out.push(h); });
  (Array.isArray(skins) ? skins : []).forEach(h => { if (h && h.steamFunded && (Number(h.qty) || 1) > 0) out.push(h); });
  return out;
}
function _cgtPlannerStrip(cgt, netTax, f) {
  const profile = cgt.profile;
  const end = _taxYearEnd(cgt.taxYearStart);
  const today = new Date(todayStr() + 'T00:00:00');
  const daysLeft = Math.max(0, Math.round((end - today) / 86400000));
  const endLabel = end.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
  if (cgt.isPastYear) return '<div class="cgt-plan"><div class="cgt-plan-head">This tax year ended on ' + endLabel + '</div></div>';
  const allowance = profile.allowance || 0;
  const isCliff = !!(profile.allowanceIsCliff || profile.allowanceIsProceedsCliff);
  const parts = [];

  // Headroom: further net gain that can be realised this year before tax is due.
  // Current-year losses must be set against gains first, so they ADD headroom.
  if (allowance > 0 && !isCliff) {
    const room = allowance - netTax;
    if (room > 0) {
      parts.push('<div class="cgt-plan-line"><span style="color:var(--green);">' + f(room, 0) + '</span> more net gain can be realised tax-free this year' +
        (netTax < 0 ? ' <span style="color:var(--text3);">(your ' + f(Math.abs(netTax), 0) + ' of losses so far add to the ' + f(allowance, 0) + ' allowance)</span>' : '') + '</div>');
    } else {
      parts.push('<div class="cgt-plan-line"><span style="color:var(--red);">Allowance used up</span> — further gains this year are taxable. Hold winners until after ' + endLabel + ', or realise losses to offset.</div>');
    }
  }

  // Open bridge chains — only meaningful when Steam sales are disposals.
  const steamCounts = profile.disposalCounts({ platform: 'steam' });
  if (steamCounts) {
    const open = _openBridgeHoldings();
    if (open.length) {
      const cost = open.reduce((a, h) => a + (Number(h.buyPrice) || 0) * (Number(h.qty) || 1), 0);
      const urgent = daysLeft <= 60;
      parts.push('<div class="cgt-plan-line" style="color:' + (urgent ? 'var(--red)' : 'var(--accent)') + ';">⚠ ' + open.length + ' bridge skin' + (open.length === 1 ? '' : 's') +
        ' (' + fmtGBP(cost, 2) + ' of Steam balance) still unsold. Sell ' + (open.length === 1 ? 'it' : 'them') + ' before ' + endLabel +
        ' so the conversion loss lands in the same tax year as the Steam gain that funded ' + (open.length === 1 ? 'it' : 'them') + '.</div>');
    }
  }

  return '<div class="cgt-plan">' +
    '<div class="cgt-plan-head">Tax year ends ' + endLabel + ' · <span style="color:' + (daysLeft <= 60 ? 'var(--red)' : 'var(--text2)') + ';">' + daysLeft + ' day' + (daysLeft === 1 ? '' : 's') + ' left</span></div>' +
    parts.join('') + '</div>';
}

// Shown for years before the profile's rulesFrom, where no tax is worked out.
function _oldYearNote(profile) {
  return 'No tax estimate for this year. CS2 Vault only has the ' + profile.name + ' rules from ' +
    profile.taxYearLabel(new Date(profile.rulesFrom + 'T12:00:00')) + ' onwards, and rates or allowances may have been different.';
}

// Tax-rate band label for the Est. Tax card.
function _rateBandLabel(profile) {
  const r = profile.rates || {};
  if (profile.code === 'UK') return r.basic + '% basic / ' + r.higher + '% higher';
  if (profile.code === 'US') return 'long ' + r.longLow + '–' + r.longHigh + '% / short ' + r.shortLow + '–' + r.shortHigh + '%';
  if (profile.code === 'CA') return '~' + r.flat + '% on 50% inclusion (indicative)';
  if (profile.code === 'AU') return '~' + r.flat + '% marginal · 50% discount if held > 1yr (indicative)';
  if (profile.code === 'FI') return r.lower + '% to \u20ac' + (r.threshold || 30000).toLocaleString() + ' / ' + r.upper + '% above';
  if (profile.code === 'DK') return '~' + r.flat + '% (indicative, really about 37% to 57% by income)';
  if (profile.code === 'PL') return r.lower + '% / ' + r.upper + '% above 120,000 z\u0142 of income';
  if (profile.code === 'NO') return r.flat + '% (general asset, no 1.72 share uplift)';
  return '~' + (r.flat != null ? r.flat : 30) + '% (indicative)';
}

// US short/long-term net-gain chips for the summary footer.
function _usBucketChips(cgt, f) {
  let longNet = 0, shortNet = 0;
  cgt.disposals.forEach(d => {
    const fx = cgt.taxFx[d.trade.id];
    const gt = fx ? fx.gainTax : d.gain;
    if (gt == null) return;
    if (d.classification.bucket === 'long') longNet += gt; else shortNet += gt;
  });
  return `<span style="color:var(--text2);">Long-term net: ${f(longNet, 2)} · Short-term net: ${f(shortNet, 2)}</span>`;
}

// ========================
// CGT TAX REPORT EXPORT
// ========================
async function exportCGTReport() {
  if (!featureUnlocked('taxReportExport')) {
    showProToast('taxReportExport');
    return;
  }
  const cgt = await calculateCGTWithTaxCurrency(_pickedTaxYear());
  const profile = cgt.profile;
  const ccy = cgt.taxCurrency;
  const isUK = profile.code === 'UK';
  const f = (v, dp) => (v == null || isNaN(v)) ? 'n/a' : Number(v).toFixed(dp == null ? 2 : dp);
  const cs = ccy; // currency suffix for column headers

  // Recompute tax-currency totals for the summary (non-UK), mirroring renderCGTSummary.
  let gainsT = cgt.totalGains, lossesT = cgt.totalLosses, netT = cgt.netGain,
      feesT = cgt.totalFees, allowUsedT = cgt.allowanceUsed, taxableT = cgt.taxableGain,
      basicT = cgt.taxBasic, higherT = cgt.taxHigher;
  let proceedsT = 0; // FI proceeds cliff (tax ccy)
  if (!isUK) {
    const items = [];
    feesT = 0;
    cgt.disposals.forEach(d => {
      const fx = cgt.taxFx[d.trade.id] || {};
      if (fx.feeTax != null) feesT += fx.feeTax;
      if (d.classification.taxable === false || fx.gainTax == null) return;
      items.push({ gain: fx.gainTax, gross: fx.grossTax, cls: d.classification });
    });
    const pos = _taxPosition(profile, items);
    gainsT = pos.gains; lossesT = pos.losses; netT = pos.net; proceedsT = pos.proceeds;
    allowUsedT = pos.allowanceUsed; taxableT = pos.taxable;
    basicT = pos.taxLow; higherT = pos.taxHigh;
  }

  const rows = [
    ['CS2 Vault — Capital Gains Tax Report'],
    [`Jurisdiction: ${profile.name} (${profile.code})`],
    [`Tax Year: ${cgt.taxYear}`],
    [`Reporting Currency: ${ccy}` + (isUK ? '' : ' (converted from GBP base at each transaction-date FX rate)')],
    [`Cost Basis Method: ${costBasisMethodLabel(cgt.method)}`],
    [`Generated: ${new Date().toLocaleDateString('en-GB')} ${new Date().toLocaleTimeString('en-GB')}`],
    [''],
    ['SUMMARY'],
    [`Total Realised Gains (${cs}),${f(gainsT)}`],
    [`Total Realised Losses (${cs}),-${f(lossesT)}`],
    [`Total Fees Paid (${cs}),${f(feesT)}`],
    [`Net Gain/Loss (${cs}),${f(netT)}`],
  ];
  if (!cgt.rulesKnown) {
    rows.push([`Total Sale Proceeds (${cs}),${f(isUK ? cgt.totalProceeds : proceedsT)}`]);
    rows.push([`Tax Estimate,"${_oldYearNote(profile)}"`]);
  } else {
  if ((profile.allowance || 0) > 0) {
    if (profile.allowanceIsProceedsCliff) {
      rows.push([`Small-Sales Exemption (proceeds cliff) (${cs}),${f(profile.allowance)}`]);
      rows.push([`Total Sale Proceeds (${cs}),${f(proceedsT)}`]);
      const tripped = proceedsT > profile.allowance;
      rows.push([`Exemption Status,${tripped ? 'proceeds over threshold — gains taxable' : 'proceeds within threshold — gains tax-free'}`]);
    } else if (profile.allowanceIsCliff) {
      rows.push([`Annual Freigrenze (cliff) (${cs}),${f(profile.allowance)}`]);
      const tripped = Math.max(0, netT) >= profile.allowance;
      rows.push([`Freigrenze Status,${tripped ? 'CROSSED — entire gain taxable' : 'below threshold — fully tax-free'}`]);
    } else {
      rows.push([`Annual Allowance/Exemption (${cs}),${f(profile.allowance)}`]);
      rows.push([`Allowance Used (${cs}),${f(allowUsedT)}`]);
    }
  }
  if (profile.inclusionRate != null) {
    rows.push([`Inclusion Rate,${Math.round(profile.inclusionRate * 100)}%`]);
  }
  if (profile.lossNote) rows.push([`Loss Treatment,"${profile.lossNote}"`]);
  rows.push([`Taxable Gain (${cs}),${f(taxableT)}`]);
  if (profile.code === 'UK') {
    rows.push([`Estimated Tax (Basic 18%) (${cs}),${f(basicT)}`]);
    rows.push([`Estimated Tax (Higher 24%) (${cs}),${f(higherT)}`]);
  } else if (profile.code === 'US' || profile.code === 'PL') {
    rows.push([`Estimated Tax (low band) (${cs}),${f(basicT)}`]);
    rows.push([`Estimated Tax (high band) (${cs}),${f(higherT)}`]);
  } else {
    rows.push([`Estimated Tax (indicative) (${cs}),${f(basicT)}`]);
  }
  }
  if (cgt.exemptCount > 0) rows.push([`Exempt Disposals (held > 1 year),${cgt.exemptCount}`]);
  rows.push(['']);
  rows.push(['DISPOSALS']);

  // Holding-period columns appear for profiles that classify by holding period.
  const showHP = (profile.code === 'US' || profile.code === 'DE' || profile.code === 'AU');
  const header = ['Date', 'Item', 'Type', 'Qty', 'Platform',
    `Cost Basis (${cs})`, `Gross Proceeds (${cs})`, 'Platform Fee %', `Fee Amount (${cs})`, `Net Realised (${cs})`, `Gain/Loss (${cs})`];
  if (showHP) header.push('Acq. Date', 'Holding', 'Classification');
  if (isUK) header.push('Bought Back Within 30 Days');
  rows.push(header.join(','));

  // Report the CHOSEN-position disposals (profile disposal definition applied).
  cgt.disposals.forEach(d => {
    const t = d.trade;
    const fx = cgt.taxFx[t.id] || {};
    const grossOut = isUK ? d.gross : fx.grossTax;
    const feeOut = isUK ? d.fee : fx.feeTax;
    const costOut = isUK ? d.costBasis : fx.costBasisTax;
    const netReal = (grossOut != null && feeOut != null) ? grossOut - feeOut : null;
    const gainOut = isUK ? d.gain : fx.gainTax;
    const line = [
      t.sellDate, `"${t.name}"`, t.type, t.qty, tradePlatform(t),
      f(costOut), f(grossOut), t.feePercent, f(feeOut), f(netReal), f(gainOut),
    ];
    if (showHP) {
      const held = _monthsHeld(d.acqDate, t.sellDate);
      line.push(d.acqDate || 'unknown', held != null ? held.toFixed(1) + 'mo' : 'unknown', `"${d.classification.label || d.classification.bucket}"`);
    }
    if (isUK) line.push(d.rebuyDate || '');
    rows.push(line.join(','));
  });

  rows.push('');
  if (profile.knownLimits) {
    rows.push('KNOWN LIMITS');
    rows.push('"' + profile.knownLimits.replace(/"/g, "'") + '"');
    rows.push('');
  }
  rows.push('DISCLAIMER');
  rows.push('"' + profile.disclaimer.replace(/"/g, "'") + '"');

  const csvStr = rows.join('\n');
  if (typeof window.cs2vault !== 'undefined') {
    const fname = `cs2vault_cgt_report_${profile.code}_${cgt.taxYear.replace('/', '-')}.csv`;
    const result = await window.cs2vault.exportSave(fname, csvStr);
    if (result && result.saved) toast('CGT report saved to ' + result.filePath, 'success');
  }
}

// ========================
// CASH OUT CALCULATOR
// ========================
// Tax rates offered in the Cash Out Calculator, from the active country's profile.
function _cashOutRates(profile) {
  const r = profile.rates || {};
  if (profile.code === 'UK') return [[r.basic, 'Basic rate'], [r.higher, 'Higher rate']];
  if (profile.code === 'US') return [[r.longLow, 'Long-term'], [r.longHigh, 'Long-term, high income'], [r.shortLow, 'Short-term'], [r.shortHigh, 'Short-term, high income']];
  if (r.lower != null) return [[r.lower, 'Lower rate'], [r.upper, 'Higher rate']];
  return [[r.flat, 'Indicative rate']];
}

function openCashOutCalc() {
  if (!featureUnlocked('cashOut')) { showProToast('cashOut'); return; }
  document.getElementById('coCgtBand').innerHTML = _cashOutRates(getActiveTaxProfile())
    .map(o => '<option value="' + o[0] + '">' + o[1] + ' (' + o[0] + '%)</option>').join('');
  document.getElementById('coSteamSellPrice').value = '';
  document.getElementById('coCsfloatSellPrice').value = '';
  document.getElementById('coCgtToggle').checked = false;
  document.getElementById('coCgtBand').style.display = 'none';
  document.getElementById('cashOutResult').innerHTML = '';
  openModal('cashOutModal');
}

function closeCashOutCalc() {
  document.getElementById('cashOutModal').classList.remove('open');
}

function updateCashOutCalc() {
  const steamSell = parseFloat(document.getElementById('coSteamSellPrice').value) || 0;
  const csfloatSell = parseFloat(document.getElementById('coCsfloatSellPrice').value) || 0;
  const feeOr2 = id => { const v = parseFloat(document.getElementById(id).value); return v >= 0 && v < 100 ? v : 2; };   // 0% is a real fee
  const csfloatFee = feeOr2('coCsfloatFee');
  const withdrawFee = feeOr2('coWithdrawFee');
  const showCgt = document.getElementById('coCgtToggle').checked;

  document.getElementById('coCgtBand').style.display = showCgt ? '' : 'none';

  if (steamSell <= 0) {
    document.getElementById('cashOutResult').innerHTML = '';
    return;
  }

  // Step 1: Sell on Steam (Steam's real fee, see sell-listings.js)
  const steamWallet = sellListings.netPerUnit('steam', steamSell);
  const steamTax = steamSell - steamWallet;

  // Step 2: Buy skin on Steam with wallet balance
  const skinBuyPrice = steamWallet; // You spend your full wallet

  // Step 3: Sell on CSFloat
  const csfloatSellActual = csfloatSell > 0 ? csfloatSell : steamWallet * 0.95; // Default: ~5% below Steam
  const csfloatFeeAmt = csfloatSellActual * (csfloatFee / 100);
  const afterCsfloatFee = csfloatSellActual - csfloatFeeAmt;

  // Step 4: Withdraw
  const withdrawFeeAmt = afterCsfloatFee * (withdrawFee / 100);
  const cashInHand = afterCsfloatFee - withdrawFeeAmt;

  // Total fees
  const totalFees = steamTax + csfloatFeeAmt + withdrawFeeAmt + (steamWallet - csfloatSellActual);
  const totalLossPct = ((steamSell - cashInHand) / steamSell * 100);

  let resultHtml = `
    <div style="">
      <div class="co-step">
        <div class="co-step-label">Steam sale price</div>
        <div class="co-step-val">${fmtGBP(steamSell, 2)}</div>
      </div>
      <div class="co-step">
        <div class="co-step-label"><span class="co-step-fee">Steam fee</span></div>
        <div class="co-step-fee">-${fmtGBP(steamTax, 2)}</div>
      </div>
      <div class="co-step">
        <div class="co-step-label">Steam balance you get</div>
        <div class="co-step-val">${fmtGBP(steamWallet, 2)}</div>
      </div>
      <div class="co-step">
        <div class="co-step-label">Bridge skin sells on CSFloat for</div>
        <div class="co-step-val">${fmtGBP(csfloatSellActual, 2)}</div>
      </div>
      <div class="co-step">
        <div class="co-step-label"><span class="co-step-fee">CSFloat fee (${csfloatFee}%)</span></div>
        <div class="co-step-fee">-${fmtGBP(csfloatFeeAmt, 2)}</div>
      </div>
      <div class="co-step">
        <div class="co-step-label">After CSFloat fee</div>
        <div class="co-step-val">${fmtGBP(afterCsfloatFee, 2)}</div>
      </div>
      <div class="co-step">
        <div class="co-step-label"><span class="co-step-fee">Withdrawal fee (${withdrawFee}%)</span></div>
        <div class="co-step-fee">-${fmtGBP(withdrawFeeAmt, 2)}</div>
      </div>
    </div>
    <div class="e-result" style="margin-top:14px;">
      <div class="e-result-top">
        <div><div class="e-cap">Cash in your bank</div><div class="e-big">${fmtGBP(cashInHand, 2)}</div></div>
        <div><div class="e-cap">Lost on the way</div><div class="e-big">${fmtGBP(totalFees, 2)}</div><div class="e-pct" style="color:var(--text2);">${totalLossPct.toFixed(1)}%</div></div>
      </div>
    </div>`;

  // CGT estimate
  if (showCgt) {
    const cgtRate = parseFloat(document.getElementById('coCgtBand').value) || 18;
    const cgt = calculateCGT();
    const _prof = cgt.profile;
    const _allow = _prof.allowance || 0;
    const _isProceedsCliff = !!_prof.allowanceIsProceedsCliff;
    const _isGainsCliff = !!_prof.allowanceIsCliff;
    const remainingAllowance = (_isGainsCliff || _isProceedsCliff) ? 0 : Math.max(0, _allow - cgt.allowanceUsed);
    // The gain from this cash-out would be: cash received - original cost of the items
    // We don't know the original cost here, so show the gain on the bridge skin only
    const bridgeGain = csfloatSellActual - steamWallet; // Usually negative (loss on the bridge)
    // Same rules as the CGT summary, with this cash-out added as one more sale today.
    const _bridge = { gain: bridgeGain, gross: Math.max(0, csfloatSellActual), cls: _prof.classifyGain({ acqDate: todayStr(), sellDate: todayStr() }) };
    const totalTaxableAfterThis = _taxPosition(_prof, cgt.disposals.map(d => ({ gain: d.gain, gross: d.gross, cls: d.classification })).concat(_bridge)).taxable;
    const estimatedTax = totalTaxableAfterThis * (cgtRate / 100);

    resultHtml += `
      <div style="margin-top:18px;">
        <div class="card-title">CGT estimate at ${cgtRate}%</div>
        <div class="co-step">
          <div class="co-step-label">Current year realised gains</div>
          <div class="co-step-val">${fmtGBP(cgt.netGain, 2)}</div>
        </div>
        <div class="co-step">
          <div class="co-step-label">${_isProceedsCliff ? 'Small-sales exemption (proceeds)' : _isGainsCliff ? 'Freigrenze (cliff)' : 'Remaining allowance'}</div>
          <div class="co-step-val" style="color:var(--green);">${_isProceedsCliff ? fmtGBP(_allow, 2) + ' proceeds cap' : _isGainsCliff ? fmtGBP(_allow, 2) + ' all-or-nothing' : fmtGBP(remainingAllowance, 2)}</div>
        </div>
        <div class="co-step">
          <div class="co-step-label">Taxable amount (if any)</div>
          <div class="co-step-val" style="color:${totalTaxableAfterThis > 0 ? 'var(--red)' : 'var(--green)'};">${fmtGBP(totalTaxableAfterThis, 2)}</div>
        </div>
        <div class="co-step">
          <div class="co-step-label">Estimated tax owed</div>
          <div class="co-step-val" style="color:${estimatedTax > 0 ? 'var(--red)' : 'var(--green)'};">${fmtGBP(estimatedTax, 2)}</div>
        </div>
        <div style="font-size:13px;color:var(--text2);margin-top:8px;">${_prof.code === 'UK' && !TAX_PROFILES.UK.countsSteam() ? 'Legacy position: Steam Wallet sales are NOT taxable events. Only real-money cashouts via CSFloat count towards CGT.' : 'Only the bridge leg is modelled here. The Steam sale itself is also a disposal (wallet received minus what the items originally cost) \u2014 it shows in the CGT summary once recorded. Estimate based on your ' + _prof.name + ' tax profile. Not tax advice.'}</div>
      </div>`;
  }

  document.getElementById('cashOutResult').innerHTML = resultHtml;
}

// ========================
// TRADE HISTORY TABLE (v3.11.0)
// Single render path for the Trade History tab: filter bar → sortable table →
// visible-set totals. Replaces the per-row card list + the stale filterHistory
// fork (which had drifted: no platform/tax badges, fee from feePercent instead
// of feeAmount). Sort/filter state is per-session (in memory).
// ========================
let histSort = { key: 'sellDate', dir: -1 };
let histFilter = { q: '', plat: 'all', tax: 'all', year: 'all' };
let _histDateEditing = null; // trade id whose date cell is showing an input

// Derive every figure the table needs from one trade record. Mirrors the
// gross/feeAmount/netRealised fallbacks used by the CSV export and CGT engine.
function tradeRow(t, profile) {
  const qty = Number(t.qty) || 0;
  const gross = (t.gross != null) ? Number(t.gross) : Number(t.sellPrice) * qty;
  const fee = (t.feeAmount != null) ? Number(t.feeAmount) : gross * (Number(t.feePercent) / 100);
  const netRealised = (t.netRealised != null) ? Number(t.netRealised) : gross - fee;
  const cost = Number(t.buyPrice) * qty;
  const net = netRealised - cost;
  const pct = cost > 0 ? (net / cost) * 100 : null;
  const feePct = gross > 0 ? (fee / gross) * 100 : Number(t.feePercent) || 0;
  const dated = !!(t.sellDate && !isNaN(new Date(t.sellDate).getTime()));
  const year = dated ? profile.taxYearLabel(new Date(/^\d{4}-\d{2}-\d{2}/.test(t.sellDate) ? t.sellDate.slice(0, 10) + 'T12:00:00' : t.sellDate)) : null;
  return { t, qty, gross, fee, feePct, netRealised, cost, net, pct, dated, year,
           plat: tradePlatform(t), counts: profile.disposalCounts(t) };
}

function getVisibleTrades() {
  const profile = getActiveTaxProfile();
  const q = (histFilter.q || '').trim().toLowerCase();
  let rows = tradeHistory.map(t => tradeRow(t, profile));
  if (q) rows = rows.filter(r => String(r.t.name || '').toLowerCase().includes(q));
  if (histFilter.plat !== 'all') rows = rows.filter(r => r.plat === histFilter.plat);
  if (histFilter.tax === 'yes') rows = rows.filter(r => r.counts);
  if (histFilter.tax === 'no') rows = rows.filter(r => !r.counts);
  if (histFilter.year === 'undated') rows = rows.filter(r => !r.dated);
  else if (histFilter.year !== 'all') rows = rows.filter(r => r.year === histFilter.year);

  const key = histSort.key, dir = histSort.dir;
  const val = r => {
    switch (key) {
      case 'sellDate': return r.dated ? new Date(r.t.sellDate).getTime() : null;
      case 'name': return String(r.t.name || '').toLowerCase();
      case 'qty': return r.qty;
      case 'plat': return r.plat;
      case 'buyPrice': return Number(r.t.buyPrice);
      case 'sellPrice': return Number(r.t.sellPrice);
      case 'fee': return r.fee;
      case 'netRealised': return r.netRealised;
      case 'net': return r.net;
      case 'pct': return r.pct;
      default: return 0;
    }
  };
  rows.sort((a, b) => {
    const av = val(a), bv = val(b);
    // Undated / unpriceable rows always sink to the bottom, whichever direction.
    if (av == null && bv == null) return 0;
    if (av == null) return 1;
    if (bv == null) return -1;
    let c = (typeof av === 'string') ? av.localeCompare(bv) : (av - bv);
    if (c === 0) c = (a.t.id || '').localeCompare(b.t.id || ''); // stable
    return c * dir;
  });
  return rows;
}

function sortHistory(key) {
  if (histSort.key === key) histSort.dir *= -1;
  else { histSort.key = key; histSort.dir = (key === 'name' || key === 'plat') ? 1 : -1; }
  renderHistoryTable();
}
function setHistFilter(k, v) {
  histFilter[k] = v;
  renderHistoryTable();
}
// Kept for the search box's oninput hook (name unchanged from earlier versions).
function filterHistory(q) { setHistFilter('q', q); }

function renderHistory() {
  renderHistoryTable();
  renderCGTSummary();
}

function renderHistoryTable() {
  const c = document.getElementById('historyList');
  const bar = document.getElementById('histFilters');
  if (!c) return;
  ['histBar', 'histHead'].forEach(id => { document.getElementById(id).style.display = tradeHistory.length ? '' : 'none'; });
  if (!tradeHistory.length) {
    if (bar) bar.style.display = 'none';
    c.innerHTML = '<div class="empty-state"><h3>No sales yet</h3><p>When you sell something in Holdings, it shows up here</p></div>';
    return;
  }
  if (bar) bar.style.display = '';
  const profile = getActiveTaxProfile();
  const taxLabel = profile.code === 'UK' ? 'CGT' : 'taxable';
  const platLabel = { csfloat: 'CSFloat', steam: 'Steam', skinport: 'Skinport', custom: 'Custom' };
  const platBadgeClass = { csfloat: 'plat-badge-cf', steam: 'plat-badge-stm', skinport: 'plat-badge-sp', custom: 'plat-badge-custom' };

  // ---- filter bar state ----
  const allRows = tradeHistory.map(t => tradeRow(t, profile));
  const platsPresent = {}; allRows.forEach(r => { platsPresent[r.plat] = true; });
  const years = Array.from(new Set(allRows.filter(r => r.dated).map(r => r.year))).sort().reverse();
  const hasUndated = allRows.some(r => !r.dated);
  if (histFilter.year !== 'all' && histFilter.year !== 'undated' && years.indexOf(histFilter.year) < 0) histFilter.year = 'all';
  if (histFilter.year === 'undated' && !hasUndated) histFilter.year = 'all';
  if (histFilter.plat !== 'all' && !platsPresent[histFilter.plat]) histFilter.plat = 'all';

  const chip = (group, value, label, extraClass) =>
    '<button class="hchip' + (histFilter[group] === value ? ' active' : '') + (extraClass ? ' ' + extraClass : '') + '" onclick="setHistFilter(\'' + group + '\',\'' + value + '\')">' + label + '</button>';
  let barHtml = '<div class="hchip-group">' + chip('plat', 'all', 'All');
  ['csfloat', 'steam', 'skinport', 'custom'].forEach(p => { if (platsPresent[p]) barHtml += chip('plat', p, platLabel[p]); });
  barHtml += '</div>';
  barHtml += '<div class="hchip-group">' + chip('tax', 'all', 'All') + chip('tax', 'yes', 'Counts for ' + (taxLabel === 'CGT' ? 'CGT' : 'tax')) + chip('tax', 'no', 'Doesn\'t count') + '</div>';
  barHtml += '<div class="hchip-group"><select class="hist-year" onchange="setHistFilter(\'year\', this.value)">' +
    '<option value="all"' + (histFilter.year === 'all' ? ' selected' : '') + '>All tax years</option>' +
    years.map(y => '<option value="' + escHtml(y) + '"' + (histFilter.year === y ? ' selected' : '') + '>' + escHtml(y) + '</option>').join('') +
    (hasUndated ? '<option value="undated"' + (histFilter.year === 'undated' ? ' selected' : '') + '>Undated</option>' : '') +
    '</select></div>';
  const anyFilter = histFilter.q || histFilter.plat !== 'all' || histFilter.tax !== 'all' || histFilter.year !== 'all';
  if (anyFilter) barHtml += '<button class="hchip hchip-clear" onclick="clearHistFilters()">Clear</button>';
  if (bar) bar.innerHTML = barHtml;

  // ---- table ----
  const rows = getVisibleTrades();
  const th = (key, label, align) => {
    const on = histSort.key === key;
    return '<th class="' + (align === 'r' ? 'hist-r' : '') + (on ? ' hist-sorted' : '') + '" onclick="sortHistory(\'' + key + '\')">' +
      label + (on ? '<span class="hist-arrow">' + (histSort.dir > 0 ? '▲' : '▼') + '</span>' : '') + '</th>';
  };
  let html = '<div class="table-wrap hist-wrap"><table class="hist-table"><thead><tr>' +
    th('sellDate', 'Date') + th('name', 'Item') + th('qty', 'Quantity', 'r') + th('plat', 'Platform') + '<th>Tax</th>' +
    th('buyPrice', 'Buy', 'r') + th('sellPrice', 'Sell', 'r') + th('fee', 'Fee', 'r') + th('netRealised', 'Received', 'r') +
    th('net', 'Profit', 'r') + th('pct', 'Profit %', 'r') + '<th></th>' +
    '</tr></thead><tbody>';

  if (!rows.length) {
    html += '<tr><td colspan="12"><div class="empty-state" style="padding:40px 20px;"><h3>No matches</h3><p>No sales fit that search and those filters</p></div></td></tr>';
  }
  let tCost = 0, tGross = 0, tFee = 0, tReal = 0, tNet = 0;
  rows.forEach(r => {
    const t = r.t;
    tCost += r.cost; tGross += r.gross; tFee += r.fee; tReal += r.netRealised; tNet += r.net;
    const platHtml = '<span class="plat-badge ' + (platBadgeClass[r.plat] || 'plat-badge-cf') + '">' + (platLabel[r.plat] || escHtml(r.plat)) + '</span>';
    const taxHtml = r.counts
      ? '<span class="cgt-tag cgt-tag-yes" style="margin-left:0" title="Counts as a taxable disposal (' + escHtml(profile.name) + ')">' + (taxLabel === 'CGT' ? 'CGT' : 'Taxable') + '</span>'
      : '<span class="cgt-tag cgt-tag-no" style="margin-left:0" title="Excluded (Steam Wallet sale — legacy UK position, see Settings)">Not counted</span>';
    let dateHtml;
    if (_histDateEditing && t.id === _histDateEditing) {
      dateHtml = '<input type="date" class="hist-date-input" value="' + escHtml(t.sellDate || '') + '" ' +
        'onchange="commitTradeDate(\'' + t.id + '\', this.value)" onblur="cancelTradeDate()" onkeydown="if(event.key===\'Escape\')cancelTradeDate()">';
    } else if (r.dated) {
      dateHtml = '<span class="hist-date" title="Click to change" onclick="editTradeDate(\'' + t.id + '\')">' + fmtDay(t.sellDate) + '</span>';
    } else {
      dateHtml = t.id
        ? '<span class="nodate-tag" title="No sale date — can\'t be placed in a tax year. Click to set." onclick="editTradeDate(\'' + t.id + '\')">No date</span>'
        : '<span class="nodate-tag" style="cursor:default">No date</span>';
    }
    const netCls = r.net >= 0 ? 'positive' : 'negative';
    html += '<tr>' +
      '<td class="hist-mono">' + dateHtml + '</td>' +
      '<td class="hist-name">' + escHtml(t.name) + (t.bridge ? '<span class="bridge-badge" title="Bought with Steam balance — its loss/gain offsets the Steam sale that funded it">Bridge</span>' : '') + '</td>' +
      '<td class="hist-mono hist-r">' + r.qty.toLocaleString() + '</td>' +
      '<td>' + platHtml + '</td>' +
      '<td>' + taxHtml + '</td>' +
      '<td class="hist-mono hist-r">' + fmtGBPLoc(Number(t.buyPrice), 2) + '</td>' +
      '<td class="hist-mono hist-r">' + fmtGBPLoc(Number(t.sellPrice), 2) + '</td>' +
      '<td class="hist-mono hist-r">' + fmtGBPLoc(r.fee, 2) + '<span class="hist-sub">' + fmtPct(r.feePct) + '</span></td>' +
      '<td class="hist-mono hist-r">' + fmtGBPLoc(r.netRealised, 2) + '</td>' +
      '<td class="hist-mono hist-r ' + netCls + '">' + (r.net >= 0 ? '+' : '') + fmtGBPLoc(r.net, 2) + '</td>' +
      '<td class="hist-mono hist-r ' + (r.pct == null ? '' : netCls) + '">' + (r.pct == null ? '—' : (r.pct >= 0 ? '+' : '') + fmtPct(r.pct)) + '</td>' +
      '<td class="hist-r">' + (t.id ? '<button class="btn icon" title="Delete this trade" aria-label="Delete this trade" onclick="deleteTrade(\'' + t.id + '\')"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"/></svg></button>' : '') + '</td>' +
      '</tr>';
  });
  html += '</tbody>';

  if (rows.length) {
    const tPct = tCost > 0 ? (tNet / tCost) * 100 : null;
    const tFeePct = tGross > 0 ? (tFee / tGross) * 100 : 0;
    const tNetCls = tNet >= 0 ? 'positive' : 'negative';
    html += '<tfoot><tr class="hist-foot">' +
      '<td colspan="5" class="hist-mono">' + rows.length + ' trade' + (rows.length === 1 ? '' : 's') + (anyFilter ? ' shown' : '') + '</td>' +
      '<td class="hist-mono hist-r">' + fmtGBPLoc(tCost, 2) + '<span class="hist-sub">cost</span></td>' +
      '<td class="hist-mono hist-r">' + fmtGBPLoc(tGross, 2) + '<span class="hist-sub">sales</span></td>' +
      '<td class="hist-mono hist-r">' + fmtGBPLoc(tFee, 2) + '<span class="hist-sub">' + fmtPct(tFeePct) + ' of sales</span></td>' +
      '<td class="hist-mono hist-r">' + fmtGBPLoc(tReal, 2) + '</td>' +
      '<td class="hist-mono hist-r ' + tNetCls + '">' + (tNet >= 0 ? '+' : '') + fmtGBPLoc(tNet, 2) + '</td>' +
      '<td class="hist-mono hist-r ' + (tPct == null ? '' : tNetCls) + '">' + (tPct == null ? '—' : (tPct >= 0 ? '+' : '') + fmtPct(tPct)) + '</td>' +
      '<td></td></tr></tfoot>';
  }
  html += '</table></div>';
  c.innerHTML = html;
  if (_histDateEditing) { const inp = c.querySelector('.hist-date-input'); if (inp) inp.focus(); }
}

function fmtPct(v) {
  const n = Number(v);
  if (!isFinite(n)) return '—';
  const a = Math.abs(n);
  return n.toFixed(a >= 100 ? 0 : (a >= 10 ? 1 : 2)) + '%';
}

function clearHistFilters() {
  histFilter = { q: '', plat: 'all', tax: 'all', year: 'all' };
  const inp = document.getElementById('histSearch');
  if (inp) inp.value = '';
  renderHistoryTable();
}

// Inline sale-date edit. Undated trades can't be assigned to a tax year, so
// setting the date feeds straight into the CGT engine (updateStats + summary).
function editTradeDate(id) { _histDateEditing = id; renderHistoryTable(); }
function cancelTradeDate() {
  if (!_histDateEditing) return;
  // Delay so a change event on the same input can land first.
  setTimeout(() => { if (_histDateEditing) { _histDateEditing = null; renderHistoryTable(); } }, 0);
}
function commitTradeDate(id, value) {
  _histDateEditing = null;
  if (!value || isNaN(new Date(value).getTime())) { renderHistoryTable(); return; }
  // Atomic: re-read canonical history, patch, write back (same pattern as deleteTrade).
  const stored = (function(){ try { return JSON.parse(window._store['cs2vault_history']) || []; } catch { return tradeHistory; } })();
  const t = stored.find(x => x.id === id);
  if (!t) { renderHistoryTable(); return; }
  const before = t.sellDate;
  t.sellDate = value;
  tradeHistory = stored;
  saveHistory(tradeHistory);
  try { logActivity('edit', 'trade', { id: id, name: t.name, qty: t.qty }, [{ field: 'Sale date', from: before || '', to: value }]); } catch (e) {}
  renderHistory(); updateStats();
  toast('Sale date set to ' + value, 'success');
}

async function deleteTrade(id) {
  const t = tradeHistory.find(x => x.id === id);
  if (!t) return;
  if (!(await confirmDialog({ title: 'Delete trade', ok: 'Delete', danger: true, message: 'Delete this trade?\n\n' + t.name + ' · sold ' + t.sellDate + ' · qty ' + t.qty + '\n\nThis only removes the trade-history record. It does NOT restore the item to your holdings or play skins.' }))) return;
  // Atomic: re-read canonical history, remove, write back.
  const stored = (function(){ try { return JSON.parse(window._store['cs2vault_history']) || []; } catch { return tradeHistory; } })();
  tradeHistory = stored.filter(x => x.id !== id);
  saveHistory(tradeHistory);
  renderHistory(); updateStats();
  toast('Trade deleted', 'info');
}

// Same colours as the bar on Holdings (ALLOC_BUCKETS)
const TYPE_COLORS = { case:'#38bdf8', sticker:'#a78bfa', skin:'#fbbf24', knife:'#f97316', armory:'#ef4444', charm:'#f472b6' };
function renderAnalytics() {
  const typeData = {};
  holdings.forEach(h => {
    if (!typeData[h.type]) typeData[h.type] = { invested:0, value:0, cost:0, count:0 };
    typeData[h.type].invested += h.buyPrice * h.qty;
    typeData[h.type].count += h.qty;
    const best = getBestPrice(h);
    // Items with no price are left out of the profit, or they'd look like a 100% loss
    if (best) { typeData[h.type].value += best * h.qty; typeData[h.type].cost += h.buyPrice * h.qty; }
  });
  const _typeTotalInv = Object.values(typeData).reduce((s, d) => s + d.invested, 0);
  document.getElementById('analyticsType').innerHTML = Object.entries(typeData).sort((a, b) => b[1].invested - a[1].invested).map(([type, d]) => {
    const pnl = d.value - d.cost;
    const pnlPct = d.cost > 0 ? (pnl / d.cost * 100) : 0;
    const share = _typeTotalInv > 0 ? (d.invested / _typeTotalInv * 100) : 0;
    const c = TYPE_COLORS[type] || '#64748b';
    return `<div class="bytype-row">
      <div class="bytype-top">
        <div><b>${typeLabels[type] || type}</b> <span class="hint" style="margin-left:6px;">${d.count.toLocaleString()} item${d.count !== 1 ? 's' : ''}, ${fmtMoneyLoc(d.invested, 0)} in</span></div>
        <div class="gain ${pnl >= 0 ? 'positive' : 'negative'}">${d.value > 0 ? (pnl >= 0 ? '+' : '') + fmtMoneyLoc(pnl, 2) + ' (' + (pnl >= 0 ? '+' : '') + pnlPct.toFixed(1) + '%)' : '<span class="price-loading">No price yet</span>'}</div>
      </div>
      <div class="bytype-track"><div class="bytype-fill" style="width:${Math.min(100, share).toFixed(1)}%;background:${c};"></div></div>
    </div>`;
  }).join('') || '<p style="color:var(--text2);font-size:13px;">No data</p>';

  // buyPrice > 0 guard: Steam-imported items left at a £0 buy price would
  // otherwise rank as +Infinity% and pin the top of the leaderboard
  const withPrices = holdings.filter(h => getBestPrice(h) != null && h.buyPrice > 0);
  withPrices.sort((a,b) => ((getBestPrice(b)-b.buyPrice)/b.buyPrice) - ((getBestPrice(a)-a.buyPrice)/a.buyPrice));
  const rankClasses = ['rank-1','rank-2','rank-3','rank-n','rank-n'];
  const perfRow = (h, i, isBottom) => {
    const pct = (getBestPrice(h) - h.buyPrice) / h.buyPrice * 100;
    const abs = (getBestPrice(h) - h.buyPrice) * h.qty;
    const pImg = getSteamImageUrl(h.marketHash);
    const pImgHtml = pImg ? `<img class="perf-img" src="${pImg}" alt="" onerror="this.style.display='none'">` : '';
    return `<div class="performer-row">
      <div style="display:flex;align-items:center;gap:8px;min-width:0;">
        <span class="rank-badge ${i < 3 ? rankClasses[i] : 'rank-n'}">${i+1}</span>
        ${pImgHtml}
        <div style="min-width:0;"><div style="font-size:15px;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${escHtml(h.name)}</div>
        <div class="hint">${h.qty.toLocaleString()} held, ${fmtMoneyLoc(h.buyPrice * h.qty, 0)} in</div></div>
      </div>
      <div class="gain ${pct >= 0 ? 'positive' : 'negative'}" style="text-align:right;">${pct >= 0 ? '+' : ''}${pct.toFixed(1)}%<small>${abs >= 0 ? '+' : ''}${fmtMoneyLoc(abs, 2)}</small></div>
    </div>`;
  };
  document.getElementById('analyticsTop').innerHTML = withPrices.slice(0,5).map((h,i) => perfRow(h,i,false)).join('') || '<p style="color:var(--text2);font-size:13px;">Refresh prices to see this</p>';
  const worst = [...withPrices].reverse();
  document.getElementById('analyticsBottom').innerHTML = worst.slice(0,5).map((h,i) => perfRow(h,i,true)).join('') || '<p style="color:var(--text2);font-size:13px;">Refresh prices to see this</p>';

  const monthly = {};
  tradeHistory.forEach(t => {
    const m = t.sellDate ? t.sellDate.slice(0,7) : 'Unknown';
    if (!monthly[m]) monthly[m] = { profit:0, trades:0 };
    const gross = t.sellPrice * t.qty, fee = tradeFee(t);
    monthly[m].profit += gross - fee - (t.buyPrice * t.qty);
    monthly[m].trades++;
  });
  document.getElementById('analyticsMontly').innerHTML = Object.entries(monthly).sort((a,b)=>b[0].localeCompare(a[0])).map(([m,d]) =>
    `<tr><td>${m === 'Unknown' ? 'No date' : fmtDay(m + '-01').slice(2)}</td><td class="r">${d.trades}</td>
      <td class="r"><span class="gain ${d.profit >= 0 ? 'positive' : 'negative'}">${d.profit >= 0 ? '+' : ''}${fmtMoneyLoc(d.profit, 2)}</span></td></tr>`
  ).join('') || '<tr><td colspan="3" class="soft">No sales yet</td></tr>';
  foldRows('analyticsMontly', 'months');
  renderTrending();
  renderCaseTable();
  renderSpeedTable();
  renderAllocationChart();
}

// ========================
// PORTFOLIO ALLOCATION PIE CHART
// ========================
let _allocationChart = null;

function renderAllocationChart() {
  const ctx = document.getElementById('allocationChart');
  if (!ctx) return;

  const typeData = {};
  let totalInvested = 0;
  holdings.forEach(h => {
    const inv = h.buyPrice * h.qty;
    if (!typeData[h.type]) typeData[h.type] = { invested: 0, value: 0, label: typeLabels[h.type] || h.type };
    typeData[h.type].invested += inv;
    const best = getBestPrice(h);
    if (best) typeData[h.type].value += best * h.qty;
    totalInvested += inv;
  });

  const types = Object.entries(typeData).sort((a, b) => b[1].invested - a[1].invested);
  const labels = types.map(([, d]) => d.label);
  const data = types.map(([, d]) => d.invested);
  const pcts = data.map(v => totalInvested > 0 ? (v / totalInvested * 100).toFixed(1) : 0);

  const bgColors = types.map(([type]) => TYPE_COLORS[type] || '#64748b');

  if (_allocationChart) _allocationChart.destroy();

  const centreLabel = {
    id: 'vaultCentreLabel',
    afterDraw(chart) {
      const { ctx: c, chartArea } = chart;
      if (!chartArea) return;
      const cx = (chartArea.left + chartArea.right) / 2;
      const cy = (chartArea.top + chartArea.bottom) / 2;
      c.save();
      c.textAlign = 'center';
      c.textBaseline = 'middle';
      c.font = "400 13px 'Exo 2', sans-serif";
      c.fillStyle = '#94a3b8';
      c.fillText('Total', cx, cy - 13);
      c.font = "700 24px Rajdhani, sans-serif";
      c.fillStyle = '#e2e8f0';
      c.fillText(fmtMoneyLoc(totalInvested, 0), cx, cy + 9);
      c.restore();
    },
  };

  _allocationChart = new Chart(ctx, {
    type: 'doughnut',
    data: {
      labels,
      datasets: [{
        data,
        backgroundColor: bgColors,
        borderColor: '#0c1410',
        borderWidth: 2,
        hoverOffset: 8,
      }],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      cutout: '66%',
      plugins: {
        legend: { display: false },
        tooltip: {
          backgroundColor: 'rgba(8,12,8,0.95)',
          borderColor: 'rgba(30,61,45,0.6)',
          borderWidth: 1,
          padding: 12,
          cornerRadius: 8,
          titleFont: { family: "'Exo 2', sans-serif", size: 12 },
          bodyFont: { family: "'Exo 2', sans-serif", size: 12 },
          titleColor: '#94a3b8',
          bodyColor: '#e2e8f0',
          callbacks: {
            label: (ctx) => {
              const pct = totalInvested > 0 ? (ctx.raw / totalInvested * 100).toFixed(1) : 0;
              return ` ${fmtMoney(ctx.raw, 2)} (${pct}%)`;
            },
          },
        },
      },
    },
    plugins: [centreLabel],
  });

  const legendEl = document.getElementById('allocationLegend');
  if (legendEl) {
    legendEl.innerHTML = '<div style="display:flex;flex-wrap:wrap;gap:8px 20px;justify-content:center;">' +
      types.map(([, d], i) => '<span class="alloc-key"><i style="background:' + bgColors[i] + ';"></i>' + d.label + ' <span>' + pcts[i] + '%</span></span>').join('') + '</div>';
  }
}

// ========================
// MODALS
// ========================
function openAddModal() {
  document.getElementById('modalTitle').innerHTML = 'Add <span>Investment</span>';
  document.getElementById('editId').value = '';
  ['itemName','itemMarketHash','itemNotes'].forEach(id => document.getElementById(id).value = '');
  document.getElementById('itemType').value = 'skin';
  document.getElementById('itemQty').value = '1';
  document.getElementById('itemBuyPrice').value = '';
  document.getElementById('itemBuyDate').value = todayStr();
  document.getElementById('itemIsTuf').checked = false;
  document.getElementById('itemSteamFunded').checked = false;
  const ccyEl = document.getElementById('itemBuyCcy');
  if (ccyEl) ccyEl.value = getDisplayCurrency();
  patternForm('item', null);
  openEntryWindow('item', false, 'Add to holdings');
}
// Blank means 1, as before. Zero or less is refused.
function validQty(inputId) {
  const v = document.getElementById(inputId).value.trim();
  if (v === '' || parseInt(v) >= 1) return true;
  toast('Enter a quantity of 1 or more', 'error');
  return false;
}
// Shared by Add/Edit Investment (prefix 'item') and Add/Edit Play Skin (prefix 'skin')
function openEntryWindow(prefix, editing, addLabel) {
  document.getElementById(prefix + 'SaveBtn').textContent = editing ? 'Save changes' : addLabel;
  document.getElementById(prefix + 'More').open = editing;
  setEntryThumb(prefix, null);
  updateEntryLink(prefix);
  updateEntryTotal(prefix);
  openModal(prefix + 'Modal');
  document.querySelector('#' + prefix + 'Modal .modal-body').scrollTop = 0;
  if (!editing) document.getElementById(prefix + 'Name').focus();
}
function setEntryThumb(prefix, icon) {
  const img = document.getElementById(prefix + 'Thumb');
  if (icon) img.src = icon; else img.removeAttribute('src');
  img.style.display = icon ? '' : 'none';
}
// Prices are looked up by market name, so say when there isn't one
function updateEntryLink(prefix) {
  const hash = document.getElementById(prefix + 'MarketHash').value.trim();
  const el = document.getElementById(prefix + 'LinkHint');
  el.textContent = hash ? 'Prices from: ' + hash : 'Pick a match from the list so prices can load';
  el.className = 'e-hint' + (hash ? '' : ' warn');
}
function updateEntryTotal(prefix) {
  const qty = parseInt(document.getElementById(prefix + 'Qty').value) || 1;
  const price = parseFloat(document.getElementById(prefix + 'BuyPrice').value) || 0;
  const ccy = document.getElementById(prefix + 'BuyCcy').value || 'GBP';
  document.getElementById(prefix + 'Total').textContent = curSymOf(ccy) + (qty * price).toFixed(2);
}
// Quantity, price, currency and date as shown in the window. If these haven't changed,
// saving an edit must leave the recorded purchases alone.
let _itemCostAtOpen = '';
function _itemCostKey() {
  return ['itemQty', 'itemBuyPrice', 'itemBuyCcy', 'itemBuyDate'].map(id => document.getElementById(id).value).join('|');
}
function openEditModal(id) {
  const item = holdings.find(h => h.id === id);
  if (!item) return;
  document.getElementById('modalTitle').innerHTML = 'Edit <span>Item</span>';
  document.getElementById('editId').value = id;
  document.getElementById('itemName').value = item.name;
  document.getElementById('itemType').value = item.type;
  document.getElementById('itemQty').value = item.qty;
  // Show the originally entered amount + currency when present (non-GBP entry)
  const ccyEl2 = document.getElementById('itemBuyCcy');
  // With several purchases, origAmount is only the first one's price, so show the average in GBP
  const oneLot = ensureLots(item).length === 1;
  if (oneLot && item.origCurrency && item.origCurrency !== 'GBP' && item.origAmount != null) {
    document.getElementById('itemBuyPrice').value = item.origAmount;
    if (ccyEl2) ccyEl2.value = item.origCurrency;
  } else {
    document.getElementById('itemBuyPrice').value = item.buyPrice;
    if (ccyEl2) ccyEl2.value = 'GBP';
  }
  document.getElementById('itemBuyDate').value = item.buyDate || '';
  document.getElementById('itemMarketHash').value = item.marketHash || '';
  document.getElementById('itemNotes').value = item.notes || '';
  document.getElementById('itemIsTuf').checked = item.isTuf || false;
  document.getElementById('itemSteamFunded').checked = !!item.steamFunded;
  _itemCostAtOpen = _itemCostKey();
  patternForm('item', item);
  openEntryWindow('item', true);
}

// ========================
// TOP-UP / ADD MORE HOLDINGS
// ========================
function openTopupModal(id) {
  const item = holdings.find(h => h.id === id);
  if (!item) return;
  document.getElementById('topupId').value = id;
  document.getElementById('topupItemName').textContent = item.name;

  document.getElementById('topupSub').textContent =
    'You hold ' + item.qty.toLocaleString() + ', average ' + fmtMoney(item.buyPrice, 3) + ' each, ' + fmtMoney(item.qty * item.buyPrice, 2) + ' in total';

  // Reset inputs
  document.getElementById('topupQty').value   = '';
  document.getElementById('topupPrice').value = '';
  document.getElementById('topupDate').value  = todayStr();
  const tcEl = document.getElementById('topupCcy');
  if (tcEl) tcEl.value = getDisplayCurrency();
  _topupCcyRate = null; // resolved lazily by updateTopupPreview / saveTopup
  onTopupCcyChange();

  openModal('topupModal');
  document.getElementById('topupPrice').focus();
}

// Live ccy→GBP rate for the top-up preview (exact transaction-date rate fetched on save)
let _topupCcyRate = 1;
async function onTopupCcyChange() {
  const ccy = (document.getElementById('topupCcy') || {}).value || 'GBP';
  if (ccy === 'GBP') { _topupCcyRate = 1; updateTopupPreview(); return; }
  _topupCcyRate = null;
  const r = await getRate(ccy, 'GBP');
  _topupCcyRate = r || null;
  updateTopupPreview();
}

function updateTopupPreview() {
  const id    = document.getElementById('topupId').value;
  const item  = holdings.find(h => h.id === id);
  if (!item) return;

  const ccy = (document.getElementById('topupCcy') || {}).value || 'GBP';
  const addQty   = parseInt(document.getElementById('topupQty').value)    || 0;
  const addPriceEntered = parseFloat(document.getElementById('topupPrice').value) || 0;
  const rate = ccy === 'GBP' ? 1 : _topupCcyRate;
  const addPrice = rate ? addPriceEntered * rate : 0; // GBP

  const set = (id, v) => { document.getElementById(id).textContent = v; };
  const ready = addQty > 0 && addPrice > 0;
  const newQty   = item.qty + (ready ? addQty : 0);
  const newTotal = item.qty * item.buyPrice + (ready ? addQty * addPrice : 0);
  const newAvg   = newTotal / newQty;
  set('topupAvgCap', ready ? 'New average price' : 'Average price');
  set('topupTotalCap', ready ? 'New total invested' : 'Total invested');
  set('topupNewAvg', fmtMoney(newAvg, 3));
  set('topupNewTotal', fmtMoney(newTotal, 2));
  set('topupNewQty', newQty.toLocaleString());
  set('topupCost', ready ? fmtMoney(addQty * addPrice, 2) : '—');

  const note = document.getElementById('topupAvgNote');
  const diffPct = ready && item.buyPrice > 0 ? (addPrice - item.buyPrice) / item.buyPrice * 100 : null;
  note.textContent = diffPct == null ? ''
    : Math.abs(diffPct) < 0.05 ? 'Same as your average'
    : Math.abs(diffPct).toFixed(1) + '% ' + (diffPct > 0 ? 'above' : 'below') + ' your average';
  note.className = diffPct == null || Math.abs(diffPct) < 0.05 ? '' : diffPct < 0 ? 'positive' : 'negative';
}

async function saveTopup() {
  const id       = document.getElementById('topupId').value;
  const item     = holdings.find(h => h.id === id);
  if (!item) return;

  const addQty   = parseInt(document.getElementById('topupQty').value);
  const addPriceEntered = parseFloat(document.getElementById('topupPrice').value);
  const date     = document.getElementById('topupDate').value;
  const ccy      = (document.getElementById('topupCcy') || {}).value || 'GBP';

  if (!addQty || addQty <= 0)                { toast('Enter a valid quantity', 'error'); return; }
  if (!addPriceEntered || addPriceEntered <= 0) { toast('Enter a valid price', 'error');    return; }

  // Exact rate at the purchase date
  const fx = await toBaseGBP(addPriceEntered, ccy, date);
  if (!fx) { toast('FX rate unavailable for ' + ccy + ' — top-up not saved', 'error'); return; }
  const addPrice = fx.base; // GBP

  // Atomic: re-read storage, find the target, mutate a fresh copy (v2.4.3 pattern)
  const fresh = loadData();
  const target = fresh.find(h => h.id === id);
  if (!target) { toast('Holding not found', 'error'); return; }

  // Phase 2: a top-up appends a NEW lot rather than blending away the history.
  // The derived buyPrice/qty are recomputed from all lots so the UI is identical,
  // but the lot history is preserved for accurate Section 104 pooling.
  ensureLots(target);
  const _topupBefore = _logSnapshot(target);
  target.lots.push(makeLot(addQty, addPrice, date, ccy, fx.fxRate, addPriceEntered));
  recalcHoldingFromLots(target);
  const newAvg = target.buyPrice;

  // Append note about the top-up (records original-currency entry when non-GBP)
  const ccyNote = ccy !== 'GBP' ? ` (${curSymOf(ccy)}${addPriceEntered.toFixed(3)} ${ccy} @ ${fx.fxRate.toFixed(4)})` : '';
  const topupNote = `+${addQty.toLocaleString()} @ ${fmtMoney(addPrice, 3)}${ccyNote} on ${date}`;
  target.notes = target.notes ? target.notes + ' | ' + topupNote : topupNote;

  holdings = fresh;
  saveData(holdings);
  const _topupDiff = _logDiff(_topupBefore, _logSnapshot(target));
  logActivity('edit', 'holding', _logSnapshot(target),
    _topupDiff.length ? _topupDiff : [{ field: 'Top-up', from: '', to: '+' + addQty + ' @ ' + fmtMoney(addPrice, 3) }]);
  renderHoldings(); updateStats(); closeModal('topupModal');
  toast(`Added ${addQty.toLocaleString()} × ${target.name} @ ${fmtMoney(addPrice, 3)} — new avg ${fmtMoney(newAvg, 3)}`, 'success');
}

async function saveItem() {
  const name = document.getElementById('itemName').value.trim();
  const buyPriceEntered = parseFloat(document.getElementById('itemBuyPrice').value);
  if (!name || isNaN(buyPriceEntered) || buyPriceEntered <= 0) { toast('Fill in Name and Buy Price', 'error'); return; }
  const ccy = (document.getElementById('itemBuyCcy') || {}).value || 'GBP';
  const buyDate = document.getElementById('itemBuyDate').value;
  if (!validQty('itemQty')) return;
  const pattern = readPattern('item');
  if (pattern === undefined) return;
  const editId = document.getElementById('editId').value;
  const editing = editId && holdings.find(h => h.id === editId);
  const costUnchanged = !!editing && _itemCostKey() === _itemCostAtOpen;
  const purchases = editing ? ensureLots(editing).length : 0;
  if (purchases > 1 && !costUnchanged && !(await confirmDialog({ title: 'Combine purchases?', ok: 'Combine', danger: true,
    message: 'You bought this in ' + purchases + ' separate purchases. Changing the quantity, price or date here replaces them with one, which can change your tax figures.\n\nTo add units you bought later, use Add instead.' }))) return;
  // Convert entered amount to base GBP at the TRANSACTION date (Phase 1 FX provenance)
  const fx = await toBaseGBP(buyPriceEntered, ccy, buyDate);
  if (!fx) { toast('FX rate unavailable for ' + ccy + ' — item not saved', 'error'); return; }
  const obj = {
    name, type: document.getElementById('itemType').value,
    qty: parseInt(document.getElementById('itemQty').value) || 1,
    buyPrice: +fx.base.toFixed(6), buyDate,
    origCurrency: ccy, origAmount: buyPriceEntered, fxRate: fx.fxRate,
    marketHash: document.getElementById('itemMarketHash').value.trim(),
    notes: document.getElementById('itemNotes').value.trim(),
    isTuf: document.getElementById('itemIsTuf').checked,
    steamFunded: document.getElementById('itemSteamFunded').checked, pattern
  };
  let savedId = editId, patternWas = editing ? _patternText(editing.pattern) : '';
  if (editId) {
    const item = holdings.find(h => h.id === editId);
    if (item) {
      const before = _logSnapshot(item);
      if (costUnchanged) {
        // Only the name, type, notes etc. changed: keep the purchases exactly as recorded
        ['qty', 'buyPrice', 'buyDate', 'origCurrency', 'origAmount', 'fxRate'].forEach(k => delete obj[k]);
        Object.assign(item, obj);
      } else {
      Object.assign(item, obj);
      // Editing a holding rewrites it to a single lot at the entered cost
      // (an explicit manual correction collapses prior lot structure).
      item.lots = [ makeLot(obj.qty, obj.buyPrice, buyDate, ccy, fx.fxRate, buyPriceEntered) ];
      }
      const after = _logSnapshot(item);
      const diff = _logDiff(before, after);
      if (diff.length) logActivity('edit', 'holding', after, diff);
    }
  } else {
    const newItem = { id: uid(), ...obj, prices: null };
    newItem.lots = [ makeLot(obj.qty, obj.buyPrice, buyDate, ccy, fx.fxRate, buyPriceEntered) ];
    holdings.push(newItem);
    savedId = newItem.id;
    logActivity('add', 'holding', _logSnapshot(newItem), null);
  }
  saveData(holdings); renderHoldings(); updateStats(); closeModal('itemModal');
  toast(editId ? 'Item updated' : 'Item added!', 'success');
  if (pattern && obj.marketHash && _patternText(pattern) !== patternWas) refreshSingleItem(savedId);
}
async function deleteItem(id) {
  if (!(await confirmDialog({ title: 'Delete holding', ok: 'Delete', danger: true, message: 'Delete this holding?' }))) return;
  // Atomic: re-read storage before mutating (v2.4.3 pattern)
  const fresh = loadData();
  const removed = fresh.find(h => h.id === id);
  holdings = fresh.filter(h => h.id !== id);
  saveData(holdings);
  if (removed) logActivity('delete', 'holding', _logSnapshot(removed), null);
  _bulkSel.delete(id);
  renderHoldings(); updateStats(); updateBulkBar(); toast('Removed', 'info');
}

// ========================
// BULK SELECT / EDIT / DELETE (v2.8.0)
// ========================
const _bulkSel = new Set();
let _bulkMode = false;

function toggleBulkMode(force) {
  _bulkMode = (typeof force === 'boolean') ? force : !_bulkMode;
  const table = document.getElementById('holdingsTable');
  const btn = document.getElementById('bulkModeToggleBtn');
  if (table) table.classList.toggle('bulk-mode', _bulkMode);
  if (btn) {
    btn.classList.toggle('btn-primary', _bulkMode);
    btn.classList.toggle('btn-secondary', !_bulkMode);
    btn.textContent = _bulkMode ? 'Done' : 'Select';
  }
  if (!_bulkMode) bulkClearSelection();
}

function bulkToggleOne(id, checked) {
  if (checked) _bulkSel.add(id); else _bulkSel.delete(id);
  updateBulkBar();
}

function bulkToggleAll(checked) {
  // Applies to currently VISIBLE (filtered) rows only
  document.querySelectorAll('#holdingsBody .bulk-cb').forEach(cb => {
    cb.checked = checked;
    const id = cb.closest('tr')?.dataset.id;
    if (!id) return;
    if (checked) _bulkSel.add(id); else _bulkSel.delete(id);
  });
  updateBulkBar();
}

function bulkClearSelection() {
  _bulkSel.clear();
  document.querySelectorAll('#holdingsBody .bulk-cb').forEach(cb => { cb.checked = false; });
  const allCb = document.getElementById('bulkAllCb');
  if (allCb) allCb.checked = false;
  updateBulkBar();
}

function updateBulkBar() {
  const bar = document.getElementById('bulkBar');
  if (!bar) return;
  // Drop ids that no longer exist (sold/deleted elsewhere)
  for (const id of [..._bulkSel]) {
    if (!holdings.some(h => h.id === id)) _bulkSel.delete(id);
  }
  const n = _bulkSel.size;
  bar.style.display = n ? 'flex' : 'none';
  if (n) {
    const sel = holdings.filter(h => _bulkSel.has(h.id));
    const invested = sel.reduce((a, h) => a + h.buyPrice * h.qty, 0);
    const units = sel.reduce((a, h) => a + h.qty, 0);
    document.getElementById('bulkCount').textContent =
      n + ' selected · ' + units.toLocaleString() + ' units · ' + fmtMoney(invested, 2) + ' invested';
  }
}

async function bulkDeleteSelected() {
  const n = _bulkSel.size;
  if (!n) return;
  const sel = holdings.filter(h => _bulkSel.has(h.id));
  const invested = sel.reduce((a, h) => a + h.buyPrice * h.qty, 0);
  const preview = sel.slice(0, 5).map(h => '• ' + h.name).join('\n') + (n > 5 ? '\n…and ' + (n - 5) + ' more' : '');
  if (!(await confirmDialog({ title: 'Delete holdings', ok: 'Delete', danger: true, message: 'Delete ' + n + ' holding' + (n !== 1 ? 's' : '') + ' (' + fmtMoney(invested, 2) + ' invested)?\n\n' + preview + '\n\nThis does NOT record any sales — records are simply removed.' }))) return;
  // Atomic: re-read storage, filter, write back
  const fresh = loadData();
  const removed = fresh.filter(h => _bulkSel.has(h.id));
  holdings = fresh.filter(h => !_bulkSel.has(h.id));
  saveData(holdings);
  removed.forEach(h => logActivity('delete', 'holding', _logSnapshot(h), null));
  _bulkSel.clear();
  renderHoldings(); updateStats(); updateBulkBar();
  toast(n + ' holdings deleted', 'info');
}

function openBulkEditModal() {
  if (!_bulkSel.size) return;
  document.getElementById('bulkEditInfo').textContent =
    'Applies to ' + _bulkSel.size + ' selected holding' + (_bulkSel.size !== 1 ? 's' : '') + '. Fields left unchanged are not touched.';
  document.getElementById('bulkEditType').value = '';
  document.getElementById('bulkEditTuf').value = '';
  document.getElementById('bulkEditCategory').value = '';
  document.getElementById('bulkEditModal').classList.add('open');
}

function saveBulkEdit() {
  const type = document.getElementById('bulkEditType').value;
  const tuf = document.getElementById('bulkEditTuf').value;
  const cat = document.getElementById('bulkEditCategory').value;
  if (!type && !tuf && !cat) { toast('Nothing to change — all fields left unchanged', 'info'); return; }
  // Atomic: re-read storage, mutate fresh copy, write back
  const fresh = loadData();
  let touched = 0;
  fresh.forEach(h => {
    if (!_bulkSel.has(h.id)) return;
    const before = _logSnapshot(h);
    const beforeTuf = !!h.isTuf, beforeCat = h.category || '';
    if (type) h.type = type;
    if (tuf) h.isTuf = (tuf === 'yes');
    if (cat) { if (cat === '__clear__') delete h.category; else h.category = cat; }
    const diff = _logDiff(before, _logSnapshot(h));
    if (tuf && beforeTuf !== !!h.isTuf) diff.push({ field: 'TUF', from: beforeTuf ? 'yes' : 'no', to: h.isTuf ? 'yes' : 'no' });
    if (cat && beforeCat !== (h.category || '')) diff.push({ field: 'Category', from: beforeCat || '(none)', to: h.category || '(none)' });
    if (diff.length) logActivity('edit', 'holding', _logSnapshot(h), diff);
    touched++;
  });
  saveData(fresh);
  holdings = fresh;
  closeModal('bulkEditModal');
  renderHoldings(); updateStats(); updateBulkBar();
  toast(touched + ' holdings updated', 'success');
}
// Start every sale clean: per-unit entry, nothing left over from the last one
function resetSellWindow(item, title) {
  _sellMode = 'perunit';
  _sellPriceBeforeTotal = null;
  document.getElementById('sellItemName').textContent = title;
  document.getElementById('sellItemSub').textContent =
    'You hold ' + item.qty.toLocaleString() + ', bought at ' + fmtMoney(item.buyPrice, 3) + ' each';
}
function sellAllUnits() {
  const item = findSellItem(document.getElementById('sellItemId').value);
  if (!item) return;
  document.getElementById('sellQty').value = item.qty;
  updateSellCalc();
}
function openSellModal(id) {
  const item = holdings.find(h => h.id === id);
  if (!item) return;
  document.getElementById('sellItemId').value = id;
  resetSellWindow(item, item.name);
  document.getElementById('sellQty').value = item.qty;
  document.getElementById('sellQty').max = item.qty;
  document.getElementById('sellPrice').value = getBestPrice(item) ? (getBestPrice(item) * _displayRate).toFixed(2) : '';
  document.getElementById('sellDate').value = todayStr();
  document.getElementById('sellFee').value = '2';
  // Reset to defaults
  setSellPlatform('csfloat');
  setSellMode('perunit');
  document.getElementById('sellTotalReceived').value = '';
  const scEl = document.getElementById('sellCcy');
  if (scEl) scEl.value = getDisplayCurrency();
  onSellCcyChange();
  openModal('sellModal');
  document.getElementById('sellPrice').select();
}

// Live ccy→GBP rate for sell previews (exact transaction-date rate fetched on confirm)
let _sellCcyRate = 1;
function getSellCcy() { return (document.getElementById('sellCcy') || {}).value || 'GBP'; }
async function onSellCcyChange() {
  const ccy = getSellCcy();
  if (ccy === 'GBP') { _sellCcyRate = 1; }
  else {
    _sellCcyRate = null;
    _sellCcyRate = (await getRate(ccy, 'GBP')) || null;
  }
  if (_sellMode === 'total') updateSellFromTotal(); else updateSellCalc();
}
// Resolve the exact ccy→GBP rate at the sale date. Returns { ccy, fxRate } or null (toasts on failure).
async function resolveSellFx(sellDate) {
  const ccy = getSellCcy();
  if (ccy === 'GBP') return { ccy, fxRate: 1 };
  const r = await getRate(ccy, 'GBP', sellDate || todayStr());
  if (!r) { toast('FX rate unavailable for ' + ccy + ' — sale not recorded', 'error'); return null; }
  return { ccy, fxRate: r };
}

let _sellFeePercent = 2;
let _sellMode = 'perunit'; // 'perunit' or 'total'
let _sellPriceBeforeTotal = null; // price typed before switching to 'total', put back if no total is entered
let _currentSellPlatform = 'csfloat'; // track selected platform for CGT persistence

// Look up item from holdings or skins (for sell modal)
function findSellItem(rawId) {
  if (rawId.startsWith('skin:')) {
    const skinId = rawId.replace('skin:', '');
    return skins ? skins.find(s => s.id === skinId) : null;
  }
  return holdings.find(h => h.id === rawId);
}

function setSellPlatform(plat) {
  const fees = { csfloat: 2, steam: 15, custom: 2 };
  _currentSellPlatform = plat; // persist for CGT recording
  document.querySelectorAll('.sell-plat-btn').forEach(b => b.classList.remove('active'));
  if (plat === 'custom') {
    document.getElementById('sellPlatCustom').classList.add('active');
    document.getElementById('sellFeeRow').style.display = '';
    const typed = parseFloat(document.getElementById('sellFee').value);
    _sellFeePercent = typed >= 0 && typed < 100 ? typed : 2;
  } else {
    document.getElementById('sellPlat' + plat.charAt(0).toUpperCase() + plat.slice(1)).classList.add('active');
    document.getElementById('sellFeeRow').style.display = 'none';
    _sellFeePercent = fees[plat] || 2;
    document.getElementById('sellFee').value = _sellFeePercent;
  }
  if (_sellMode === 'total') updateSellFromTotal();
  else updateSellCalc();
}

function setSellMode(mode) {
  const priceEl = document.getElementById('sellPrice');
  const totalEl = document.getElementById('sellTotalReceived');
  if (mode === 'total' && _sellMode !== 'total') { _sellPriceBeforeTotal = priceEl.value; totalEl.value = ''; }
  if (mode === 'perunit' && _sellMode === 'total' && !(parseFloat(totalEl.value) > 0)) priceEl.value = _sellPriceBeforeTotal || '';
  const changed = _sellMode !== mode;
  _sellMode = mode;
  const total = mode === 'total';
  priceEl.style.display = total ? 'none' : '';
  totalEl.style.display = total ? '' : 'none';
  const label = document.getElementById('sellPriceLabel');
  label.textContent = total ? 'Total received, after fees' : 'Price each, before fees';
  label.htmlFor = total ? 'sellTotalReceived' : 'sellPrice';
  document.getElementById('sellModeLink').textContent = total ? 'Enter price each instead' : 'Enter total received instead';
  document.getElementById('calcEachWrap').style.display = total ? '' : 'none';
  if (total) updateSellFromTotal();
  else updateSellCalc();
  if (changed) (total ? totalEl : priceEl).focus();
}

// Profit in GBP and as a share of cost (same as Net % in Trade History).
// profit null = exchange rate not loaded.
function showProfit(profitId, pctId, hasPrice, profit, cost) {
  const colour = (profit || 0) >= 0 ? 'positive' : 'negative';
  const pe = document.getElementById(profitId), pc = document.getElementById(pctId);
  pe.textContent = !hasPrice ? '—' : profit == null ? '…' : (profit >= 0 ? '+' : '') + fmtGBP(profit);
  pe.className = 'e-big ' + (hasPrice ? colour : '');
  const pct = hasPrice && profit != null && cost > 0 ? profit / cost * 100 : null;
  pc.textContent = pct == null ? '' : (pct >= 0 ? '+' : '') + pct.toFixed(1) + '%';
  pc.className = 'e-pct ' + colour;
}
// Live rate to GBP for the List and Confirm Sold previews. Fetched once, then kept.
const _previewRates = { GBP: 1 };
function previewRate(ccy, redraw) {
  if (_previewRates[ccy]) return _previewRates[ccy];
  getRate(ccy, 'GBP').then(r => { if (r) { _previewRates[ccy] = r; redraw(); } }).catch(() => {});
  return null;
}

// Draws the result panel. Money is in the entry currency; profit and cost are GBP.
function showSellResult(item, qty, gross, net) {
  const ccy = getSellCcy();
  const sym = curSymOf(ccy);
  const rate = ccy === 'GBP' ? 1 : _sellCcyRate;
  const cost = item.buyPrice * qty;
  // Profit is accounting-real: convert proceeds to GBP vs GBP cost basis
  const profit = rate != null ? net * rate - cost : null;
  const set = (id, v) => { document.getElementById(id).textContent = v; };
  set('calcGross', sym + gross.toFixed(2));
  set('calcFee', sym + (gross - net).toFixed(2));
  set('calcNet', sym + net.toFixed(2));
  set('calcCost', fmtGBP(cost));
  set('calcEach', sym + (gross / qty).toFixed(3));
  showProfit('calcProfit', 'calcPct', gross > 0, profit, cost);
  const over = qty > item.qty;
  const hint = document.getElementById('sellQtyHint');
  hint.textContent = over ? 'You only hold ' + item.qty.toLocaleString() : (item.qty - qty).toLocaleString() + ' left after this sale';
  hint.className = 'e-hint' + (over ? ' bad' : '');
}

function updateSellFromTotal() {
  const item = findSellItem(document.getElementById('sellItemId').value);
  if (!item) return;
  const qty = parseInt(document.getElementById('sellQty').value) || 1;
  const totalReceived = parseFloat(document.getElementById('sellTotalReceived').value) || 0;
  if (totalReceived <= 0 || qty <= 0) {
    // No total yet: clear the hidden price too, so confirming can't record an old one
    document.getElementById('sellPrice').value = '';
    showSellResult(item, qty, 0, 0);
    return;
  }
  // Work back from what was received to the sale price (all in entry currency)
  const gross = sellListings.priceFromNet(_currentSellPlatform, totalReceived / qty, _sellFeePercent) * qty;
  // Set the hidden per-unit price so confirmSell works (entry currency — converted on confirm)
  document.getElementById('sellPrice').value = (gross / qty).toFixed(4);
  showSellResult(item, qty, gross, totalReceived);
}

// What the seller gets in total, in the entry currency. A typed-in total is used as is.
function sellNetTotal(price, qty) {
  const typed = _sellMode === 'total' ? parseFloat(document.getElementById('sellTotalReceived').value) : 0;
  return typed > 0 ? typed : sellListings.netPerUnit(_currentSellPlatform, price, _sellFeePercent) * qty;
}

function updateSellCalc() {
  if (_sellMode === 'total') { updateSellFromTotal(); return; }
  const item = findSellItem(document.getElementById('sellItemId').value);
  if (!item) return;
  const qty = parseInt(document.getElementById('sellQty').value) || 1;
  const price = parseFloat(document.getElementById('sellPrice').value) || 0;
  showSellResult(item, qty, price * qty, sellNetTotal(price, qty));
}
async function confirmSell() {
  const id = document.getElementById('sellItemId').value;
  let item = holdings.find(h => h.id === id);
  if (!item) return;
  const qty = parseInt(document.getElementById('sellQty').value) || 1;
  const sellPriceEntered = parseFloat(document.getElementById('sellPrice').value);
  if (!sellPriceEntered || sellPriceEntered <= 0) { toast('Enter a sell price or total received', 'error'); return; }
  if (!validQty('sellQty')) return;
  if (qty > item.qty) { toast(`Only ${item.qty} in stock`, 'error'); return; }
  const sellNet = sellNetTotal(sellPriceEntered, qty);
  const sellDate = document.getElementById('sellDate').value;
  if (!sellDate) { toast('Enter the date sold', 'error'); return; }   // undated sales can't go in a tax year
  const fx = await resolveSellFx(sellDate);
  if (!fx) return;
  item = holdings.find(h => h.id === id);   // stock may have changed while the rate loaded
  if (!item || qty > item.qty) { toast('No longer that many in Holdings', 'error'); return; }
  const sellPrice = +(sellPriceEntered * fx.fxRate).toFixed(6); // base GBP
  const _gross = sellPrice * qty;
  const _netRealised = sellNet * fx.fxRate;
  const _feeAmount = _gross - _netRealised;
  const feePercent = _currentSellPlatform === 'steam' ? +(_feeAmount / _gross * 100).toFixed(4) : _sellFeePercent;
  const { buyPrice, acq } = takeFromHolding(item, qty);
  tradeHistory.push({ id: uid(), name: item.name, type: item.type, qty, buyPrice, acq, sellPrice, sellDate, feePercent, platform: _currentSellPlatform, gross: _gross, feeAmount: _feeAmount, netRealised: _netRealised, origCurrency: fx.ccy, origAmount: sellPriceEntered, fxRate: fx.fxRate, bridge: !!item.steamFunded });
  saveHistory(tradeHistory);
  if (item.qty <= 0) holdings = holdings.filter(h => h.id !== id);
  saveData(holdings); renderHoldings(); renderHistory(); updateStats(); closeModal('sellModal');
  const net = _netRealised - (buyPrice * qty);
  toast(`Sold! Net: ${net >= 0 ? '+' : ''}${fmtGBP(net)}`, net >= 0 ? 'success' : 'info');
}
// ========================
// ORDERS TAB: SELLING (v3.14.0)
// Notes of what is listed for sale. A listing changes nothing else: stock, value
// and tax only move when a sale is confirmed. Fee maths is in sell-listings.js.
// ========================
const LISTINGS_KEY = 'cs2vault_sell_listings';
const PLATFORM_NAMES = { csfloat: 'CSFloat', steam: 'Steam', custom: 'Custom' };
function loadListings() { try { return JSON.parse(window._store[LISTINGS_KEY]) || []; } catch { return []; } }
function saveListings(d) { window._storeSet(LISTINGS_KEY, JSON.stringify(d)); syncNavCount(); }
function syncNavCount() { document.getElementById('navSelling').textContent = loadOrders().length + loadListings().length || ''; }

function renderListings() {
  const body = document.getElementById('listingsBody');
  const listings = loadListings();
  const money = (v, ccy) => curSymOf(ccy) + v.toLocaleString('en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const totals = {};
  body.innerHTML = listings.map(l => {
    const item = holdings.find(h => h.id === l.holdingId);
    const each = sellListings.netPerUnit(l.platform, l.price, l.feePercent);
    totals[l.currency] = (totals[l.currency] || 0) + each * l.qty;
    const listed = sellListings.listedQty(listings, l.holdingId);
    const warn = !item ? 'No longer in Holdings'
      : listed > item.qty ? 'You have ' + item.qty + ' but ' + listed + ' listed' : '';
    const rate = previewRate(l.currency, renderListings);
    const cost = item ? item.buyPrice * l.qty : 0;
    const profit = item && rate ? each * l.qty * rate - cost : null;
    const profitHtml = profit == null ? '—' : '<div class="gain ' + (profit >= 0 ? 'positive' : 'negative') + '">' + (profit >= 0 ? '+' : '') + fmtGBPLoc(profit) +
      (cost > 0 ? '<small>' + (profit >= 0 ? '+' : '') + (profit / cost * 100).toFixed(1) + '%</small>' : '') + '</div>';
    const plat = { csfloat: 'plat-badge-cf', steam: 'plat-badge-stm' }[l.platform] || 'plat-badge-custom';
    return '<tr><td><div class="item-name">' + escHtml(item ? item.name : l.name) +
      (warn ? '<small class="warn">' + warn + '</small>' : '') + '</div></td>' +
      '<td><span class="plat-badge ' + plat + '">' + (l.platform === 'custom' ? 'Other' : PLATFORM_NAMES[l.platform]) + '</span></td>' +
      '<td class="mono r">' + l.qty.toLocaleString() + '</td>' +
      '<td class="mono r">' + money(l.price, l.currency) + '</td>' +
      '<td class="mono r">' + money(each, l.currency) + '</td>' +
      '<td class="mono r">' + money(each * l.qty, l.currency) + '</td>' +
      '<td class="r">' + profitHtml + '</td>' +
      '<td class="soft">' + fmtDay(l.date) + '</td>' +
      '<td><div class="action-btns">' +
        (item ? '<button class="btn btn-primary" onclick="openSoldModal(\'' + l.id + '\')">Sold</button>' +
          '<button class="btn btn-secondary" onclick="openListModal(\'' + l.holdingId + '\',\'' + l.id + '\')">Edit</button>' : '') +
        '<button class="btn icon bin" onclick="removeListing(\'' + l.id + '\')" title="Take off the Orders tab" aria-label="Take off the Orders tab"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"/></svg></button>' +
      '</div></td></tr>';
  }).join('');
  document.getElementById('listingsTable').style.display = listings.length ? '' : 'none';
  document.getElementById('listingsEmpty').style.display = listings.length ? 'none' : 'block';
  document.getElementById('listingsHead').style.display = listings.length ? '' : 'none';
  document.getElementById('listingsTotal').textContent = Object.keys(totals).map(c => money(totals[c], c)).join(' + ');
}

// --- List / edit ---
let _listPlatform = 'steam';
function openListModal(holdingId, listingId) {
  const item = holdings.find(h => h.id === holdingId);
  if (!item) return;
  const listings = loadListings();
  const l = listings.find(x => x.id === listingId);
  const free = item.qty - sellListings.listedQty(listings, holdingId, listingId);
  if (!l && free <= 0) { toast('All ' + item.qty + ' are already listed on the Orders tab', 'info'); return; }
  const el = id => document.getElementById(id);
  el('listHoldingId').value = holdingId;
  el('listListingId').value = l ? l.id : '';
  el('listModalTitle').innerHTML = l ? 'Edit <span>Listing</span>' : 'List <span>For Sale</span>';
  el('listSaveBtn').textContent = l ? 'Save changes' : 'List for sale';
  el('listItemName').textContent = item.name;
  el('listItemSub').textContent = 'You hold ' + item.qty.toLocaleString() + ', bought at ' + fmtMoney(item.buyPrice, 3) + ' each';
  el('listQty').value = l ? l.qty : free;
  el('listCcy').value = l ? l.currency : getDisplayCurrency();
  el('listFee').value = l && l.platform === 'custom' ? l.feePercent : 2;
  const platform = l ? l.platform : getPricingPlatform(item);
  const market = getPlatformPrice(item, platform) || getBestPrice(item);
  el('listPrice').value = l ? l.price : market ? (market * _displayRate).toFixed(2) : '';
  setListPlatform(platform);
  openModal('listModal');
  el('listPrice').select();
}

function setListPlatform(platform) {
  _listPlatform = platform;
  document.querySelectorAll('.list-plat-btn').forEach(b => b.classList.toggle('active', b.dataset.platform === platform));
  document.getElementById('listFeeRow').style.display = platform === 'custom' ? '' : 'none';
  updateListCalc();
}

function _listFee() {
  return _listPlatform === 'custom' ? Number(document.getElementById('listFee').value) || 0 : _listPlatform === 'steam' ? 15 : 2;
}

// Units of this holding not already on another listing
function _listFree(item) {
  return item.qty - sellListings.listedQty(loadListings(), item.id, document.getElementById('listListingId').value);
}
function listAllUnits() {
  const item = holdings.find(h => h.id === document.getElementById('listHoldingId').value);
  if (!item) return;
  document.getElementById('listQty').value = _listFree(item);
  updateListCalc();
}

function updateListCalc() {
  const item = holdings.find(h => h.id === document.getElementById('listHoldingId').value);
  if (!item) return;
  const ccy = document.getElementById('listCcy').value;
  const sym = curSymOf(ccy);
  const qty = Number(document.getElementById('listQty').value) || 0;
  const price = Number(document.getElementById('listPrice').value) || 0;
  const each = sellListings.netPerUnit(_listPlatform, price, _listFee());
  const cost = item.buyPrice * qty;
  const rate = previewRate(ccy, updateListCalc);
  const set = (id, v) => { document.getElementById(id).textContent = v; };
  set('listEach', sym + each.toFixed(2));
  set('listTotal', sym + (each * qty).toFixed(2));
  set('listFeeAmt', sym + ((price - each) * qty).toFixed(2));
  set('listCost', fmtGBP(cost));
  showProfit('listProfit', 'listPct', price > 0 && qty > 0, rate ? each * qty * rate - cost : null, cost);
  const free = _listFree(item);
  const hint = document.getElementById('listQtyHint');
  hint.textContent = qty > free ? 'Only ' + free + ' left to list' : (free - qty).toLocaleString() + ' not listed';
  hint.className = 'e-hint' + (qty > free ? ' bad' : '');
}

function saveListing() {
  const el = id => document.getElementById(id);
  const item = holdings.find(h => h.id === el('listHoldingId').value);
  if (!item) return;
  const id = el('listListingId').value;
  const qty = Number(el('listQty').value), price = Number(el('listPrice').value), feePercent = _listFee();
  const error = sellListings.checkLine(_listPlatform, qty, price);
  if (error) { toast(error, 'error'); return; }
  if (feePercent < 0 || feePercent >= 100) { toast('Enter a fee between 0 and 100', 'error'); return; }
  const listings = loadListings();
  const free = item.qty - sellListings.listedQty(listings, item.id, id);
  if (qty > free) { toast('Only ' + free + ' left to list', 'error'); return; }
  const fields = { qty, price, feePercent, platform: _listPlatform, currency: el('listCcy').value };
  const existing = listings.find(l => l.id === id);
  if (existing) Object.assign(existing, fields);
  else listings.push({ id: uid(), holdingId: item.id, name: item.name, date: todayStr(), ...fields });
  saveListings(listings);
  closeModal('listModal'); renderListings(); renderHoldings();
  toast(existing ? 'Listing updated' : 'Added to the Orders tab', 'success');
}

async function removeListing(id) {
  if (!(await confirmDialog({ title: 'Remove listing', ok: 'Remove', danger: false, message: 'Take this off the Orders tab? Your holdings stay as they are.' }))) return;
  saveListings(loadListings().filter(l => l.id !== id));
  renderListings(); renderHoldings();
}

// --- Confirm sold ---
let _soldLines = [];   // [{ qty, price }] as typed
function openSoldModal(id) {
  const l = loadListings().find(x => x.id === id);
  const item = l && holdings.find(h => h.id === l.holdingId);
  if (!item) return;
  document.getElementById('soldListingId').value = id;
  document.getElementById('soldItemName').textContent = item.name;
  document.getElementById('soldIntro').textContent = l.qty + ' listed on ' + PLATFORM_NAMES[l.platform] + ' at ' + curSymOf(l.currency) + l.price.toFixed(2);
  document.getElementById('soldDate').value = todayStr();
  _soldLines = [{ qty: Math.min(l.qty, item.qty), price: l.price }];
  renderSoldLines();
  openModal('soldModal');
}

function addSoldLine() {
  const l = loadListings().find(x => x.id === document.getElementById('soldListingId').value);
  const left = l.qty - _soldLines.reduce((a, s) => a + (s.qty || 0), 0);
  _soldLines.push({ qty: Math.max(0, left), price: l.price });
  renderSoldLines();
}

function renderSoldLines() {
  document.getElementById('soldLines').innerHTML = _soldLines.map((s, i) =>
    '<div class="sold-line"><input type="number" min="1" step="1" aria-label="Quantity sold" value="' + (s.qty || '') + '" oninput="editSoldLine(' + i + ',\'qty\',this.value)">' +
    '<input type="number" min="0" step="0.01" aria-label="Price each before fees" value="' + (s.price || '') + '" oninput="editSoldLine(' + i + ',\'price\',this.value)">' +
    '<span class="mono" id="soldLineNet' + i + '"></span>' +
    '<button type="button" class="e-x" title="Remove this line" aria-label="Remove this line" onclick="_soldLines.splice(' + i + ',1);renderSoldLines()"' + (_soldLines.length < 2 ? ' style="visibility:hidden;"' : '') + '>✕</button></div>').join('');
  updateSoldCalc();
}

function editSoldLine(i, field, value) { _soldLines[i][field] = Number(value); updateSoldCalc(); }

function _soldPlan() {
  const l = loadListings().find(x => x.id === document.getElementById('soldListingId').value);
  const item = l && holdings.find(h => h.id === l.holdingId);
  return { l, item, plan: item ? sellListings.planSale(l, _soldLines, item.qty) : { error: 'No longer in Holdings' } };
}

function updateSoldCalc() {
  const { l, item, plan } = _soldPlan();
  if (!l) return;
  const sym = curSymOf(l.currency);
  _soldLines.forEach((s, i) => {
    document.getElementById('soldLineNet' + i).textContent = sym + sellListings.netPerUnit(l.platform, s.price, l.feePercent).toFixed(2);
  });
  const btn = document.getElementById('soldConfirm');
  const set = (id, v) => { document.getElementById(id).textContent = v; };
  const ok = !plan.error;
  const cost = ok ? item.buyPrice * plan.qty : 0;
  const rate = previewRate(l.currency, updateSoldCalc);
  set('soldNet', ok ? sym + plan.net.toFixed(2) : '—');
  set('soldFee', ok ? sym + plan.lines.reduce((t, x) => t + x.fee, 0).toFixed(2) : '—');
  set('soldCost', ok ? fmtGBP(cost) : '—');
  set('soldLeft', ok ? plan.left : '—');
  set('soldError', plan.error || '');
  showProfit('soldProfit', 'soldPct', ok, ok && rate ? plan.net * rate - cost : null, cost);
  btn.disabled = !!plan.error;
  btn.textContent = plan.error ? 'Confirm sold' : 'Confirm ' + plan.qty + ' sold';
}

async function confirmSold() {
  const btn = document.getElementById('soldConfirm');
  const sellDate = document.getElementById('soldDate').value;
  const before = _soldPlan();
  if (before.plan.error) return;
  if (!sellDate) { toast('Enter the date sold', 'error'); return; }
  btn.disabled = true;   // no second click while the exchange rate loads
  const ccy = before.l.currency;
  const rate = ccy === 'GBP' ? 1 : await getRate(ccy, 'GBP', sellDate);
  // Look everything up again: stock may have changed during the wait
  const { l, item, plan } = _soldPlan();
  if (!rate || plan.error) {
    toast(plan.error || 'FX rate unavailable for ' + ccy + ' — sale not recorded', 'error');
    btn.disabled = false;
    return;
  }

  const { buyPrice, acq } = takeFromHolding(item, plan.qty);
  const acqs = splitAcq(acq, plan.lines.map(s => s.qty));

  tradeHistory = loadHistory();
  plan.lines.forEach((s, i) => {
    const gross = s.gross * rate, feeAmount = s.fee * rate;
    tradeHistory.push({ id: uid(), name: item.name, type: item.type, qty: s.qty, buyPrice, acq: acqs[i], sellPrice: +(s.price * rate).toFixed(6), sellDate,
      feePercent: +(s.fee / s.gross * 100).toFixed(4), platform: l.platform, gross, feeAmount, netRealised: s.net * rate,
      origCurrency: ccy, origAmount: s.price, fxRate: rate, bridge: !!item.steamFunded });
  });
  saveHistory(tradeHistory);
  if (item.qty <= 0) holdings = holdings.filter(h => h.id !== item.id);
  saveData(holdings);
  saveListings(loadListings().map(x => x.id === l.id ? { ...x, qty: plan.left } : x).filter(x => x.qty > 0));

  closeModal('soldModal');
  renderListings(); renderHoldings(); renderHistory(); updateStats();
  const profit = plan.net * rate - buyPrice * plan.qty;
  toast(plan.qty + ' sold. Net: ' + (profit >= 0 ? '+' : '') + fmtGBP(profit), profit >= 0 ? 'success' : 'info');
}
// ========================
// ORDERS TAB: BUYING (v3.19.0)
// Notes of open buy orders. Like a listing, an order changes nothing else: stock,
// value and tax only move when a fill is recorded. Maths is in buy-orders.js.
// ========================
const ORDERS_KEY = 'cs2vault_buy_orders';
function loadOrders() { try { return JSON.parse(window._store[ORDERS_KEY]) || []; } catch { return []; } }
function saveOrders(d) { window._storeSet(ORDERS_KEY, JSON.stringify(d)); syncNavCount(); }
function _orderMoney(v, ccy) { return curSymOf(ccy) + v.toLocaleString('en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 2 }); }

function renderOrders() {
  const orders = loadOrders();
  const totals = {};
  document.getElementById('ordersBody').innerHTML = orders.map(o => {
    const left = buyOrders.left(o);
    const cost = buyOrders.total(left, o.price);
    totals[o.currency] = (totals[o.currency] || 0) + cost;
    return '<tr><td><div class="item-name">' + escHtml(o.name) + '</div></td>' +
      '<td><div class="order-fill"><span>' + o.filled.toLocaleString() + ' of ' + o.qty.toLocaleString() + '</span><i><b style="width:' + (o.filled / o.qty * 100) + '%"></b></i></div></td>' +
      '<td class="mono r">' + _orderMoney(o.price, o.currency) + '</td>' +
      '<td class="mono r">' + left.toLocaleString() + '</td>' +
      '<td class="mono r">' + _orderMoney(cost, o.currency) + '</td>' +
      '<td class="soft">' + fmtDay(o.date) + '</td>' +
      '<td><div class="action-btns">' +
        '<button class="btn btn-primary" onclick="openFillModal(\'' + o.id + '\')">Filled</button>' +
        '<button class="btn btn-secondary" onclick="openOrderModal(\'' + o.id + '\')">Edit</button>' +
        '<button class="btn icon bin" onclick="removeOrder(\'' + o.id + '\')" title="Remove this order" aria-label="Remove this order"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"/></svg></button>' +
      '</div></td></tr>';
  }).join('');
  document.getElementById('ordersTable').style.display = orders.length ? '' : 'none';
  document.getElementById('ordersEmpty').style.display = orders.length ? 'none' : 'block';
  document.getElementById('ordersHint').textContent = orders.length
    ? Object.keys(totals).map(c => _orderMoney(totals[c], c)).join(' + ') + ' if everything left fills. Not counted in your holdings until it does' : '';
}

// --- Add / edit ---
function openOrderModal(id) {
  const o = loadOrders().find(x => x.id === id);
  const el = x => document.getElementById(x);
  el('orderId').value = o ? o.id : '';
  el('orderModalTitle').innerHTML = o ? 'Edit <span>Buy Order</span>' : 'Add <span>Buy Order</span>';
  el('orderName').value = o ? o.name : '';
  el('orderMarketHash').value = o ? o.marketHash : '';
  el('orderType').value = o ? o.type : 'skin';
  el('orderBuyPrice').value = o ? o.price : '';
  el('orderBuyCcy').value = o ? o.currency : getDisplayCurrency();
  el('orderQty').value = o ? o.qty : '';
  el('orderDate').value = o ? o.date : todayStr();
  // Units already filled went into Holdings under this item and currency
  ['orderName', 'orderType', 'orderBuyCcy'].forEach(x => { el(x).disabled = !!(o && o.filled); });
  el('orderSaveBtn').textContent = o ? 'Save changes' : 'Add buy order';
  setEntryThumb('order', null);
  updateEntryLink('order');
  updateOrderCalc();
  openModal('orderModal');
}

// Typing a different name drops the item picked before it
function onOrderNameTyped() {
  document.getElementById('orderMarketHash').value = '';
  setEntryThumb('order', null);
  updateEntryLink('order');
}

function updateOrderCalc() {
  const el = x => document.getElementById(x);
  const o = loadOrders().find(x => x.id === el('orderId').value);
  const filled = o ? o.filled : 0;
  const qty = Number(el('orderQty').value) || 0;
  el('orderTotal').textContent = curSymOf(el('orderBuyCcy').value) + buyOrders.total(qty, Number(el('orderBuyPrice').value) || 0).toFixed(2);
  el('orderQtyHint').textContent = filled ? filled + ' already filled' : '';
}

function saveOrder() {
  const el = x => document.getElementById(x);
  const orders = loadOrders();
  const o = orders.find(x => x.id === el('orderId').value);
  const name = el('orderName').value.trim(), qty = Number(el('orderQty').value), price = Number(el('orderBuyPrice').value);
  const error = buyOrders.checkOrder(name, qty, price, o ? o.filled : 0);
  if (error) { toast(error, 'error'); return; }
  const fields = { name, marketHash: el('orderMarketHash').value.trim(), type: el('orderType').value, qty, price,
    currency: el('orderBuyCcy').value, date: el('orderDate').value || todayStr() };
  if (o) Object.assign(o, fields);
  else orders.push({ id: uid(), filled: 0, ...fields });
  saveOrders(orders);
  closeModal('orderModal'); renderOrders();
  toast(o ? 'Buy order updated' : 'Buy order added', 'success');
}

async function removeOrder(id) {
  const o = loadOrders().find(x => x.id === id);
  if (!o) return;
  if (!(await confirmDialog({ title: 'Remove buy order', ok: 'Remove', danger: false,
    message: (o.filled ? 'The ' + o.filled + ' already filled stay in Holdings. ' : 'Your holdings stay as they are. ') + 'This doesn\'t cancel the order on Steam.' }))) return;
  saveOrders(loadOrders().filter(x => x.id !== id));
  renderOrders();
}

// --- Record a fill ---
let _fillLines = [];   // [{ qty, price }] as typed
function _fillOrder() { return loadOrders().find(x => x.id === document.getElementById('fillOrderId').value); }

function openFillModal(id) {
  const o = loadOrders().find(x => x.id === id);
  if (!o) return;
  const el = x => document.getElementById(x);
  el('fillOrderId').value = id;
  el('fillItemName').textContent = o.name;
  el('fillIntro').textContent = o.filled + ' of ' + o.qty + ' filled so far, at up to ' + _orderMoney(o.price, o.currency) + ' each';
  el('fillDate').value = todayStr();
  const found = buyOrders.matches(o, holdings);
  el('fillTarget').innerHTML = found.map(h => '<option value="' + h.id + '">' + escHtml(h.name) + ' (you hold ' + h.qty.toLocaleString() + (h.steamFunded ? ', bridge' : '') + ')</option>').join('') +
    '<option value="">A new holding</option>';
  el('fillTarget').value = found.length && !found[0].steamFunded ? found[0].id : '';
  el('fillTargetRow').style.display = found.length ? '' : 'none';
  _fillLines = [{ qty: buyOrders.left(o), price: o.price }];
  renderFillLines();
  openModal('fillModal');
  const first = document.querySelector('#fillLines input');
  first.focus(); first.select();
}

function addFillLine() {
  const o = _fillOrder();
  const left = buyOrders.left(o) - _fillLines.reduce((a, s) => a + (s.qty || 0), 0);
  _fillLines.push({ qty: Math.max(0, left), price: o.price });
  renderFillLines();
}

function renderFillLines() {
  document.getElementById('fillLines').innerHTML = _fillLines.map((s, i) =>
    '<div class="sold-line"><input type="number" min="1" step="1" aria-label="Quantity filled" value="' + (s.qty || '') + '" oninput="editFillLine(' + i + ',\'qty\',this.value)">' +
    '<input type="number" min="0" step="0.01" aria-label="Price paid each" value="' + (s.price || '') + '" oninput="editFillLine(' + i + ',\'price\',this.value)">' +
    '<span class="mono" id="fillLineCost' + i + '"></span>' +
    '<button type="button" class="e-x" title="Remove this line" aria-label="Remove this line" onclick="_fillLines.splice(' + i + ',1);renderFillLines()"' + (_fillLines.length < 2 ? ' style="visibility:hidden;"' : '') + '>✕</button></div>').join('');
  updateFillCalc();
}

function editFillLine(i, field, value) { _fillLines[i][field] = Number(value); updateFillCalc(); }

function updateFillCalc() {
  const o = _fillOrder();
  if (!o) return;
  const set = (id, v) => { document.getElementById(id).textContent = v; };
  const plan = buyOrders.planFill(o, _fillLines), ok = !plan.error;
  _fillLines.forEach((s, i) => set('fillLineCost' + i, _orderMoney(buyOrders.total(s.qty || 0, s.price || 0), o.currency)));
  set('fillCost', ok ? _orderMoney(plan.cost, o.currency) : '—');
  set('fillLeft', ok ? plan.left.toLocaleString() : '—');
  set('fillError', plan.error || '');
  const target = holdings.find(h => h.id === document.getElementById('fillTarget').value);
  const rate = previewRate(o.currency, updateFillCalc);
  set('fillHold', ok ? ((target ? target.qty : 0) + plan.qty).toLocaleString() : '—');
  set('fillAvg', ok && rate ? fmtMoney(((target ? target.qty * target.buyPrice : 0) + plan.cost * rate) / ((target ? target.qty : 0) + plan.qty), 3) : '—');
  const btn = document.getElementById('fillConfirm');
  btn.disabled = !ok;
  btn.textContent = ok ? 'Add ' + plan.qty.toLocaleString() + ' to holdings' : 'Add to holdings';
}

async function confirmFill() {
  const btn = document.getElementById('fillConfirm');
  const date = document.getElementById('fillDate').value;
  const targetId = document.getElementById('fillTarget').value;
  const before = _fillOrder();
  if (!before || buyOrders.planFill(before, _fillLines).error) return;
  if (!date) { toast('Enter the date it filled', 'error'); return; }
  btn.disabled = true;   // no second click while the exchange rate loads
  const ccy = before.currency;
  const rate = ccy === 'GBP' ? 1 : await getRate(ccy, 'GBP', date);
  // Look everything up again: saved data may have changed during the wait
  const o = _fillOrder();
  const plan = o ? buyOrders.planFill(o, _fillLines) : { error: 'Order not found' };
  const fresh = loadData();
  let target = targetId ? fresh.find(h => h.id === targetId) : null;
  const problem = plan.error || (!rate ? 'FX rate unavailable for ' + ccy + ', so nothing was added' : targetId && !target ? 'That holding no longer exists' : '');
  if (problem) { toast(problem, 'error'); btn.disabled = false; return; }

  // One dated purchase per price, so the tax figures use what was really paid
  const lots = plan.lines.map(l => makeLot(l.qty, l.price * rate, date, ccy, rate, l.price));
  if (target) {
    const was = _logSnapshot(target);
    // Purchases that don't add up to the quantity would change it here, so rebuild them
    if (Math.abs(ensureLots(target).reduce((a, l) => a + l.qty, 0) - target.qty) > 1e-6) { target.lots = null; ensureLots(target); }
    target.lots.push(...lots);
    recalcHoldingFromLots(target);
    logActivity('edit', 'holding', _logSnapshot(target), _logDiff(was, _logSnapshot(target)));
  } else {
    target = { id: uid(), name: o.name, type: o.type, qty: 0, buyPrice: 0, buyDate: date, marketHash: o.marketHash, notes: '',
      origCurrency: ccy, origAmount: +(plan.cost / plan.qty).toFixed(6), fxRate: rate, isTuf: false, steamFunded: false, prices: null, lots };
    recalcHoldingFromLots(target);
    fresh.push(target);
    logActivity('add', 'holding', _logSnapshot(target), null);
  }
  holdings = fresh;
  saveData(holdings);
  saveOrders(loadOrders().map(x => x.id === o.id ? { ...x, filled: x.filled + plan.qty } : x).filter(x => buyOrders.left(x) > 0));

  closeModal('fillModal');
  renderOrders(); renderHoldings(); updateStats();
  toast(plan.qty + ' added to Holdings. ' + (plan.left ? plan.left + ' still on order' : 'Order complete'), 'success');
}
function openPriceModal(id) {
  const item = holdings.find(h => h.id === id);
  if (!item) return;
  const p = item.prices || {};
  document.getElementById('priceItemId').value = id;
  document.getElementById('priceItemName').textContent = item.name;
  document.getElementById('priceLowest').value = p.lowest || '';
  document.getElementById('priceLastSold').value = p.lastSold || '';
  document.getElementById('priceAvg7d').value = p.avg7d || '';
  openModal('priceModal');
}
function saveManualPrice() {
  const id = document.getElementById('priceItemId').value;
  const item = holdings.find(h => h.id === id);
  if (!item) return;
  item.prices = { lowest: parseFloat(document.getElementById('priceLowest').value)||null, lastSold: parseFloat(document.getElementById('priceLastSold').value)||null, avg7d: parseFloat(document.getElementById('priceAvg7d').value)||null, fetchedAt: Date.now(), manual: true };
  saveData(holdings); renderHoldings(); updateStats(); closeModal('priceModal'); toast('Prices updated', 'success');
}

// ========================
// ========================
// PORTFOLIO VALUE HISTORY (Skin Ledger-style value-over-time chart)
// ========================
// Daily value-only points so the value chart looks dense like Skin Ledger,
// rather than the monthly category snapshots used below for benchmarking.
// One point per calendar day (last write of the day wins), capped + pruned.
const VALUE_HISTORY_KEY = 'cs2vault_value_history';
const VALUE_HISTORY_MAX = 730;          // ~2 years of daily points
let valueChart = null;
let currentValueRange = 365;            // default range in days; 0 = All

function loadValueHistory() { try { return JSON.parse(window._store[VALUE_HISTORY_KEY]) || []; } catch { return []; } }
function saveValueHistory(d) { window._storeSet(VALUE_HISTORY_KEY, JSON.stringify(d)); }

// Compute today's portfolio value split by the platform that drives each item's
// P&L price (Steam-priced items vs CSFloat-priced items), matching the
// Steam / CSFloat split shown under the value header.
function computeValueSplit() {
  let steam = 0, csfloat = 0, invested = 0;
  holdings.forEach(h => {
    invested += (h.buyPrice || 0) * (h.qty || 0);
    const best = getBestPrice(h);
    if (best == null) return;
    const v = best * (h.qty || 0);
    if (getPricingPlatform(h) === 'steam') steam += v; else csfloat += v;
  });
  return { steam: +steam.toFixed(2), csfloat: +csfloat.toFixed(2), value: +(steam + csfloat).toFixed(2), invested: +invested.toFixed(2) };
}

// Record one daily value point. Dedupes per calendar day (latest write wins),
// only writes when at least one holding has a live price (avoids logging a £0
// point before prices have loaded on launch).
function recordValueSnapshot() {
  if (!holdings.length) return;
  const split = computeValueSplit();
  if (split.value <= 0) return;
  const hist = loadValueHistory();
  const today = todayStr();
  const existing = hist.find(p => p.date === today);
  const point = { date: today, steam: split.steam, csfloat: split.csfloat, value: split.value, invested: split.invested };
  if (existing) { Object.assign(existing, point); }
  else { hist.push(point); }
  hist.sort((a, b) => a.date.localeCompare(b.date));
  if (hist.length > VALUE_HISTORY_MAX) hist.splice(0, hist.length - VALUE_HISTORY_MAX);
  saveValueHistory(hist);
}

// Seed the value series from existing monthly category snapshots so the long
// ranges aren't empty on first run. Each historical/auto/manual snapshot's total
// value becomes a value point (no platform split available for those — all
// attributed to value only). Runs once; never overwrites real daily points.
function seedValueHistoryFromSnapshots() {
  const hist = loadValueHistory();
  if (hist.some(p => p.seeded)) return;             // already seeded
  const haveDates = new Set(hist.map(p => p.date));
  const snaps = loadSnapshots();
  if (!snaps.length) return;
  let added = 0;
  snaps.forEach(s => {
    if (haveDates.has(s.date)) return;
    const cats = s.categories || {};
    const value = Object.values(cats).reduce((a, v) => a + (v.value || 0), 0);
    const invested = Object.values(cats).reduce((a, v) => a + (v.invested || 0), 0);
    if (value <= 0) return;
    hist.push({ date: s.date, steam: 0, csfloat: 0, value: +value.toFixed(2), invested: +invested.toFixed(2), seeded: true });
    added++;
  });
  if (added) { hist.sort((a, b) => a.date.localeCompare(b.date)); saveValueHistory(hist); }
}

function pruneValueHistory() {
  const hist = loadValueHistory();
  if (hist.length > VALUE_HISTORY_MAX) { hist.splice(0, hist.length - VALUE_HISTORY_MAX); saveValueHistory(hist); }
}

function setValueRange(days, btn) {
  currentValueRange = days;
  document.querySelectorAll('.value-range-btn').forEach(b => b.classList.remove('active'));
  if (btn) btn.classList.add('active');
  renderValueChart();
}

// Slice the value history to the active range (in days; 0 = all).
function _valueRangeSlice(hist) {
  if (!currentValueRange || currentValueRange <= 0) return hist;
  const cutoff = new Date(); cutoff.setDate(cutoff.getDate() - currentValueRange);
  const cutoffStr = localDateStr(cutoff);
  const sliced = hist.filter(p => p.date >= cutoffStr);
  // If the range is so short nothing falls in it but we have data, show the last
  // 2 points so the chart isn't blank.
  if (sliced.length < 2 && hist.length >= 2) return hist.slice(-2);
  return sliced;
}

// Build the "Invested £X · Unrealised P&L £Y" line shown under the value header.
// P&L is colour-coded (green up / red down) with a ▲/▼ arrow.
function _valueSplitHtml(invested, value) {
  const pnl = (value || 0) - (invested || 0);
  const pos = pnl >= 0;
  const pnlCol = pos ? 'var(--green)' : 'var(--red)';
  return 'Paid ' + fmtMoneyLoc(invested || 0, 0) + ', ' + '<span style="color:' + pnlCol + ';">' +
    (pos ? 'up ' : 'down ') + fmtMoneyLoc(Math.abs(pnl), 0) + (invested > 0 ? ' (' + Math.abs(pnl / invested * 100).toFixed(1) + '%)' : '') + '</span>';
}

function renderValueChart() {
  const hist = loadValueHistory().sort((a, b) => a.date.localeCompare(b.date));
  const headEl   = document.getElementById('valueChartTotal');
  const deltaEl  = document.getElementById('valueChartDelta');
  const splitEl  = document.getElementById('valueChartSplit');
  const emptyEl  = document.getElementById('valueChartEmpty');
  const canvas   = document.getElementById('valueChart');
  if (!canvas) return;

  // Live figures, so this line always agrees with the Market value card
  const live = calcPortfolioValue(holdings).market;

  if (hist.length < 2) {
    // Not enough points yet — show a friendly note, still display current value.
    if (valueChart) { valueChart.destroy(); valueChart = null; }
    const split = holdings.length ? computeValueSplit() : { value: 0, steam: 0, csfloat: 0, invested: 0 };
    if (headEl)  headEl.textContent = fmtMoneyLoc(split.value, 0);
    if (deltaEl) { deltaEl.textContent = ''; }
    if (splitEl) splitEl.innerHTML = _valueSplitHtml(live.cost, live.value);
    if (emptyEl) emptyEl.style.display = 'block';
    canvas.style.display = 'none';
    return;
  }
  if (emptyEl) emptyEl.style.display = 'none';
  canvas.style.display = 'block';

  const slice = _valueRangeSlice(hist);
  const labels = slice.map(p => fmtDay(p.date));
  const values = slice.map(p => +(p.value || 0).toFixed(2));

  // Header: current (latest overall) value + delta over the visible range
  const latest = hist[hist.length - 1];
  const rangeStartVal = slice[0].value || 0;
  const rangeEndVal   = slice[slice.length - 1].value || 0;
  const delta = rangeEndVal - rangeStartVal;
  const deltaPct = rangeStartVal > 0 ? (delta / rangeStartVal * 100) : 0;
  const up = delta >= 0;

  if (headEl) headEl.textContent = fmtMoneyLoc(latest.value, 0);
  if (deltaEl) {
    deltaEl.textContent = (up ? '+' : '−') + fmtMoneyLoc(Math.abs(delta), 0) + ' (' + (up ? '+' : '−') + Math.abs(deltaPct).toFixed(1) + '%)';
    deltaEl.style.color = up ? 'var(--green)' : 'var(--red)';
  }
  if (splitEl) {
    splitEl.innerHTML = _valueSplitHtml(live.cost, live.value);
  }

  const ctx = canvas.getContext('2d');
  const grad = ctx.createLinearGradient(0, 0, 0, 320);
  if (up) {
    grad.addColorStop(0, 'rgba(34,197,94,0.28)');
    grad.addColorStop(0.55, 'rgba(34,197,94,0.07)');
    grad.addColorStop(1, 'rgba(34,197,94,0.0)');
  } else {
    grad.addColorStop(0, 'rgba(239,68,68,0.22)');
    grad.addColorStop(0.55, 'rgba(239,68,68,0.06)');
    grad.addColorStop(1, 'rgba(239,68,68,0.0)');
  }
  const lineCol = up ? '#22c55e' : '#ef4444';

  if (valueChart) valueChart.destroy();
  valueChart = new Chart(canvas, {
    type: 'line',
    data: {
      labels,
      datasets: [{
        label: 'Portfolio Value',
        data: values,
        borderColor: lineCol,
        backgroundColor: grad,
        borderWidth: 2,
        tension: 0.3,
        fill: true,
        pointRadius: 0,
        pointHoverRadius: 5,
        pointBackgroundColor: lineCol,
        pointHoverBackgroundColor: '#fff',
        pointHoverBorderColor: lineCol,
        pointHoverBorderWidth: 2,
      }],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      interaction: { mode: 'index', intersect: false },
      plugins: {
        legend: { display: false },
        annotation: {},
        tooltip: {
          backgroundColor: 'rgba(8,12,8,0.96)',
          borderColor: 'rgba(30,61,45,0.6)',
          borderWidth: 1,
          padding: 10,
          cornerRadius: 8,
          titleFont: { family: "'Exo 2', sans-serif", size: 12 },
          bodyFont: { family: "'Exo 2', sans-serif", size: 13 },
          titleColor: '#94a3b8',
          bodyColor: '#e2e8f0',
          displayColors: false,
          callbacks: {
            label: c => fmtMoneyLoc(Number(c.raw), 0),
          },
        },
      },
      scales: {
        x: {
          ticks: { color: '#94a3b8', font: { family: "'Exo 2', sans-serif", size: 12 }, maxRotation: 0, maxTicksLimit: 7, autoSkip: true },
          grid: { display: false },
          border: { color: 'rgba(30,61,45,0.4)' },
        },
        y: {
          position: 'left',
          ticks: { color: '#94a3b8', callback: v => fmtMoneyLoc(Number(v), 0), font: { family: "'Exo 2', sans-serif", size: 12 }, maxTicksLimit: 6 },
          grid: { color: 'rgba(30,61,45,0.22)', drawBorder: false },
          border: { display: false },
        },
      },
    },
  });
}

// ========================
// ========================
// PORTFOLIO HISTORY
// ========================
const SNAPSHOT_KEY = 'cs2vault_snapshots';
let portfolioChart = null;
let currentChartCategory = 'all';
let activeOverlays = new Set(['updates']);
let activeBenchmarks = new Set();

// CS2 update events (majors removed per user request)
const CS2_UPDATES = [
  { date: '2023-09-27', label: 'CS2 Launch',          color: 'rgba(99,102,241,0.85)' },
  { date: '2024-01-22', label: 'Armory + Coins',       color: 'rgba(99,102,241,0.85)' },
  { date: '2024-09-10', label: 'Gallery Case',         color: 'rgba(99,102,241,0.85)' },
  { date: '2025-01-21', label: 'Fever Case / Charms',  color: 'rgba(99,102,241,0.85)' },
  { date: '2025-09-01', label: 'Graphic Design Coll',  color: 'rgba(99,102,241,0.85)' },
  { date: '2026-01-15', label: 'Elemental Craft',      color: 'rgba(99,102,241,0.85)' },
];

// ── Live benchmark data ──────────────────────────────────────────────────────
// Fetched from stooq.com daily-close CSV (no API key), cached 24h in
// cs2vault_benchmarks. The static BENCHMARK_DATA table below is ONLY the
// offline fallback — it ends 2026-03-14, which is why lines went flat when it
// was the sole source. All series are indexed to 100 at the chart's first
// visible date at render time (so the % figures always match the labelled range).
const BENCH_CACHE_KEY = 'cs2vault_benchmarks';
// Two independent sources per series (v3.6.4: stooq alone proved unreliable in
// the field — it rate-limits anonymous clients). Stooq first, Yahoo Finance
// chart API as automatic fallback. Either failing is logged with the status.
const BENCH_SOURCES = {
  sp500: { stooq: '%5Espx',  yahoo: '%5EGSPC'  },
  btc:   { stooq: 'btcusd',  yahoo: 'BTC-USD'  },
  gold:  { stooq: 'xauusd',  yahoo: 'GC%3DF'   },
};
const BENCH_UA = { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36' };
let _benchFetchPromise = null;

function loadBenchCache() {
  try { return JSON.parse(window._store[BENCH_CACHE_KEY]) || null; } catch { return null; }
}

async function _fetchBenchStooq(sym) {
  const res = await window.cs2vault.fetch('https://stooq.com/q/d/l/?s=' + sym + '&i=d', BENCH_UA);
  if (!res || res.status !== 200 || !res.body || res.body.length < 50) {
    console.warn('[Benchmarks] stooq bad response for', sym, 'status:', res && res.status, 'body head:', res && String(res.body).slice(0, 80));
    return null;
  }
  const rows = res.body.trim().split('\n').slice(1); // skip CSV header
  const pts = [];
  for (const line of rows) {
    const cols = line.split(',');
    const d = cols[0], close = parseFloat(cols[4]);
    if (d && /^\d{4}-\d{2}-\d{2}$/.test(d) && isFinite(close) && close > 0) pts.push({ d, c: close });
  }
  return pts.length >= 30 ? pts : null;
}

async function _fetchBenchYahoo(sym) {
  const res = await window.cs2vault.fetch('https://query1.finance.yahoo.com/v8/finance/chart/' + sym + '?range=2y&interval=1d', BENCH_UA);
  if (!res || res.status !== 200 || !res.body) {
    console.warn('[Benchmarks] yahoo bad response for', sym, 'status:', res && res.status, 'body head:', res && String(res.body).slice(0, 80));
    return null;
  }
  try {
    const j = JSON.parse(res.body);
    const r = j.chart && j.chart.result && j.chart.result[0];
    const ts = r && r.timestamp;
    const closes = r && r.indicators && r.indicators.quote && r.indicators.quote[0] && r.indicators.quote[0].close;
    if (!ts || !closes) { console.warn('[Benchmarks] yahoo unexpected shape for', sym); return null; }
    const pts = [];
    for (let i = 0; i < ts.length; i++) {
      const c = closes[i];
      if (c == null || !isFinite(c) || c <= 0) continue;
      pts.push({ d: new Date(ts[i] * 1000).toISOString().slice(0, 10), c });
    }
    return pts.length >= 30 ? pts : null;
  } catch (e) { console.warn('[Benchmarks] yahoo parse failed for', sym, e); return null; }
}

async function refreshBenchmarks(force) {
  const cache = loadBenchCache();
  if (!force && cache?.fetchedAt && (Date.now() - cache.fetchedAt) < 24 * 60 * 60 * 1000) return false;
  if (_benchFetchPromise) return _benchFetchPromise;
  _benchFetchPromise = (async () => {
    const series = cache?.series ? { ...cache.series } : {};
    let updated = false;
    for (const [key, syms] of Object.entries(BENCH_SOURCES)) {
      try {
        let pts = await _fetchBenchStooq(syms.stooq);
        let source = 'stooq';
        if (!pts) { pts = await _fetchBenchYahoo(syms.yahoo); source = 'yahoo'; }
        if (pts) {
          series[key] = pts.slice(-1200); // keep ~5y of dailies
          updated = true;
          console.log('[Benchmarks] ' + key + ': ' + pts.length + ' points via ' + source + ' (latest ' + pts[pts.length - 1].d + ')');
        } else {
          console.warn('[Benchmarks] ' + key + ': BOTH sources failed — static fallback in use');
        }
      } catch (e) { console.warn('[Benchmarks] fetch failed for', key, e); }
    }
    if (updated) window._storeSet(BENCH_CACHE_KEY, JSON.stringify({ fetchedAt: Date.now(), series }));
    else if (cache) window._storeSet(BENCH_CACHE_KEY, JSON.stringify({ ...cache, fetchedAt: Date.now() })); // don't hammer sources on repeated failures
    _benchFetchPromise = null;
    return updated;
  })();
  return _benchFetchPromise;
}

// Raw benchmark level on (or the trading day just before) a date.
// Falls back to the static table below when no live data is cached — callers
// always divide by a base taken from the SAME source, so mixing is impossible.
function benchmarkValueAt(bKey, dateStr) {
  const cache = loadBenchCache();
  const pts = cache?.series?.[bKey];
  if (pts && pts.length) {
    for (let i = pts.length - 1; i >= 0; i--) {
      if (pts[i].d <= dateStr) return pts[i].c;
    }
    return pts[0].c; // date precedes the series
  }
  return interpolateBenchmark(bKey, dateStr);
}

// OFFLINE FALLBACK ONLY — approximate levels indexed to 100 at Sep 2025, ends 2026-03-14
const BENCHMARK_DATA = {
  sp500: {
    label: 'S&P 500',
    color: '#3b82f6',
    // Actual approximate S&P closing levels indexed to 100 at Sep 2025
    points: {
      '2025-09-03': 100.0,
      '2025-10-03': 99.2,
      '2025-11-03': 103.8,
      '2025-12-03': 106.1,
      '2026-01-03': 105.4,
      '2026-02-03': 102.6,
      '2026-03-03': 96.5,
      '2026-03-14': 95.8,
    }
  },
  btc: {
    label: 'Bitcoin',
    color: '#f7931a',
    // BTC indexed to 100 at Sep 2025 (~$63k)
    points: {
      '2025-09-03': 100.0,
      '2025-10-03': 106.3,
      '2025-11-03': 128.6,
      '2025-12-03': 151.2,
      '2026-01-03': 171.4,  // ~$108k peak
      '2026-02-03': 147.6,
      '2026-03-03': 133.3,
      '2026-03-14': 130.2,
    }
  },
  gold: {
    label: 'Gold',
    color: '#eab308',
    // Gold indexed to 100 at Sep 2025 (~$2500/oz)
    points: {
      '2025-09-03': 100.0,
      '2025-10-03': 103.4,
      '2025-11-03': 102.1,
      '2025-12-03': 103.6,
      '2026-01-03': 108.0,
      '2026-02-03': 112.4,
      '2026-03-03': 118.8,
      '2026-03-14': 122.0,  // ~$3050/oz
    }
  }
};

function loadSnapshots() { try { return JSON.parse(window._store[SNAPSHOT_KEY]) || []; } catch { return []; } }
function saveSnapshots(d) { window._storeSet(SNAPSHOT_KEY, JSON.stringify(d)); }

function takeSnapshot(auto) {
  const snaps = loadSnapshots();
  const cats = { case:{invested:0,value:0}, sticker:{invested:0,value:0}, armory:{invested:0,value:0}, skin:{invested:0,value:0}, knife:{invested:0,value:0} };
  holdings.forEach(h => {
    const cat = cats[h.type] || cats.skin;
    cat.invested += h.buyPrice * h.qty;
    const best = getBestPrice(h);
    if (best) cat.value += best * h.qty;
  });
  const today = todayStr();
  const existing = snaps.find(s => s.date === today && s.source !== 'historical');
  const snap = { date: today, categories: cats, source: auto ? 'auto' : 'manual', createdAt: Date.now() };
  if (existing) { Object.assign(existing, snap); } else { snaps.push(snap); }
  saveSnapshots(snaps);
  renderPortfolio();
  if (!auto) toast('Snapshot saved!', 'success');
}

function checkAutoSnapshot() {
  // v3.6.3: the old version "backfilled" missed months by writing TODAY'S
  // portfolio values onto PAST dates — one more fake snapshot per launch.
  // Combined with the case-only historical seed points, this produced the
  // sawtooth portfolio line and (via duplicate chart labels) the diagonal
  // annotation glitch. Snapshots are now only ever dated the day they were
  // actually measured.
  const snaps  = loadSnapshots();
  const today  = new Date();
  const todayLocal = todayStr();
  if (today.getDate() < 3) return; // monthly window opens on the 3rd
  const monthKey = todayLocal.slice(0, 7);
  const coveredThisMonth = snaps.some(s => s.date.slice(0, 7) === monthKey);
  if (!coveredThisMonth) {
    takeSnapshot(true);
    console.log('[Snapshot] Auto snapshot taken for ' + monthKey + ' (dated today: ' + todayLocal + ')');
  }
}

// One-shot cleanup of snapshots the old backfill fabricated (v3.6.3).
// A fake backfill is an 'auto' snapshot sitting within 3 days of a
// 'historical' seed point — the backfill only ever targeted 3rd-of-month
// dates that historical points already covered. Exact-date duplicates are
// also collapsed (manual > auto > historical), because duplicate x-axis
// labels made the chartjs annotation plugin draw diagonal event lines.
function cleanupSnapshotArtifacts() {
  const snaps = loadSnapshots();
  if (!snaps.length) return;
  const historicalTs = snaps.filter(s => s.source === 'historical').map(s => +new Date(s.date));
  const noFakes = snaps.filter(s => {
    if (s.source !== 'auto') return true;
    if (s.createdAt) return true; // post-fix snapshots are always genuine
    return !historicalTs.some(h => Math.abs(+new Date(s.date) - h) < 3 * 86400000);
  });
  const rank = s => s.source === 'manual' ? 3 : s.source === 'auto' ? 2 : 1;
  const byDate = new Map();
  noFakes.forEach(s => {
    const cur = byDate.get(s.date);
    if (!cur || rank(s) >= rank(cur)) byDate.set(s.date, s);
  });
  const cleaned = [...byDate.values()];
  if (cleaned.length !== snaps.length) {
    saveSnapshots(cleaned);
    console.log('[Snapshot] Cleaned ' + (snaps.length - cleaned.length) + ' fabricated/duplicate snapshot(s)');
  }
}

function deleteSnapshot(date) {
  saveSnapshots(loadSnapshots().filter(s => !(s.date === date && s.source !== 'historical')));
  renderPortfolio();
}

function setChartCategory(cat, btn) {
  currentChartCategory = cat;
  document.querySelectorAll('.chart-cat-btn').forEach(b => b.classList.remove('active'));
  btn.classList.add('active');
  const labels = { all:'All Categories', case:'Cases', sticker:'Stickers', armory:'Armory', skin:'Skins', knife:'Knives/Gloves' };
  const el = document.getElementById('snapshotCatLabel');
  if (el) el.textContent = labels[cat] || cat;
  renderPortfolio();
}

function toggleOverlay(type, btn) {
  if (activeOverlays.has(type)) { activeOverlays.delete(type); btn.classList.remove('active'); }
  else { activeOverlays.add(type); btn.classList.add('active'); }
  renderPortfolio();
}

function toggleBenchmark(type, btn) {
  if (activeBenchmarks.has(type)) { activeBenchmarks.delete(type); btn.classList.remove('active'); }
  else { activeBenchmarks.add(type); btn.classList.add('active'); }
  renderPortfolio();
}

function interpolateBenchmark(benchKey, dateStr) {
  const pts = BENCHMARK_DATA[benchKey].points;
  const dates = Object.keys(pts).sort();
  if (dateStr <= dates[0]) return pts[dates[0]];
  if (dateStr >= dates[dates.length-1]) return pts[dates[dates.length-1]];
  for (let i = 0; i < dates.length - 1; i++) {
    if (dateStr >= dates[i] && dateStr <= dates[i+1]) {
      const t = (new Date(dateStr) - new Date(dates[i])) / (new Date(dates[i+1]) - new Date(dates[i]));
      return pts[dates[i]] + t * (pts[dates[i+1]] - pts[dates[i]]);
    }
  }
  return null;
}

function renderPortfolio() {
  try { renderValueChart(); } catch (e) { console.warn('[renderValueChart]', e); }
  // Live benchmark refresh (24h-cached). Re-render once when fresh data lands;
  // refreshBenchmarks() returns false while the cache is fresh, so no loop.
  if (activeBenchmarks.size > 0) {
    refreshBenchmarks().then(updated => { if (updated) renderPortfolio(); }).catch(() => {});
  }
  const snaps = loadSnapshots().sort((a,b) => a.date.localeCompare(b.date));
  if (!snaps.length) return;

  const last = snaps[snaps.length-1];
  const el = document.getElementById('lastSnapshot');
  if (el) el.textContent = fmtDay(last.date);

  const cat = currentChartCategory;
  const chartSnaps = snaps.filter(s => cat === 'all' ? true : s.categories && s.categories[cat]);
  if (!chartSnaps.length) return;

  const labels = chartSnaps.map(s => s.date);   // raw dates: events and benchmarks are matched on them
  const getInvested = s => cat === 'all'
    ? Object.values(s.categories||{}).reduce((a,v) => a+(v.invested||0), 0)
    : (s.categories?.[cat]?.invested || 0);
  const getValue = s => cat === 'all'
    ? Object.values(s.categories||{}).reduce((a,v) => a+(v.value||0), 0)
    : (s.categories?.[cat]?.value || 0);

  const invested = chartSnaps.map(s => +getInvested(s).toFixed(2));
  const values   = chartSnaps.map(s => +getValue(s).toFixed(2));
  const pnl      = chartSnaps.map(s => +(getValue(s) - getInvested(s)).toFixed(2));

  // Index portfolio to 100 at first snapshot for benchmark comparison
  const firstVal = getValue(chartSnaps[0]) || 1;
  const portIdx  = chartSnaps.map(s => +(getValue(s) / firstVal * 100).toFixed(2));

  const hasBench = activeBenchmarks.size > 0;

  // When benchmarks active: show ONLY indexed chart so all lines are comparable
  // When no benchmarks: show the £ value chart
  let datasets, yScales;

  if (hasBench) {
    // Single Y axis, everything indexed to 100
    const ctxEl = document.getElementById('portfolioChart');
    const benchGrad = ctxEl ? ctxEl.getContext('2d').createLinearGradient(0, 0, 0, 440) : null;
    if (benchGrad) {
      benchGrad.addColorStop(0, 'rgba(34,197,94,0.2)');
      benchGrad.addColorStop(0.5, 'rgba(34,197,94,0.06)');
      benchGrad.addColorStop(1, 'rgba(34,197,94,0.0)');
    }
    datasets = [
      {
        label: 'Your portfolio',
        data: portIdx,
        borderColor: '#22c55e',
        backgroundColor: benchGrad || 'rgba(34,197,94,0.08)',
        borderWidth: 2.5,
        tension: 0.35,
        fill: true,
        pointRadius: portIdx.length > 30 ? 0 : 4,
        pointHoverRadius: 6,
        pointBackgroundColor: '#22c55e',
        pointHoverBackgroundColor: '#fff',
        pointHoverBorderColor: '#22c55e',
        pointHoverBorderWidth: 2,
        yAxisID: 'y',
      },
    ];
    activeBenchmarks.forEach(bKey => {
      const base = benchmarkValueAt(bKey, labels[0]);
      const bData = labels.map(d => {
        const v = benchmarkValueAt(bKey, d);
        return (v != null && base > 0) ? +(v / base * 100).toFixed(2) : null;
      });
      datasets.push({
        label: BENCHMARK_DATA[bKey].label,
        data: bData,
        borderColor: BENCHMARK_DATA[bKey].color,
        backgroundColor: 'transparent',
        borderWidth: 2,
        tension: 0.35,
        pointRadius: 0,
        pointHoverRadius: 5,
        borderDash: [6,3],
        spanGaps: true,
        yAxisID: 'y',
      });
    });
    yScales = {
      x: {
        ticks: { color: '#94a3b8', font: { family: "'Exo 2', sans-serif", size: 12 }, maxRotation: 0, maxTicksLimit: 8, callback: (v, i) => fmtDay(labels[i]) },
        grid: { display: false },
        border: { color: 'rgba(30,61,45,0.4)' },
      },
      y: {
        position: 'right',
        ticks: { color: '#94a3b8', callback: v => v.toFixed(0), font: { family: "'Exo 2', sans-serif", size: 12 }, maxTicksLimit: 6 },
        grid: { color: 'rgba(30,61,45,0.25)', drawBorder: false },
        border: { display: false },
        title: { display: true, text: 'Start = 100', color: '#94a3b8', font: { size: 12, family: "'Exo 2', sans-serif" } },
      },
    };
  } else {
    // Normal £ value chart
    const ctxEl = document.getElementById('portfolioChart');
    const valGrad = ctxEl ? ctxEl.getContext('2d').createLinearGradient(0, 0, 0, 440) : null;
    if (valGrad) {
      const lastV = values[values.length - 1];
      const lastI = invested[invested.length - 1];
      const isProfit = lastV >= lastI;
      if (isProfit) {
        valGrad.addColorStop(0, 'rgba(34,197,94,0.25)');
        valGrad.addColorStop(0.5, 'rgba(34,197,94,0.08)');
        valGrad.addColorStop(1, 'rgba(34,197,94,0.0)');
      } else {
        valGrad.addColorStop(0, 'rgba(239,68,68,0.2)');
        valGrad.addColorStop(0.5, 'rgba(239,68,68,0.06)');
        valGrad.addColorStop(1, 'rgba(239,68,68,0.0)');
      }
    }
    datasets = [
      {
        label: 'Value',
        data: values,
        borderColor: '#22c55e',
        backgroundColor: valGrad || 'rgba(34,197,94,0.1)',
        tension: 0.35,
        fill: true,
        pointRadius: values.length > 30 ? 0 : 4,
        pointHoverRadius: 6,
        pointBackgroundColor: '#22c55e',
        pointHoverBackgroundColor: '#fff',
        pointHoverBorderColor: '#22c55e',
        pointHoverBorderWidth: 2,
        borderWidth: 2.5,
        yAxisID: 'y',
      },
      {
        label: 'Invested',
        data: invested,
        borderColor: 'rgba(232,153,60,0.4)',
        backgroundColor: 'transparent',
        tension: 0.35,
        borderDash: [8,4],
        pointRadius: 0,
        pointHoverRadius: 5,
        borderWidth: 1.5,
        yAxisID: 'y',
      },
      {
        label: 'Profit',
        data: pnl,
        borderColor: '#e8993c',
        backgroundColor: 'transparent',
        tension: 0.35,
        pointRadius: 0,
        pointHoverRadius: 5,
        borderWidth: 1.5,
        yAxisID: 'y',
      },
    ];
    yScales = {
      x: {
        ticks: { color: '#94a3b8', font: { family: "'Exo 2', sans-serif", size: 12 }, maxRotation: 0, maxTicksLimit: 8, callback: (v, i) => fmtDay(labels[i]) },
        grid: { display: false },
        border: { color: 'rgba(30,61,45,0.4)' },
      },
      y: {
        position: 'right',
        ticks: { color: '#94a3b8', callback: v => fmtMoneyLoc(Number(v), 0), font: { family: "'Exo 2', sans-serif", size: 12 }, maxTicksLimit: 6 },
        grid: { color: 'rgba(30,61,45,0.25)', drawBorder: false },
        border: { display: false },
      },
    };
  }

  // CS2 update event annotations
  const annotations = {};
  if (activeOverlays.has('updates')) {
    CS2_UPDATES.forEach((ev, i) => {
      if (ev.date < labels[0] || ev.date > labels[labels.length-1]) return;
      // Find closest snapshot date
      const closest = labels.reduce((prev, curr) =>
        Math.abs(new Date(curr) - new Date(ev.date)) < Math.abs(new Date(prev) - new Date(ev.date)) ? curr : prev
      );
      annotations[`ev${i}`] = {
        type: 'line',
        xMin: closest, xMax: closest,
        borderColor: ev.color,
        borderWidth: 1.5,
        borderDash: [4, 3],
        label: {
          content: ev.label,
          display: true,
          position: 'start',
          color: '#fff',
          backgroundColor: ev.color,
          font: { size: 12 },
          padding: { x: 4, y: 3 },
          rotation: -90,
        },
      };
    });
  }

  const ctx = document.getElementById('portfolioChart');
  if (!ctx) return;
  if (portfolioChart) portfolioChart.destroy();

  portfolioChart = new Chart(ctx, {
    type: 'line',
    data: { labels, datasets },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      interaction: { mode: 'index', intersect: false },
      plugins: {
        legend: {
          position: 'top',
          align: 'end',
          labels: {
            color: '#94a3b8',
            usePointStyle: true,
            pointStyleWidth: 16,
            padding: 16,
            font: { size: 12, family: "'Exo 2', sans-serif" },
          },
        },
        tooltip: {
          backgroundColor: 'rgba(8,12,8,0.95)',
          borderColor: 'rgba(30,61,45,0.6)',
          borderWidth: 1,
          padding: 12,
          cornerRadius: 8,
          titleFont: { family: "'Exo 2', sans-serif", size: 12 },
          bodyFont: { family: "'Exo 2', sans-serif", size: 12 },
          titleColor: '#94a3b8',
          bodyColor: '#e2e8f0',
          displayColors: false,
          callbacks: {
            title: items => items.length ? fmtDay(items[0].label) : '',
            label: ctx => {
              const v = Number(ctx.raw);
              if (hasBench) return `${ctx.dataset.label}: ${v.toFixed(1)} (${v >= 100 ? '+' : ''}${(v - 100).toFixed(1)}%)`;
              return `${ctx.dataset.label}: ${fmtMoneyLoc(v, 2)}`;
            },
          },
        },
        annotation: Object.keys(annotations).length ? { annotations } : {},
      },
      scales: yScales,
    },
  });

  // ── Benchmark summary cards ──────────────────────────────────────────────
  const cardsWrap = document.getElementById('benchSummaryCards');
  const cardsGrid = document.getElementById('benchCards');
  if (cardsWrap && cardsGrid) {
    if (!hasBench) {
      cardsWrap.style.display = 'none';
    } else {
      cardsWrap.style.display = 'block';
      // Current period: first to last snapshot
      const firstDate = labels[0];
      const lastDate  = labels[labels.length - 1];
      const portReturn = ((portIdx[portIdx.length - 1] - 100)).toFixed(1);

      const items = [
        {
          key: 'portfolio',
          label: 'Your portfolio',
          color: '#22c55e',
          returnPct: +portReturn,
          current: portIdx[portIdx.length - 1],
        },
      ];
      activeBenchmarks.forEach(bKey => {
        const startVal = benchmarkValueAt(bKey, firstDate);
        const endVal   = benchmarkValueAt(bKey, lastDate);
        const ret = (startVal > 0 && endVal != null) ? ((endVal / startVal - 1) * 100) : 0;
        items.push({
          key: bKey,
          label: BENCHMARK_DATA[bKey].label,
          color: BENCHMARK_DATA[bKey].color,
          returnPct: +ret.toFixed(1),
          current: +endVal.toFixed(1),
        });
      });

      // Sort to find winner
      const winner = [...items].sort((a,b) => b.returnPct - a.returnPct)[0].key;

      cardsGrid.innerHTML = items.map(item => {
        const isWinner = item.key === winner;
        const isPos = item.returnPct >= 0;
        const col = isPos ? 'var(--green)' : 'var(--red)';
        return `<div class="bench-card${isWinner ? ' bench-winner' : ''}" style="--card-color:${item.color};${isWinner ? `border-top:2px solid ${item.color};` : ''}">
          <div class="bench-card-label" style="display:flex;align-items:center;gap:5px;">
            <span style="display:inline-block;width:10px;height:3px;border-radius:99px;background:${item.color};"></span>
            ${item.label}${isWinner ? ' (best)' : ''}
          </div>
          <div class="bench-card-val" style="color:${col};">${isPos ? '+' : ''}${item.returnPct}%</div>
          <div class="bench-card-sub">${fmtDay(firstDate)} to ${fmtDay(lastDate)}</div>
        </div>`;
      }).join('');

      // Loudly flag stale/static data instead of failing silently: if any shown
      // benchmark has no live series cached, its line is frozen at the static
      // table's last point (2026-03-14) and the % doesn't reflect the range.
      const liveSeries = loadBenchCache()?.series || {};
      const staleKeys = [...activeBenchmarks].filter(k => !(liveSeries[k] && liveSeries[k].length));
      if (staleKeys.length) {
        cardsGrid.innerHTML += `<div style="grid-column:1/-1;font-size:13px;color:var(--accent);padding:6px 2px 0;">
          No live data for ${staleKeys.map(k => BENCHMARK_DATA[k].label).join(', ')}. These figures stop at 14 Mar 2026.
        </div>`;
      }
    }
  }

  // ── Snapshot table ───────────────────────────────────────────────────────
  const tbody = document.getElementById('snapshotTable');
  if (!tbody) return;
  tbody.innerHTML = [...chartSnaps].reverse().map(s => {
    const inv = getInvested(s), val = getValue(s), p = val - inv;
    const roi = inv > 0 ? ((val - inv) / inv * 100).toFixed(1) : '0.0';
    const cls = p >= 0 ? 'positive' : 'negative';
    // Pre-v3.6.3 auto snapshots (no createdAt stamp) may have been backdated by
    // the old backfill bug. Ones near a historical point were auto-deleted; the
    // rest can't be classified automatically, so flag them for manual review.
    const unverified = s.source === 'auto' && !s.createdAt;
    const tag = s.source === 'historical' ? 'Past' : s.source === 'auto' ? (unverified ? 'Auto, check this' : 'Auto') : 'Manual';
    const tagTitle = unverified ? ' title="Made by an old version that could save today\'s values under an earlier date. If these figures look wrong, delete the row."' : '';
    const delBtn = s.source !== 'historical'
      ? `<button class="btn icon bin" onclick="deleteSnapshot('${s.date}')" title="Delete this snapshot" aria-label="Delete this snapshot"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"/></svg></button>` : '';
    return `<tr>
      <td>${fmtDay(s.date)}<span class="snap-tag${unverified ? ' warn' : ''}"${tagTitle}>${tag}</span></td>
      <td class="mono r">${fmtMoneyLoc(inv, 2)}</td>
      <td class="mono r">${fmtMoneyLoc(val, 2)}</td>
      <td class="r"><span class="gain ${cls}">${p >= 0 ? '+' : ''}${fmtMoneyLoc(p, 2)}</span></td>
      <td class="r"><span class="gain ${cls}">${p >= 0 ? '+' : ''}${roi}%</span></td>
      <td><div class="action-btns">${delBtn}</div></td>
    </tr>`;
  }).join('');
  foldRows('snapshotTable', 'snapshots');
}

// ========================
// PLAY SKINS
// ========================
const SKINS_KEY = 'cs2vault_skins';
function loadSkins() { try { return JSON.parse(window._store[SKINS_KEY]) || null; } catch { return null; } }
function saveSkins(d) { window._storeSet(SKINS_KEY, JSON.stringify(d)); }

// NOTE: skins is initialised in initApp() after initStore() completes,
// so window._store is populated before we read from it.
let skins = [];

function renderSkins() {
  const tbody = document.getElementById('skinsBody');
  if (!tbody) return;
  document.getElementById('skinsTable').style.display = skins.length ? '' : 'none';
  document.getElementById('skinsEmpty').style.display = skins.length ? 'none' : 'block';
  tbody.innerHTML = skins.map(item => {
    const p = item.prices || {};
    const best = getBestPrice(item);
    const pnl = best != null ? (best - item.buyPrice) * item.qty : null;
    const pnlPct = (best != null && item.buyPrice > 0) ? ((best - item.buyPrice) / item.buyPrice * 100) : null;
    const pnlHtml = pnl != null
      ? `<div class="gain ${pnl >= 0 ? 'positive' : 'negative'}">${pnl >= 0 ? '+' : ''}${fmtMoneyLoc(pnl, 2)}${pnlPct != null ? `<small>${pnlPct >= 0 ? '+' : ''}${pnlPct.toFixed(1)}%</small>` : ''}</div>`
      : '<span class="price-loading">No price yet</span>';
    const ago = p.fetchedAt ? timeAgo(p.fetchedAt) : 'Never';
    return `<tr data-id="${item.id}">
      <td><div class="item-name">${escHtml(item.name)}${item.marketHash ? '' : '<small class="warn">No market name, so no prices</small>'}${patternHtml(item)}</div></td>
      <td class="mono r">${item.qty.toLocaleString()}</td>
      <td class="mono r">${fmtMoneyLoc(Number(item.buyPrice), 2)}</td>
      <td class="mono r">${fmtMoneyLoc(item.buyPrice * item.qty, 2)}</td>
      ${renderPriceColumns(item, p, ago)}
      <td class="r">${pnlHtml}</td>
      <td class="soft">${ago}</td>
      <td><div class="action-btns">
        <button class="btn btn-secondary" onclick="openSellSkinModal('${item.id}')">Sell</button>
        <button class="btn btn-secondary" onclick="openEditSkinModal('${item.id}')">Edit</button>
        <button class="btn btn-secondary icon" onclick="refreshSingleSkin('${item.id}')" title="Refresh this price" aria-label="Refresh this price"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 11a8 8 0 1 0-2.3 6.3"/><path d="M20 5v6h-6"/></svg></button>
        <button class="btn icon bin" onclick="deleteSkin('${item.id}')" title="Delete" aria-label="Delete"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"/></svg></button>
      </div></td>
    </tr>`;
  }).join('');
}

// Atomic merge-back shared by manual + auto skin refreshes:
// re-sync against storage in case a sale removed an item mid-refresh,
// then merge this item's fresh prices back in without resurrecting sold items.
function mergeSkinPrices(skin, prices, deferSave) {
  if (prices) {
    skin.prices = prices;
    recordPrice(skin, skin.prices);
  }
  const _live = loadSkins() || skins;
  if (_live.some(s => s.id === skin.id)) {
    skins = _live.map(s => s.id === skin.id ? { ...s, prices: skin.prices } : s);
    // deferSave: bulk refresh lanes save once at the end instead of per item
    // (every save rewrites the whole store file)
    if (!deferSave) saveSkins(skins);
  } else {
    skins = _live;
  }
  renderSkins();
}

async function refreshSkinPrices() {
  if (_refreshBusy) { toast('A refresh is already running', 'info'); return; }
  const btn = document.getElementById('refreshSkinsBtn');
  const btnHtml = btn.innerHTML;
  const status = document.getElementById('skinsStatus');

  // Staleness skip — same rule as holdings: <30 min old is skipped, unless everything is fresh
  let work = skins.filter(s => !isPriceFresh(s));
  let skippedFresh = skins.length - work.length;
  if (work.length === 0 && skins.length > 0) { work = skins.slice(); skippedFresh = 0; }

  _refreshBusy = true;
  btn.innerHTML = '<span class="loading-spinner"></span> Fetching...';
  btn.disabled = true;

  let res = { updated: 0, failed: 0, noHash: 0 };
  beginPriceLogBatch();
  try {
    res = await runTwoLaneRefresh(work, {
      onProgress: (done, total) => { status.textContent = `Fetching ${done}/${total}...`; },
      onItemDone: (skin, prices) => mergeSkinPrices(skin, prices, true),
    });
  } finally {
    _refreshBusy = false;
    saveSkins(skins);
    flushPriceLogBatch();
    btn.innerHTML = btnHtml;
    btn.disabled = false;
  }
  const skipNote = skippedFresh > 0 ? `, ${skippedFresh} skipped (<30m fresh)` : '';
  status.textContent = `Just refreshed: ${res.updated} updated, ${res.failed + res.noHash} failed${skipNote}`;
  if (res.updated > 0) toast(`Skins updated: ${res.updated}`, 'success');
  updateSales();
}

async function refreshSingleSkin(id) {
  const skin = skins.find(s => s.id === id);
  if (!skin) return;
  const multi = await fetchAllPlatformPrices(skin);
  if (multi) {
    const allLowest = [multi.csfloat?.lowest, multi.steam?.lowest].filter(v => v != null && v > 0);
    const allLastSold = [multi.csfloat?.lastSold, multi.steam?.lastSold].filter(v => v != null && v > 0);
    const allAvg = [multi.csfloat?.avg7d].filter(v => v != null && v > 0);
    skin.prices = {
      lowest: allLowest.length ? Math.min(...allLowest) : null,
      lastSold: allLastSold.length ? Math.min(...allLastSold) : null,
      avg7d: allAvg.length ? allAvg[0] : null,
      source: 'multi',
      platforms: multi,
      fetchedAt: Date.now()
    };
    toast(`Updated: ${skin.name}`, 'success');
    recordPrice(skin, skin.prices);
  } else toast(`Failed: ${skin.name}`, 'error');
  // Re-sync against storage so a skin sold while this single refresh was in
  // flight is not written back. Only persist if the item still exists.
  const _live = loadSkins() || skins;
  if (_live.some(s => s.id === skin.id)) {
    skins = _live.map(s => s.id === skin.id ? { ...s, prices: skin.prices } : s);
    saveSkins(skins);
  } else {
    skins = _live;
  }
  renderSkins();
  updateSales([skin]);
}

function openAddSkinModal() {
  document.getElementById('skinModalTitle').innerHTML = 'Add <span>Play Skin</span>';
  document.getElementById('skinEditId').value = '';
  document.getElementById('skinName').value = '';
  document.getElementById('skinMarketHash').value = '';
  document.getElementById('skinType').value = 'skin';
  document.getElementById('skinQty').value = '1';
  document.getElementById('skinBuyPrice').value = '';
  const scc = document.getElementById('skinBuyCcy');
  if (scc) scc.value = getDisplayCurrency();
  document.getElementById('skinBuyDate').value = todayStr();
  patternForm('skin', null);
  openEntryWindow('skin', false, 'Add to Play Skins');
}

function openEditSkinModal(id) {
  const skin = skins.find(s => s.id === id);
  if (!skin) return;
  document.getElementById('skinModalTitle').innerHTML = 'Edit <span>Play Skin</span>';
  document.getElementById('skinEditId').value = id;
  document.getElementById('skinName').value = skin.name;
  document.getElementById('skinType').value = skin.type || 'skin';
  document.getElementById('skinQty').value = skin.qty;
  const scc2 = document.getElementById('skinBuyCcy');
  if (skin.origCurrency && skin.origCurrency !== 'GBP' && skin.origAmount != null) {
    document.getElementById('skinBuyPrice').value = skin.origAmount;
    if (scc2) scc2.value = skin.origCurrency;
  } else {
    document.getElementById('skinBuyPrice').value = skin.buyPrice;
    if (scc2) scc2.value = 'GBP';
  }
  document.getElementById('skinMarketHash').value = skin.marketHash || '';
  document.getElementById('skinBuyDate').value = skin.buyDate || '';
  patternForm('skin', skin);
  openEntryWindow('skin', true);
}

async function saveSkin() {
  const name = document.getElementById('skinName').value.trim();
  const buyPriceEntered = parseFloat(document.getElementById('skinBuyPrice').value);
  const marketHash = document.getElementById('skinMarketHash').value.trim();
  if (!validQty('skinQty')) return;
  const pattern = readPattern('skin');
  if (pattern === undefined) return;
  if (!name || isNaN(buyPriceEntered) || buyPriceEntered <= 0) { toast('Fill in Name and Buy Price', 'error'); return; }
  const ccy = (document.getElementById('skinBuyCcy') || {}).value || 'GBP';
  const editId = document.getElementById('skinEditId').value;
  const buyDate = document.getElementById('skinBuyDate').value;
  // Same price, currency and date: keep the rate it was bought at, not today's
  const was = skins.find(s => s.id === editId);
  const costSame = was && was.fxRate && (was.origCurrency || 'GBP') === ccy && Number(was.origAmount) === buyPriceEntered && (was.buyDate || '') === buyDate;
  const fx = costSame ? { base: was.buyPrice, fxRate: was.fxRate } : await toBaseGBP(buyPriceEntered, ccy, buyDate || todayStr());
  if (!fx) { toast('FX rate unavailable for ' + ccy + ' — skin not saved', 'error'); return; }
  const obj = {
    name, type: document.getElementById('skinType').value,
    qty: parseInt(document.getElementById('skinQty').value) || 1,
    buyPrice: +fx.base.toFixed(6), origCurrency: ccy, origAmount: buyPriceEntered, fxRate: fx.fxRate,
    buyDate, marketHash, pattern
  };
  let savedId = editId, patternWas = was ? _patternText(was.pattern) : '';
  // Re-read storage to stay safe against a concurrent price refresh.
  const live = loadSkins() || skins;
  if (editId) {
    const before = _logSnapshot(live.find(s => s.id === editId));
    skins = live.map(s => s.id === editId ? { ...s, ...obj } : s);
    const after = _logSnapshot(skins.find(s => s.id === editId));
    const diff = _logDiff(before, after);
    if (diff.length) logActivity('edit', 'skin', after, diff);
  } else {
    const newSkin = { id: uid(), ...obj, prices: null };
    savedId = newSkin.id;
    skins = [...live, newSkin];
    logActivity('add', 'skin', _logSnapshot(newSkin), null);
  }
  saveSkins(skins); renderSkins(); updateStats(); closeModal('skinModal');
  toast(editId ? 'Play skin updated' : 'Play skin added!', 'success');
  if (pattern && marketHash && _patternText(pattern) !== patternWas) refreshSingleSkin(savedId);
}

async function deleteSkin(id) {
  const skin = skins.find(s => s.id === id);
  if (!skin) return;
  if (!(await confirmDialog({ title: 'Delete play skin', ok: 'Delete', danger: true, message: `Delete "${skin.name}" from Play Skins? This does not record a sale.` }))) return;
  const live = loadSkins() || skins;
  const removed = live.find(s => s.id === id);
  skins = live.filter(s => s.id !== id);
  saveSkins(skins); renderSkins(); updateStats();
  if (removed) logActivity('delete', 'skin', _logSnapshot(removed), null);
  toast('Play skin deleted', 'success');
}

function openSellSkinModal(id) {
  const skin = skins.find(s => s.id === id);
  if (!skin) return;
  // Reuse the main sell modal but track that it's a skin sale
  document.getElementById('sellItemId').value = 'skin:' + id;
  resetSellWindow(skin, skin.name + ' (Play Skin)');
  document.getElementById('sellQty').value = skin.qty;
  document.getElementById('sellQty').max = skin.qty;
  document.getElementById('sellPrice').value = getBestPrice(skin) ? (getBestPrice(skin) * _displayRate).toFixed(2) : '';
  document.getElementById('sellDate').value = todayStr();
  document.getElementById('sellTotalReceived').value = '';
  const scEl2 = document.getElementById('sellCcy');
  if (scEl2) scEl2.value = getDisplayCurrency();
  setSellPlatform('csfloat');
  setSellMode('perunit');
  onSellCcyChange();
  openModal('sellModal');
  document.getElementById('sellPrice').select();
}

// Override confirmSell to handle both holdings and skins
const _originalConfirmSell = confirmSell;
let _selling = false;   // a second click while the exchange rate loads must not record the sale twice
confirmSell = async function() {
  if (_selling) return;
  _selling = true;
  try { await _confirmAnySell(); } finally { _selling = false; }
};
async function _confirmAnySell() {
  const rawId = document.getElementById('sellItemId').value;
  if (rawId.startsWith('skin:')) {
    const skinId = rawId.replace('skin:', '');
    const skin = skins.find(s => s.id === skinId);
    if (!skin) return;
    const qty = parseInt(document.getElementById('sellQty').value) || 1;
    const sellPriceEntered = parseFloat(document.getElementById('sellPrice').value);
    if (!sellPriceEntered || sellPriceEntered <= 0) { toast('Enter a sell price or total received', 'error'); return; }
    if (!validQty('sellQty')) return;
    if (qty > skin.qty) { toast(`Only ${skin.qty} in stock`, 'error'); return; }
    const sellNet = sellNetTotal(sellPriceEntered, qty);
    const sellDate = document.getElementById('sellDate').value;
    if (!sellDate) { toast('Enter the date sold', 'error'); return; }
    const fx = await resolveSellFx(sellDate);
    if (!fx) return;
    const sellPrice = +(sellPriceEntered * fx.fxRate).toFixed(6); // base GBP
    const _buyPrice = skin.buyPrice;
    const _gross = sellPrice * qty;
    const _netRealised = sellNet * fx.fxRate;
    const _feeAmount = _gross - _netRealised;
    const feePercent = _currentSellPlatform === 'steam' ? +(_feeAmount / _gross * 100).toFixed(4) : _sellFeePercent;
    tradeHistory.push({ id: uid(), name: skin.name, type: skin.type || 'skin', qty, buyPrice: _buyPrice, acq: [{ qty, unitCost: _buyPrice, date: skin.buyDate || '', own: !skin.buyDate }], sellPrice, sellDate, feePercent, platform: _currentSellPlatform, gross: _gross, feeAmount: _feeAmount, netRealised: _netRealised, origCurrency: fx.ccy, origAmount: sellPriceEntered, fxRate: fx.fxRate, bridge: !!skin.steamFunded });
    saveHistory(tradeHistory);
    // Atomic update: re-read the canonical array from storage, mutate, write back.
    // Prevents a concurrent price-refresh loop from re-persisting a stale array
    // that still contains this just-sold skin.
    const _stored = loadSkins() || skins;
    let _next = _stored.map(s => ({ ...s }));
    const _target = _next.find(s => s.id === skinId);
    if (_target) {
      if (qty >= _target.qty) _next = _next.filter(s => s.id !== skinId);
      else _target.qty -= qty;
    }
    skins = _next;
    saveSkins(skins); renderSkins(); renderHistory(); updateStats(); closeModal('sellModal');
    const net = _netRealised - (_buyPrice * qty);
    toast(`Sold! Net: ${net >= 0 ? '+' : ''}${fmtGBP(net, 2)}`, net >= 0 ? 'success' : 'info');
  } else {
    await _originalConfirmSell();
  }
}
// ========================
let heatmapVisible = false;
let lastPriceSnapshot = {};

function toggleHeatmap() {
  heatmapVisible = !heatmapVisible;
  document.getElementById('heatmapWrap').style.display = heatmapVisible ? 'block' : 'none';
  document.getElementById('heatmapToggleBtn').textContent = heatmapVisible ? 'Hide heatmap' : 'Show heatmap';
  if (heatmapVisible) renderHeatmap();
}

function renderHeatmap() {
  const grid = document.getElementById('heatmapGrid');
  if (!grid) return;
  const items = holdings.filter(h => getBestPrice(h) != null);
  if (!items.length) { grid.innerHTML = '<p style="color:var(--text3);font-size:13px;">Refresh prices to see heatmap</p>'; return; }
  grid.innerHTML = items.map(h => {
    const pct = (getBestPrice(h) - h.buyPrice) / h.buyPrice * 100;
    const cls = pct >= 10 ? 'heat-hot' : pct >= 0 ? 'heat-warm' : pct >= -10 ? 'heat-cold' : 'heat-freeze';
    const col = pct >= 0 ? 'var(--green)' : 'var(--red)';
    const prev = lastPriceSnapshot[h.id];
    const cur = getBestPrice(h);
    let deltaHtml = '';
    if (prev != null && cur != null) {
      const d = ((cur - prev) / prev * 100);
      if (Math.abs(d) > 0.1) deltaHtml = `<span class="price-delta ${d>0?'up':'down'}">${d>0?'▲':'▼'}${Math.abs(d).toFixed(1)}%</span>`;
    }
    return `<div class="heat-card ${cls}" title="${escHtml(h.name)}">
      <div class="heat-name">${escHtml(h.name.slice(0,22))}</div>
      <div class="heat-pct" style="color:${col}">${pct>=0?'+':''}${pct.toFixed(1)}% ${deltaHtml}</div>
      <div class="heat-sub">${fmtMoney(getBestPrice(h), 2)} · qty ${h.qty}</div>
    </div>`;
  }).join('');
}

function captureHeatmapSnapshot() {
  holdings.forEach(h => { const p = getBestPrice(h); if (p != null) lastPriceSnapshot[h.id] = p; });
}

// ========================
// BULK SELL CALCULATOR
// ========================
function openBulkSellModal() {
  const tbody = document.getElementById('bulkSellBody');
  tbody.innerHTML = holdings.map(h => {
    const suggest = getBestPrice(h) ? getBestPrice(h).toFixed(2) : '';
    return `<tr>
      <td><input type="checkbox" class="bulk-sel" data-id="${h.id}" onchange="calcBulkSell()"></td>
      <td>${escHtml(h.name)}</td>
      <td class="r">${h.qty.toLocaleString()}</td>
      <td class="r"><input type="number" class="bulk-item-price" data-id="${h.id}" data-buy="${h.buyPrice}" data-qty="${h.qty}" step="0.01" value="${suggest}" style="width:110px;" oninput="calcBulkSell()"></td>
      <td class="r bulk-item-net">—</td>
    </tr>`;
  }).join('');
  calcBulkSell();
  openModal('bulkSellModal');
}

function bulkSelectAll(checked) {
  document.querySelectorAll('.bulk-sel').forEach(cb => { cb.checked = checked; });
  calcBulkSell();
}

function calcBulkSell() {
  const defaultPrice = parseFloat(document.getElementById('bulkSellPrice').value) || 0;
  const typedFee = parseFloat(document.getElementById('bulkFee').value);
  const feeP = typedFee >= 0 && typedFee < 100 ? typedFee : 2;
  let gross = 0, fees = 0, net = 0;
  document.querySelectorAll('.bulk-sel').forEach(cb => {
    const row = cb.closest('tr');
    const priceInput = row.querySelector('.bulk-item-price');
    const netCell = row.querySelector('.bulk-item-net');
    const buy = parseFloat(priceInput.dataset.buy);
    const qty = parseInt(priceInput.dataset.qty);
    const sellP = parseFloat(priceInput.value) || defaultPrice;
    if (cb.checked && sellP > 0) {
      const g = sellP * qty, f = g * (feeP/100), n = g - f - (buy * qty);
      gross += g; fees += f; net += n;
      netCell.textContent = (n >= 0 ? '+' : '') + fmtGBPLoc(n, 2);
      netCell.style.color = n >= 0 ? 'var(--green)' : 'var(--red)';
    } else { netCell.textContent = '—'; netCell.style.color = ''; }
  });
  document.getElementById('bulkGross').textContent = fmtGBPLoc(gross, 2);
  document.getElementById('bulkFees').textContent = fmtGBPLoc(fees, 2);
  document.getElementById('bulkReceive').textContent = fmtGBPLoc(gross - fees, 2);
  const netEl = document.getElementById('bulkNet');
  netEl.textContent = (net >= 0 ? '+' : '') + fmtGBPLoc(net, 2);
  netEl.style.color = net >= 0 ? 'var(--green)' : 'var(--red)';
}

// ========================
// MONTHLY P&L EXPORT
// ========================
function getMonthlyData() {
  const monthly = {};
  tradeHistory.forEach(t => {
    const m = t.sellDate ? t.sellDate.slice(0,7) : 'Unknown';
    if (!monthly[m]) monthly[m] = { profit:0, revenue:0, fees:0, trades:0 };
    const gross = t.sellPrice * t.qty, fee = tradeFee(t);
    monthly[m].revenue += gross;
    monthly[m].fees += fee;
    monthly[m].profit += gross - fee - (t.buyPrice * t.qty);
    monthly[m].trades++;
  });
  return monthly;
}

async function exportMonthlyCSV() {
  const monthly = getMonthlyData();
  const rows = [['Month','Trades','Gross Revenue','Fees','Net Profit']];
  Object.entries(monthly).sort((a,b)=>b[0].localeCompare(a[0])).forEach(([m,d]) => {
    rows.push([m, d.trades, d.revenue.toFixed(2), d.fees.toFixed(2), d.profit.toFixed(2)]);
  });
  const csv = rows.map(r => r.join(',')).join('\n');
  const result = await window.cs2vault.exportSave('cs2vault-monthly-pnl.csv', csv);
  if (result.saved) toast(`Saved to ${result.filePath}`, 'success');
}

function exportMonthlyPDF() {
  const monthly = getMonthlyData();
  let totalProfit = 0, totalTrades = 0;
  Object.values(monthly).forEach(d => { totalProfit += d.profit; totalTrades += d.trades; });
  const rows = Object.entries(monthly).sort((a,b)=>b[0].localeCompare(a[0])).map(([m,d]) =>
    `<tr><td>${m}</td><td>${d.trades}</td><td>${fmtGBP(d.revenue, 2)}</td><td>${fmtGBP(d.fees, 2)}</td><td style="color:${d.profit>=0?'#22c55e':'#ef4444'};font-weight:700;">${d.profit>=0?'+':''}${fmtGBP(d.profit, 2)}</td></tr>`
  ).join('');
  const html = `<!DOCTYPE html><html><head><style>body{font-family:Arial,sans-serif;padding:30px;color:#1a202c;}h1{color:#f97316;margin-bottom:4px;}h2{color:#64748b;font-size:14px;font-weight:normal;margin-bottom:24px;}table{width:100%;border-collapse:collapse;}th{background:#f1f5f9;padding:10px 14px;text-align:left;font-size:12px;letter-spacing:1px;text-transform:uppercase;color:#64748b;}td{padding:10px 14px;border-bottom:1px solid #e2e8f0;font-size:13px;}.total{font-weight:700;background:#f8fafc;}.summary{display:flex;gap:24px;margin-bottom:28px;}.sum-card{background:#f8fafc;border-radius:8px;padding:14px 20px;flex:1;}.sum-label{font-size:11px;color:#64748b;text-transform:uppercase;letter-spacing:1px;margin-bottom:6px;}.sum-val{font-size:22px;font-weight:700;color:#1a202c;}</style></head><body>
  <h1>CS2 VAULT — Monthly P&L Report</h1>
  <h2>Generated: ${new Date().toLocaleDateString('en-GB',{day:'numeric',month:'long',year:'numeric'})}</h2>
  <div class="summary">
    <div class="sum-card"><div class="sum-label">Total Trades</div><div class="sum-val">${totalTrades}</div></div>
    <div class="sum-card"><div class="sum-label">Total Realised Profit</div><div class="sum-val" style="color:${totalProfit>=0?'#22c55e':'#ef4444'}">${totalProfit>=0?'+':''}${fmtGBP(totalProfit, 2)}</div></div>
  </div>
  <table><thead><tr><th>Month</th><th>Trades</th><th>Gross Revenue</th><th>Fees</th><th>Net Profit</th></tr></thead><tbody>${rows}</tbody></table>
  </body></html>`;
  // Printed from a hidden frame. The app blocks new windows, so window.open can't be used.
  const frame = document.createElement('iframe');
  frame.style.cssText = 'position:fixed;width:0;height:0;border:0;';
  frame.srcdoc = html;
  frame.onload = () => {
    frame.contentWindow.onafterprint = () => setTimeout(() => frame.remove(), 500);
    frame.contentWindow.print();
  };
  document.body.appendChild(frame);
}

// ========================
// TABS, FILTER, SORT, EXPORT
// ========================

// ---- Case data table (on Analytics; was the Case Intel tab until v3.22.0) ----
// Drop-pool status per case (v2.8.0) — hardcoded, verified June 2026.
// Valve removed the Rare Drop Pool entirely on 17 Dec 2025: every former
// rare-pool case no longer drops AT ALL — supply is permanently capped.
// 'armory' = still purchasable in-game via Armory Stars (supply still growing).
// 'rare' kept as a supported status in case Valve ever reinstates the pool.
const CASE_DATA = {
  'Clutch Case':               { released:'2018-02-15', discontinued:'2018-11-08', pool:'discontinued' },
  'Prisma Case':               { released:'2019-03-14', discontinued:'2019-11-18', pool:'discontinued' },
  'Prisma 2 Case':             { released:'2020-03-31', discontinued:'2020-09-23', pool:'discontinued' },
  'Snakebite Case':            { released:'2021-05-03', discontinued:'2022-07-01', pool:'discontinued' },
  'Horizon Case':              { released:'2018-11-08', discontinued:'2019-03-14', pool:'discontinued' },
  'Danger Zone Case':          { released:'2018-12-06', discontinued:'2019-03-14', pool:'discontinued' },
  'Revolver Case':             { released:'2015-12-08', discontinued:'2016-06-15', pool:'discontinued' },
  'Fracture Case':             { released:'2020-08-06', discontinued:'2021-05-03', pool:'discontinued' },
  'Falchion Case':             { released:'2015-05-26', discontinued:'2015-09-17', pool:'discontinued' },
  // Recoil was in the ACTIVE drop pool until the Dead Hand Terminal release —
  // date corrected from 2023-10-10 (sourced: 12 Mar 2026 patch discontinued it)
  'Recoil Case':               { released:'2022-07-01', discontinued:'2026-03-12', pool:'discontinued' },
  // Fever is Armory purchase-only — never in the weekly drop pool, but still
  // actively SOLD in-game, so supply is still growing
  'Fever Case':                { released:'2025-01-21', discontinued:null, pool:'armory' },
  // Anubis package no longer purchasable in-game (per Rudi, June 2026) —
  // exact removal date unverified, so Disc. Age scores neutral for it
  'Anubis Collection Package': { released:'2022-11-18', discontinued:null, pool:'discontinued' },
  'CS:GO Weapon Case':         { released:'2013-08-14', discontinued:'2013-11-27', pool:'discontinued' },
};

const DROP_POOL_META = {
  active:       { label:'Still dropping',   color:'var(--accent)', border:'var(--accent)', title:'In the current weekly care package pool — new supply entering constantly' },
  rare:         { label:'Rare drop',        color:'var(--blue)',   border:'var(--blue)',   title:'Rare drop pool — trickle of new supply (~1% of active rates)' },
  armory:       { label:'Sold in the Armory', color:'var(--orange)', border:'var(--orange)', title:'Purchasable in-game via Armory Stars — supply still growing' },
  discontinued: { label:'Stopped',          color:'var(--text2)',  border:'var(--border2)', title:'No longer drops or sells in-game — supply permanently capped (Valve removed the entire rare pool 17 Dec 2025)' },
};

function casePool(meta) {
  return meta.pool || (meta.discontinued ? 'discontinued' : 'active');
}

function getMonthsDiscontinued(discontinuedStr) {
  if (!discontinuedStr) return 0;
  const disc = new Date(discontinuedStr);
  const now = new Date();
  return Math.max(0, (now.getFullYear() - disc.getFullYear()) * 12 + (now.getMonth() - disc.getMonth()));
}

// Steam's market search. The old /market/search/render/ address was removed when
// Steam rebuilt the market in Nov 2026. This one returns one result per skin
// (all wears together); cases, stickers and agents are still exact items.
// Returns { status, results }, with results null when the search failed.
async function steamSearchRequest(query, count) {
  const url = 'https://steamcommunity.com/market/actions?q=Search&qp=' + encodeURIComponent(JSON.stringify([{
    appid: 730, strQuery: query, filters: {}, accessoryFilters: {}, price: { eCurrency: 2 }, start: 0, count: count
  }]));
  try {
    // Steam is reported to refuse this address when asked for compressed replies
    const res = await window.cs2vault.fetch(url, { 'x-valve-request-type': 'queryAction', 'Accept': 'application/json', 'Accept-Encoding': 'identity' });
    if (res.status !== 200) { console.warn('[SteamSearch] HTTP ' + res.status + ' for ' + query); return { status: res.status, results: null }; }
    const data = JSON.parse(res.body).data;
    return { status: 200, results: data && Array.isArray(data.results) ? data.results : null };
  } catch(e) {
    console.warn('[SteamSearch] Failed for ' + query + ':', e.message);
    return { status: 0, results: null };
  }
}

// Steam's data for one market item, from the addresses its own item pages use since the
// Nov 2026 rebuild. Returns { status, data }, with data null if Steam didn't answer.
async function steamItemData(path, marketHash) {
  const url = 'https://steamcommunity.com/market/' + path + '&qp=' + encodeURIComponent(JSON.stringify([730, marketHash]));
  try {
    const res = await window.cs2vault.fetch(url, { 'Accept': 'application/json', 'Accept-Encoding': 'identity' });
    if (res.status !== 200) { console.warn('[SteamItem] HTTP ' + res.status + ' for ' + marketHash); return { status: res.status, data: null }; }
    return { status: 200, data: JSON.parse(res.body).data || null };
  } catch (e) {
    console.warn('[SteamItem] Failed for ' + marketHash + ':', e.message);
    return { status: 0, data: null };
  }
}

// ============ STEAM MARKET AUTOCOMPLETE (v2.6.0) ============
// Search-as-you-type on the Item Name / Market Hash fields in the add/edit
// modals. Searches item-list.js, then steamSearchRequest(), shows a dropdown of real
// market items, asks which wear for skins, and auto-fills the exact
// market_hash_name + name + inferred type on selection.

const steamAcCache = {};   // lowercased query -> results array (session cache)
let steamAcSeq = 0;        // request token to discard stale responses

// Returns an array of results, or { error } when Steam didn't answer properly
// Searches the built-in list first; Steam is only asked when nothing there matches
// (a new release), because it refuses this app's searches with a 429.
async function steamMarketSearch(query) {
  const local = searchItemList(query, 40);
  if (local.length) {
    return local.map(function(it) {
      const versions = it.type ? [] : skinVariants(it.hash, it.hash);
      const only = versions.length === 1 ? versions[0].hash : it.hash;
      return { hash: only, label: only, variants: versions.length > 1 ? versions : [], price: '', icon: null, steamType: it.type };
    });
  }
  const key = query.toLowerCase();
  if (steamAcCache[key]) return steamAcCache[key];
  const res = await steamSearchRequest(query, 10);
  if (!res.results) {
    return { error: res.status === 429 ? 'Not in the built-in list, and Steam is limiting searches' : 'Not in the built-in list, and Steam search didn\'t respond' };
  }
  const items = res.results.map(function(r) {
    const ad = r.asset_description || {};
    const hash = r.strHash || ad.market_hash_name || '';
    const group = ad.market_bucket_group_name || hash;
    const variants = skinVariants(group, hash);
    const price = r.cSellOrders ? (r.strMinSellSubtotal || '') : '';
    return {
      hash: hash,
      label: variants.length > 1 ? group : hash,
      variants: variants,
      price: price && variants.length > 1 ? 'from ' + price : price,
      icon: ad.icon_url ? ('https://community.fastly.steamstatic.com/economy/image/' + ad.icon_url + '/64fx48f') : null,
      steamType: ad.type || ''
    };
  }).filter(function(it) { return it.hash; });
  steamAcCache[key] = items;
  return items;
}

// Map a Steam result to the modal's type dropdown.
// mode 'holding' -> skin|case|sticker|armory|knife ; mode 'playskin' -> skin|knife|agent
function inferTypeFromSteamResult(item, mode) {
  const t = (item.steamType || '').toLowerCase();
  const h = (item.hash || '').toLowerCase();
  if (t.indexOf('knife') !== -1 || t.indexOf('gloves') !== -1 || h.indexOf('\u2605') !== -1) return 'knife';
  if (t.indexOf('agent') !== -1) return mode === 'playskin' ? 'agent' : 'skin';
  if (mode === 'playskin') return 'skin';
  if (t.indexOf('sticker') !== -1 || h.indexOf('sticker') !== -1 || h.indexOf('capsule') !== -1) return 'sticker';
  if (t.indexOf('container') !== -1 || h.indexOf(' case') !== -1 || h.indexOf('package') !== -1) return 'case';
  if (t.indexOf('charm') !== -1 || t.indexOf('patch') !== -1 || t.indexOf('collectible') !== -1) return 'armory';
  return 'skin';
}

// Attach autocomplete behaviour to one text input.
// opts: { nameInputId, hashInputId, typeSelectId, mode }
function attachSteamAutocomplete(inputId, opts) {
  const input = document.getElementById(inputId);
  if (!input || input._steamAc) return;
  input._steamAc = true;
  input.setAttribute('autocomplete', 'off');

  const row = input.parentNode;          // .form-row
  row.style.position = 'relative';
  const dd = document.createElement('div');
  dd.className = 'steam-ac-dd';
  row.appendChild(dd);

  let results = [];
  let heading = '';
  let activeIdx = -1;
  let debounceTimer = null;

  function hide() { dd.classList.remove('open'); dd.innerHTML = ''; activeIdx = -1; }

  function applySelection(item) {
    // A skin covers several wears: list them and wait for a second pick
    if (item.variants && item.variants.length > 1) {
      heading = item.label + ': pick the version';
      results = item.variants.map(function(v) { return { hash: v.hash, label: v.label, price: '', icon: item.icon, steamType: item.steamType }; });
      activeIdx = -1;
      render();
      dd.scrollTop = 0;
      return;
    }
    const nameEl = document.getElementById(opts.nameInputId);
    const hashEl = document.getElementById(opts.hashInputId);
    const typeEl = document.getElementById(opts.typeSelectId);
    if (hashEl) hashEl.value = item.hash;
    if (nameEl) nameEl.value = item.hash;
    if (typeEl) {
      const inferred = inferTypeFromSteamResult(item, opts.mode);
      for (let i = 0; i < typeEl.options.length; i++) {
        if (typeEl.options[i].value === inferred) { typeEl.value = inferred; break; }
      }
    }
    if (opts.onSelect) opts.onSelect(item);
    hide();
  }

  function showNote(text) {
    const note = document.createElement('div');
    note.className = 'steam-ac-empty';
    note.textContent = text;
    dd.appendChild(note);
    dd.classList.add('open');
  }

  function render() {
    dd.innerHTML = '';
    if (!results.length) { showNote('No Steam market matches'); return; }
    if (heading) showNote(heading);
    results.forEach(function(item, idx) {
      const rowEl = document.createElement('div');
      rowEl.className = 'steam-ac-item' + (idx === activeIdx ? ' active' : '');
      if (item.icon) {
        const img = document.createElement('img');
        img.src = item.icon;
        img.loading = 'lazy';
        rowEl.appendChild(img);
      }
      const nm = document.createElement('div');
      nm.className = 'steam-ac-name';
      nm.textContent = item.label;
      nm.title = item.label;
      rowEl.appendChild(nm);
      const meta = document.createElement('div');
      meta.className = 'steam-ac-meta';
      meta.textContent = item.price ? item.price : '';
      rowEl.appendChild(meta);
      // mousedown (not click) so it fires before the input's blur hides the dropdown
      rowEl.addEventListener('mousedown', function(e) { e.preventDefault(); applySelection(item); });
      dd.appendChild(rowEl);
      if (idx === activeIdx) rowEl.scrollIntoView({ block: 'nearest' });
    });
    dd.classList.add('open');
  }

  input.addEventListener('input', function() {
    const q = input.value.trim();
    if (debounceTimer) clearTimeout(debounceTimer);
    if (q.length < 3) { hide(); return; }
    debounceTimer = setTimeout(async function() {
      const mySeq = ++steamAcSeq;
      const found = await steamMarketSearch(q);
      if (mySeq !== steamAcSeq) return;                 // stale response
      if (document.activeElement !== input) return;     // user moved on
      heading = '';
      if (found.error) { results = []; dd.innerHTML = ''; showNote(found.error); return; }
      results = found;
      activeIdx = -1;
      render();
    }, searchItemList(q, 1).length ? 60 : 900);
  });

  input.addEventListener('keydown', function(e) {
    if (!dd.classList.contains('open')) return;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      activeIdx = Math.min(activeIdx + 1, results.length - 1);
      render();
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      activeIdx = Math.max(activeIdx - 1, 0);
      render();
    } else if (e.key === 'Enter') {
      if (activeIdx >= 0 && results[activeIdx]) { e.preventDefault(); applySelection(results[activeIdx]); }
    } else if (e.key === 'Escape') {
      e.stopPropagation();
      hide();
    }
  });

  input.addEventListener('blur', function() { setTimeout(hide, 150); });
}

function initSteamAutocomplete() {
  const onPicked = function(prefix) { return function(item) { setEntryThumb(prefix, item.icon); updateEntryLink(prefix); }; };
  // Holdings add/edit modal — both the name and hash fields search
  attachSteamAutocomplete('itemName',       { nameInputId: 'itemName', hashInputId: 'itemMarketHash', typeSelectId: 'itemType', mode: 'holding', onSelect: onPicked('item') });
  attachSteamAutocomplete('itemMarketHash', { nameInputId: 'itemName', hashInputId: 'itemMarketHash', typeSelectId: 'itemType', mode: 'holding', onSelect: onPicked('item') });
  attachSteamAutocomplete('orderName', { nameInputId: 'orderName', hashInputId: 'orderMarketHash', typeSelectId: 'orderType', mode: 'holding', onSelect: onPicked('order') });
  // Price alerts
  attachSteamAutocomplete('alertName', { nameInputId: 'alertName', hashInputId: 'alertHash' });
  // Play skin modal
  attachSteamAutocomplete('skinName',       { nameInputId: 'skinName', hashInputId: 'skinMarketHash', typeSelectId: 'skinType', mode: 'playskin', onSelect: onPicked('skin') });
  attachSteamAutocomplete('skinMarketHash', { nameInputId: 'skinName', hashInputId: 'skinMarketHash', typeSelectId: 'skinType', mode: 'playskin', onSelect: onPicked('skin') });
}

// Daily Steam prices for the cases held: { marketHash: { at, days: [['2026-12-31', 0.37, 41250], ...] } }.
// Each day is [date, price, how many sold]. In whatever currency Steam used, because only
// percentages are taken from the prices.
// RULE: for this table only. The other charts and all values use the app's own prices.
const CASE_HISTORY_KEY = 'cs2vault_case_history';
const CASE_DATA_TTL_MS = 6 * 3600000;
const CASE_HISTORY_DAYS = 100;
function loadCaseHistory() { try { return JSON.parse(window._store[CASE_HISTORY_KEY]) || {}; } catch { return {}; } }

// Steam sends one price a day, then hourly ones for the last month. Make them all daily,
// weighted by how many were sold, so a quiet hour can't set the 90-day low.
function dailyCasePrices(prices, now) {
  const byDay = new Map();
  (prices || []).forEach(p => {
    const n = Number(p.purchases) || 0, v = Number(p.price_median);
    if (!(v > 0) || !(n > 0) || p.time * 1000 < now - CASE_HISTORY_DAYS * 86400000) return;
    const day = new Date(p.time * 1000).toISOString().slice(0, 10);
    const d = byDay.get(day) || { sum: 0, n: 0 };
    d.sum += v * n; d.n += n;
    byDay.set(day, d);
  });
  return [...byDay].sort((a, b) => a[0] < b[0] ? -1 : 1).map(([day, d]) => [day, +(d.sum / d.n).toFixed(5), d.n]);
}

// Past prices and listing counts from Steam. Runs by itself with auto-refresh (auto = true:
// only what is over 6 hours old, no messages) and from the button on Analytics.
let _caseFetching = false;
async function updateCaseData(auto) {
  if (_caseFetching) return;
  const seen = loadCaseHistory();
  const hashes = [...new Set(holdings.filter(h => h.type === 'case' && h.marketHash).map(h => h.marketHash))]
    .filter(k => !auto || !seen[k] || Date.now() - seen[k].at > CASE_DATA_TTL_MS);
  if (!hashes.length) return;
  _caseFetching = true;
  const btn = document.getElementById('caseDataBtn');
  btn.disabled = true;
  let got = 0, blocked = false;
  try {
    for (let i = 0; i < hashes.length && !blocked; i++) {
      btn.innerHTML = '<span class="loading-spinner"></span> ' + (i + 1) + '/' + hashes.length;
      const past = await steamItemData('actions?q=QueryPriceHistory', hashes[i]);
      const days = past.data ? dailyCasePrices(past.data.prices, Date.now()) : [];
      if (days.length) {
        got++;
        const all = loadCaseHistory();
        all[hashes[i]] = { at: Date.now(), days };
        window._storeSet(CASE_HISTORY_KEY, JSON.stringify(all));
      }
      await sleep(1500);   // go easy on Steam
      const book = past.status === 429 ? past : await steamItemData('orderbook?q=Load', hashes[i]);
      const count = book.data && book.data.data ? book.data.data.cSellOrders : null;
      if (count != null) recordCaseSupplySnapshot(hashes[i], count);
      blocked = past.status === 429 || book.status === 429;   // Steam says slow down: leave the rest for later
      renderCaseTable();
      if (i < hashes.length - 1 && !blocked) await sleep(1500);
    }
  } finally {
    _caseFetching = false;
    btn.disabled = false;
    btn.textContent = 'Update from Steam';
  }
  if (auto) return;
  if (got === hashes.length) toast('Case data updated', 'success');
  else if (got) toast('Updated ' + got + ' of ' + hashes.length + ' cases. Try the rest in a few minutes', 'info');
  else toast('Steam didn\u2019t answer. Try again in a few minutes', 'error');
}

// One row of figures per case held. A null means there isn't enough history yet.
function caseRow(c, history) {
  const price = getBestPrice(c);
  const saved = history[c.marketHash];
  // Steam's own prices, or this app's if Steam's are missing or over 3 days old.
  // Now and then always come from the same source, or the change would be wrong.
  const steam = !!saved && saved.days.length > 1 && Date.now() - Date.parse(saved.days[saved.days.length - 1][0]) < 3 * 86400000;
  const series = steam ? saved.days.map(d => ({ ts: Date.parse(d[0]), p: d[1] }))
    : getPriceHistory(c.id, 90).filter(e => e.best > 0).map(e => ({ ts: e.ts, p: e.best }));
  const now = series.length ? series[series.length - 1] : null;
  const change = days => {
    // The price nearest to that many days ago, as long as it is close to it
    const target = now ? now.ts - days * 86400000 : 0;
    const then = series.reduce((b, e) => !b || Math.abs(e.ts - target) < Math.abs(b.ts - target) ? e : b, null);
    return then && Math.abs(then.ts - target) <= days * 0.25 * 86400000 ? (now.p - then.p) / then.p * 100 : null;
  };
  const recent = now ? series.filter(e => e.ts >= now.ts - 90 * 86400000) : [];
  const low = recent.length >= 3 && now.ts - recent[0].ts >= 14 * 86400000 ? Math.min(...recent.map(e => e.p)) : null;
  const snaps = (loadCaseSupply()[c.marketHash] || []).slice().sort((a, b) => a.ts - b.ts);
  const last = snaps[snaps.length - 1] || null;
  // Compared with a week before, or the oldest count that is at least a day older
  const older = last ? snaps.filter(e => e.ts < last.ts - 86400000) : [];
  const prev = older.filter(e => e.ts <= last.ts - 7 * 86400000).pop() || older[0] || null;
  const meta = CASE_DATA[c.name] || null;
  return { c, price, steam, d7: change(7), d30: change(30), aboveLow: low ? (now.p / low - 1) * 100 : null,
    listings: last, prev, listingsPct: prev && prev.count > 0 ? (last.count - prev.count) / prev.count * 100 : null,
    pool: meta ? casePool(meta) : null, months: meta ? getMonthsDiscontinued(meta.discontinued) : 0 };
}

function renderCaseTable() {
  const body = document.getElementById('caseTableBody');
  if (!body) return;
  const history = loadCaseHistory();
  const rows = holdings.filter(h => h.type === 'case').map(c => caseRow(c, history)).sort((a, b) => (b.price || 0) * b.c.qty - (a.price || 0) * a.c.qty);
  document.getElementById('secCases').style.display = rows.length ? '' : 'none';
  document.getElementById('caseTableWrap').style.display = rows.length ? '' : 'none';
  document.getElementById('caseJump').style.display = rows.length ? '' : 'none';
  const wait = why => '<span class="soft" title="' + why + '">Not enough yet</span>';
  const pct = (v, why) => v == null ? wait(why) : '<span class="' + (v >= 0 ? 'positive' : 'negative') + '">' + (v >= 0 ? '+' : '') + v.toFixed(1) + '%</span>';
  document.getElementById('caseSource').textContent = !rows.some(r => r.steam) ? 'Price changes use the prices this app has saved. Click Update from Steam for the full history.'
    : 'Price changes come from Steam\u2019s sale prices' + (rows.every(r => r.steam) ? '.' : ', or this app\u2019s saved prices where Steam\u2019s are missing.');
  const day = ts => fmtDay(localDateStr(new Date(ts)));
  body.innerHTML = rows.map(r => {
    const drops = !r.pool ? '<span class="soft">Not known</span>'
      : r.pool === 'discontinued' && r.months ? r.months + ' months ago'
      : '<span title="' + DROP_POOL_META[r.pool].title + '">' + (r.pool === 'discontinued' ? 'Yes, date not known' : DROP_POOL_META[r.pool].label) + '</span>';
    // Fewer for sale is good news if you hold it, so a fall is green
    const change = r.listingsPct != null
      ? '<span class="' + (r.listingsPct <= 0 ? 'positive' : 'negative') + '">' + (r.listingsPct > 0 ? '+' : '') + r.listingsPct.toFixed(1) + '%</span><small>since ' + day(r.prev.ts) + '</small>'
      : wait(r.listings ? 'Shows from the next count, a day or more after the first' : 'Click Update from Steam');
    return '<tr>' +
      '<td><div class="item-name">' + escHtml(r.c.name) + '</div></td>' +
      '<td class="mono r">' + r.c.qty.toLocaleString() + '</td>' +
      '<td class="mono r">' + (r.price ? fmtMoneyLoc(r.price, 2) : '—') + '</td>' +
      '<td class="r">' + pct(r.d7, 'Needs about a week of saved prices') + '</td>' +
      '<td class="r">' + pct(r.d30, 'Needs about a month of saved prices') + '</td>' +
      '<td class="r">' + (r.aboveLow == null ? wait('Needs 3 saved prices over 2 weeks') : r.aboveLow < 0.05 ? 'At its low' : '+' + r.aboveLow.toFixed(1) + '%') + '</td>' +
      '<td class="r case-n">' + (r.listings ? r.listings.count.toLocaleString() + '<small>' + day(r.listings.ts) + '</small>' : '—') + '</td>' +
      '<td class="r case-n">' + change + '</td>' +
      '<td class="r">' + drops + '</td>' +
    '</tr>';
  }).join('');
}

// ================================================================
// PRICE ALERTS ENGINE
// ================================================================
const ALERTS_KEY = 'cs2vault_alerts';
function loadAlerts() { try { return JSON.parse(window._store[ALERTS_KEY]) || []; } catch { return []; } }
function saveAlerts(d) { window._storeSet(ALERTS_KEY, JSON.stringify(d)); }

function openAddAlertModal() {
  const sel = document.getElementById('alertItemSel');
  if (sel) sel.innerHTML = '<option value="">Choose an item</option>' +
    holdings.map(h => `<option value="${h.id}">${escHtml(h.name)}</option>`).join('');
  ['alertName','alertHash','alertNote'].forEach(id => { const el = document.getElementById(id); if(el) el.value=''; });
  const t = document.getElementById('alertTarget'); if(t) t.value='';
  const d = document.getElementById('alertDir'); if(d) d.value='below';
  openModal('addAlertModal');
}

function prefillAlert(id) {
  const item = holdings.find(h => h.id === id);
  if (!item) return;
  const n = document.getElementById('alertName'); if(n) n.value = item.name;
  const h = document.getElementById('alertHash'); if(h) h.value = item.marketHash || item.name;
  if (item.prices) {
    const p = item.prices.lowest || item.prices.lastSold || item.prices.avg7d;
    const t = document.getElementById('alertTarget'); if(t && p) t.value = p.toFixed(3);
  }
}

function saveAlert() {
  const name   = (document.getElementById('alertName')?.value || '').trim();
  const hash   = (document.getElementById('alertHash')?.value || '').trim();
  const target = parseFloat(document.getElementById('alertTarget')?.value);
  const dir    = document.getElementById('alertDir')?.value || 'below';
  const note   = (document.getElementById('alertNote')?.value || '').trim();
  if (!name) { toast('Enter item name', 'error'); return; }
  if (isNaN(target) || target <= 0) { toast('Enter a valid target price', 'error'); return; }
  const alerts = loadAlerts();
  alerts.push({ id:'al'+Date.now(), name, marketHash:hash, targetPrice:target, direction:dir, note,
    currentPrice:null, triggered:false, triggeredAt:null, lastChecked:null, createdAt:new Date().toISOString() });
  saveAlerts(alerts);
  closeModal('addAlertModal');
  renderAlerts();
  toast('Alert saved!', 'success');
}

function deleteAlert(id) { saveAlerts(loadAlerts().filter(a => a.id !== id)); renderAlerts(); }

function clearTriggeredAlerts() {
  saveAlerts(loadAlerts().map(a => ({ ...a, triggered:false, triggeredAt:null })));
  renderAlerts();
  toast('Triggered alerts cleared', 'info');
}

function checkAlertsAgainstHoldings() {
  const alerts = loadAlerts();
  if (!alerts.length) return;
  let hits = 0;
  alerts.forEach(a => {
    const h = holdings.find(h => (a.marketHash && h.marketHash === a.marketHash) || h.name === a.name);
    if (!h?.prices) return;
    const price = getBestPrice(h);
    if (!price) return;
    a.currentPrice = price;
    a.lastChecked  = new Date().toISOString();
    const was = a.triggered;
    a.triggered = (a.direction === 'below' && price <= a.targetPrice) ||
                  (a.direction === 'above' && price >= a.targetPrice);
    if (a.triggered && !was) { a.triggeredAt = new Date().toISOString(); hits++; }
  });
  saveAlerts(alerts);
  if (hits > 0) toast(`${hits} price alert${hits>1?'s':''} triggered!`, 'success');
  if (hits > 0) window.cs2vault.notify('CS2 Vault — Price Alert', `${hits} price target${hits>1?'s':''} hit! Open the app to review.`);
  if (document.getElementById('tab-selling')?.classList.contains('active')) renderAlerts();
}

async function refreshAlertPrices() {
  const alerts = loadAlerts();
  if (!alerts.length) { toast('No alerts to check', 'info'); return; }
  const btn = document.getElementById('alertRefreshBtn');
  const status = document.getElementById('alertsCheckedAt');
  if (btn) btn.disabled = true;
  let hits = 0, checked = 0;
  const work = alerts.filter(a => a.marketHash);
  await runPool(work, CSFLOAT_CONCURRENCY, async (a) => {
    const prices = await fetchCSFloatPrices(a.marketHash, a.name);
    checked++;
    if (status) status.textContent = `Checking ${checked}/${work.length}…`;
    if (!prices) return;
    const price = prices.lowest || prices.lastSold || prices.avg7d;
    a.currentPrice = price; a.lastChecked = new Date().toISOString();
    const was = a.triggered;
    a.triggered = price != null && ((a.direction==='below'&&price<=a.targetPrice)||(a.direction==='above'&&price>=a.targetPrice));
    if (a.triggered && !was) { a.triggeredAt = new Date().toISOString(); hits++; }
  });
  saveAlerts(alerts);
  if (btn) btn.disabled = false;
  if (status) status.textContent = `Last checked: ${new Date().toLocaleTimeString('en-GB')}`;
  renderAlerts();
  toast(hits > 0 ? `${hits} alert${hits>1?'s':''} triggered!` : 'Checked — no new triggers', hits>0?'success':'info');
  if (hits > 0) window.cs2vault.notify('CS2 Vault — Price Alert', `${hits} price target${hits>1?'s':''} hit! Check the Orders tab.`);
}

function renderAlerts() {
  const alerts = loadAlerts();
  const reached = alerts.filter(a => a.triggered);
  const el = id => document.getElementById(id);
  el('alertsTable').style.display = alerts.length ? '' : 'none';
  el('alertsEmpty').style.display = alerts.length ? 'none' : 'block';
  el('alertRefreshBtn').style.display = alerts.length ? '' : 'none';
  el('alertsClearBtn').style.display = reached.length ? '' : 'none';
  el('alertsTriggeredBanner').style.display = reached.length ? 'flex' : 'none';
  el('alertsBannerText').textContent = reached.map(a =>
    `${a.name} ${a.direction === 'below' ? 'dropped to' : 'rose to'} ${fmtMoney(a.targetPrice, 2)} or ${a.direction === 'below' ? 'below' : 'above'}`).join(', ');
  const sorted = [...alerts].sort((a, b) => (b.triggered ? 1 : 0) - (a.triggered ? 1 : 0) || a.name.localeCompare(b.name));
  el('alertsList').innerHTML = sorted.map(a => {
    const dist = a.currentPrice != null ? (a.currentPrice - a.targetPrice) / a.targetPrice * 100 : null;
    return `<tr>
      <td><div class="item-name">${escHtml(a.name)}${a.note ? '<small>' + escHtml(a.note) + '</small>' : ''}</div></td>
      <td>${a.direction === 'below' ? 'Drops to' : 'Rises to'} <span class="mono">${fmtMoneyLoc(a.targetPrice, 2)}</span> ${a.triggered ? '<span class="reached">Reached</span>' : ''}</td>
      <td class="mono r">${a.currentPrice != null ? fmtMoneyLoc(a.currentPrice, 2) : '—'}</td>
      <td class="mono r">${dist != null ? (dist > 0 ? '+' : '') + dist.toFixed(1) + '%' : '—'}</td>
      <td class="soft">${a.lastChecked ? timeAgo(new Date(a.lastChecked).getTime()) : 'Never'}</td>
      <td><div class="action-btns"><button class="btn icon bin" onclick="deleteAlert('${a.id}')" title="Delete this alert" aria-label="Delete this alert"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"/></svg></button></div></td>
    </tr>`;
  }).join('');
}


// ================================================================
// SETTINGS TAB
// ================================================================
function saveSettingsApiKey() {
  const key = document.getElementById('settingsApiKey')?.value.trim();
  if (!key) { toast('Paste your API key first', 'error'); return; }
  saveApiKey(key);
  // Also update the header input
  const headerInput = document.getElementById('apiKeyInput');
  if (headerInput) headerInput.value = key;
  checkApiStatus();
  toast('API key saved!', 'success');
}

async function testApiKey() {
  const key = getApiKey();
  if (!key) { toast('No API key saved', 'error'); return; }
  toast('Testing connection...', 'info');
  try {
    const res = await window.cs2vault.fetch('https://csfloat.com/api/v1/me', { 'Authorization': key });
    if (res.ok) {
      const data = JSON.parse(res.body);
      toast(`✓ Connected — ${data.user?.username || 'Valid key'}`, 'success');
    } else {
      toast(`✗ Invalid key (${res.status})`, 'error');
    }
  } catch(e) {
    toast('Connection failed — check internet', 'error');
  }
}

// ========================
// PRICEMPIRE INTEGRATION
// ========================
const PRICEMPIRE_KEY_STORE = 'cs2vault_pricempire_key';

function getPricempireKey() {
  return window._store[PRICEMPIRE_KEY_STORE] || '';
}

function savePricempireKey() {
  const key = document.getElementById('settingsPricempireKey').value.trim();
  if (!key) { toast('Enter a Pricempire API key', 'error'); return; }
  window._storeSet(PRICEMPIRE_KEY_STORE, key);
  toast('Pricempire key saved', 'success');
}

async function testPricempireKey() {
  const key = getPricempireKey();
  if (!key) { toast('No Pricempire key saved', 'error'); return; }
  const el = document.getElementById('pricempireTestResult');
  el.textContent = 'Testing...';
  el.style.color = 'var(--text3)';
  try {
    const url = 'https://api.pricempire.com/v4/paid/items/prices?app_id=730&sources=csfloat&currency=GBP&type=container&limit=1';
    const res = await window.cs2vault.fetch(url, { 'Authorization': 'Bearer ' + key });
    if (res.status === 200) {
      el.textContent = '✓ Connected to Pricempire';
      el.style.color = 'var(--green)';
      toast('Pricempire connected', 'success');
    } else {
      el.textContent = '✗ Invalid key (HTTP ' + res.status + ')';
      el.style.color = 'var(--red)';
      toast('Pricempire key invalid', 'error');
    }
  } catch(e) {
    el.textContent = '✗ Connection failed';
    el.style.color = 'var(--red)';
    toast('Pricempire connection failed', 'error');
  }
}

async function exportAllData() {
  const backup = {
    exportedAt: new Date().toISOString(),
    version: await window.cs2vault.version(),
    holdings:  window._store['cs2vault_holdings']  || null,
    history:   window._store['cs2vault_history']   || null,
    snapshots: window._store['cs2vault_snapshots'] || null,
    skins:     window._store['cs2vault_skins']     || null,
    watchlist: window._store['cs2vault_watchlist'] || null,
    alerts:    window._store['cs2vault_alerts']    || null,
    sellListings: window._store['cs2vault_sell_listings'] || null,
    buyOrders:    window._store['cs2vault_buy_orders'] || null,
    fxCache:   window._store['cs2vault_fx_cache']  || null,
    displayCurrency: window._store['cs2vault_display_currency'] || null,
    taxJurisdiction: window._store['cs2vault_tax_jurisdiction'] || null,
    costBasisMethod: window._store['cs2vault_cost_basis_method'] || null,
    ukCountSteam:    window._store['cs2vault_uk_count_steam'] || null,
    proOverride:     window._store['cs2vault_pro_override'] || null,
    licence:         window._store['cs2vault_licence'] || null,
    licenceState:    window._store['cs2vault_licence_state'] || null,
    trialStart:      window._store['cs2vault_trial_start'] || null,
    activityLog:     window._store['cs2vault_activity_log'] || null,
    valueHistory:    window._store['cs2vault_value_history'] || null,
    steamId:         window._store['cs2vault_steam_id'] || null,
    // v3.6.3: accumulated history — without these a restore silently loses all
    // sparklines, trends and case-supply tracking (cs2vault_benchmarks is a
    // re-fetchable cache and API keys are deliberately never written to backups)
    priceLog:        window._store['cs2vault_price_log'] || null,
    steamHistory:    window._store['cs2vault_steam_history'] || null,
    caseSupply:      window._store['cs2vault_case_supply'] || null,
    patternPrices:   window._store['cs2vault_pattern_prices'] || null,
    patternSales:    window._store['cs2vault_pattern_sales'] || null,
  };
  const json = JSON.stringify(backup, null, 2);
  const filename = `cs2vault-backup-${todayStr()}.json`;
  const result = await window.cs2vault.exportSave(filename, json);
  if (result.saved) toast(`Backup saved!`, 'success');
}

// v3.6.3: restore from a backup JSON produced by exportAllData. Full-replace
// semantics: every mapped key is overwritten from the backup, and keys ABSENT
// from the backup are deleted — except the licence trio, which is never deleted
// (restoring an old backup must not sign a paying user out of Pro; it is only
// overwritten if the backup actually contains licence data).
const BACKUP_FIELD_MAP = {
  holdings: 'cs2vault_holdings',
  history: 'cs2vault_history',
  snapshots: 'cs2vault_snapshots',
  skins: 'cs2vault_skins',
  watchlist: 'cs2vault_watchlist',
  alerts: 'cs2vault_alerts',
  sellListings: 'cs2vault_sell_listings',
  buyOrders: 'cs2vault_buy_orders',
  fxCache: 'cs2vault_fx_cache',
  displayCurrency: 'cs2vault_display_currency',
  taxJurisdiction: 'cs2vault_tax_jurisdiction',
  costBasisMethod: 'cs2vault_cost_basis_method',
  ukCountSteam: 'cs2vault_uk_count_steam',
  proOverride: 'cs2vault_pro_override',
  licence: 'cs2vault_licence',
  licenceState: 'cs2vault_licence_state',
  trialStart: 'cs2vault_trial_start',
  activityLog: 'cs2vault_activity_log',
  valueHistory: 'cs2vault_value_history',
  steamId: 'cs2vault_steam_id',
  priceLog: 'cs2vault_price_log',
  steamHistory: 'cs2vault_steam_history',
  caseSupply: 'cs2vault_case_supply',
  patternPrices: 'cs2vault_pattern_prices',
  patternSales: 'cs2vault_pattern_sales',
};
const BACKUP_NEVER_DELETE = new Set(['cs2vault_licence', 'cs2vault_licence_state', 'cs2vault_trial_start']);

async function importAllData() {
  if (!(await confirmDialog({ title: 'Restore backup', ok: 'Choose file', danger: false, message: 'Restore from a CS2 Vault backup file?\n\nThis REPLACES your current holdings, history, snapshots, skins and settings with the backup contents.' }))) return;

  const result = await window.cs2vault.importOpen({ filters: [
    { name: 'CS2 Vault Backup', extensions: ['json'] },
    { name: 'All Files', extensions: ['*'] },
  ]});
  if (!result || !result.opened) return;

  let backup;
  try { backup = JSON.parse(result.content); }
  catch { toast('Not a valid backup file (could not parse JSON)', 'error'); return; }
  if (!backup || typeof backup !== 'object' || !backup.exportedAt || !('holdings' in backup)) {
    toast('Not a CS2 Vault backup file', 'error'); return;
  }

  // Summarise what the backup contains before the final confirm
  const counts = [];
  const tryCount = (field, label) => {
    try { const arr = JSON.parse(backup[field]); if (Array.isArray(arr)) counts.push(arr.length + ' ' + label); } catch {}
  };
  tryCount('holdings', 'holdings'); tryCount('history', 'trades'); tryCount('snapshots', 'snapshots'); tryCount('skins', 'play skins');
  const summary = counts.length ? counts.join(', ') : 'contents could not be summarised';
  const when = String(backup.exportedAt).slice(0, 10);
  const ver = backup.version ? ' (app v' + backup.version + ')' : '';
  if (!(await confirmDialog({ title: 'Replace all data?', ok: 'Replace everything', danger: true, message: 'Backup from ' + when + ver + '\n' + summary + '\n\nLast chance — replace ALL current data with this backup?' }))) return;

  let restored = 0, deleted = 0;
  try {
    for (const [field, key] of Object.entries(BACKUP_FIELD_MAP)) {
      const v = backup[field];
      if (v == null) {
        if (!BACKUP_NEVER_DELETE.has(key)) { await window.cs2vault.store.delete(key); deleted++; }
        continue;
      }
      await window.cs2vault.store.set(key, v);
      restored++;
    }
  } catch (e) {
    toast('Restore failed partway: ' + (e.message || e) + ' — reloading to a consistent state', 'error');
    setTimeout(() => location.reload(), 1500);
    return;
  }
  toast('Backup restored (' + restored + ' data sets) — reloading\u2026', 'success');
  // All writes above were awaited, so the store is consistent; a clean reload
  // re-runs initStore/initApp against the restored data (no re-init side effects)
  setTimeout(() => location.reload(), 900);
}

async function clearAllData() {
  if (!(await confirmDialog({ title: 'Clear all data', ok: 'Continue', danger: true, message: '⚠ This will delete ALL your holdings, history, snapshots and settings.\n\nAre you absolutely sure?' }))) return;
  if (!(await confirmDialog({ title: 'Delete everything?', ok: 'Delete everything', danger: true, message: 'Last chance — delete everything?' }))) return;
  // NOTE: cs2vault_licence / cs2vault_licence_state / cs2vault_trial_start are
  // deliberately NOT cleared here — wiping a paid licence on "clear data" would
  // lock a paying customer out of a purchase they made. Use Settings → Remove
  // licence to sign out of Pro on this machine.
  const keys = ['cs2vault_holdings','cs2vault_history','cs2vault_snapshots','cs2vault_skins','cs2vault_watchlist','cs2vault_alerts','cs2vault_sell_listings','cs2vault_buy_orders','cs2vault_fx_cache','cs2vault_display_currency','cs2vault_tax_jurisdiction','cs2vault_cost_basis_method','cs2vault_pro_override','cs2vault_install_state','cs2vault_onboarded','cs2vault_activity_log','cs2vault_value_history','cs2vault_steam_id','cs2vault_benchmarks','cs2vault_uk_count_steam','cs2vault_price_log','cs2vault_steam_history','cs2vault_case_supply','cs2vault_case_history','cs2vault_pattern_prices','cs2vault_pattern_sales','cs2vault_sales_speed'];
  keys.forEach(k => {
    window._store[k] = null;
    window.cs2vault.store.delete(k);
  });
  // Also drop the encrypted Steam GC session token (main-process-only key)
  try { if (window.cs2vault.gc) window.cs2vault.gc.clearToken(); } catch (e) {}
  holdings = []; tradeHistory = []; skins = [];   // anything left in memory would be saved again
  renderSkins(); renderAlerts(); syncCostBasisSettingsUI();
  renderHoldings(); updateStats(); renderHistory(); renderOrders(); renderListings(); renderAnalytics();
  toast('All data cleared', 'info');
  updateSettingsInfo();
}

async function updateSettingsInfo() {
  try {
    const vEl = document.getElementById('settingsVersion');
    if (vEl) {
      const v = await window.cs2vault.version().catch(() => '1.0.0');
      vEl.textContent = `Desktop App v${v}`;
    }
  } catch(e) { console.warn('version error', e); }

  try {
    const pathEl = document.getElementById('settingsDbPath');
    if (pathEl) {
      const userData = await window.cs2vault.userData().catch(() => '%AppData%\\cs2vault');
      pathEl.textContent = userData + '\\cs2vault-data.json';
    }
  } catch(e) { console.warn('userData error', e); }

  try {
    const countEl = document.getElementById('settingsHoldingCount');
    if (countEl) countEl.textContent = holdings.length.toLocaleString();
  } catch(e) {}

  try {
    const apiEl = document.getElementById('settingsApiKey');
    if (apiEl) apiEl.value = getApiKey() || '';
  } catch(e) {}

  try {
    const pmEl = document.getElementById('settingsPricempireKey');
    if (pmEl) pmEl.value = getPricempireKey() || '';
  } catch(e) {}

  // Keep the Pro tier UI in sync whenever Settings is opened.
  try { syncProUI(); } catch(e) {}
  try { syncDisplayCcyLock(); } catch(e) {}
  try { syncJurisdictionLock(); } catch(e) {}
}


function populateSettingsFallback() {
  // Called if cs2vault bridge isn't available (shouldn't happen in Electron but just in case)
  const countEl = document.getElementById('settingsHoldingCount');
  if (countEl) countEl.textContent = holdings.length.toLocaleString();
  const apiEl = document.getElementById('settingsApiKey');
  if (apiEl) apiEl.value = getApiKey() || '';
  const pmEl = document.getElementById('settingsPricempireKey');
  if (pmEl) pmEl.value = getPricempireKey() || '';
  const pathEl = document.getElementById('settingsDbPath');
  if (pathEl) pathEl.textContent = 'See AppData/cs2vault/';
  const vEl = document.getElementById('settingsVersion');
  if (vEl) vEl.textContent = 'Desktop App v1.0.0';
}

// ========================
// ARBITRAGE DETECTION
// ========================
function getSteamImageUrl(marketHash) {
  if (!marketHash) return '';
  return `https://api.steamapis.com/image/item/730/${encodeURIComponent(marketHash)}`;
}

function calculateTrends(items, days) {
  const results = [];
  const now = Date.now();
  const cutoff = now - (days * 24 * 60 * 60 * 1000);

  items.forEach(item => {
    const history = getPriceHistory(item.id, days);
    if (history.length < 2) return;

    const oldest = history[0];
    const newest = history[history.length - 1];
    if (!oldest.best || !newest.best) return;

    const steamPriced = item.type === 'case' || item.type === 'sticker' || item.isTuf || item.type === 'agent';
    // A CSFloat-priced item trending off Steam history = cross-platform estimate.
    // In that case stay entirely within the Steam series (never mix a live CSFloat
    // price against a Steam baseline). Otherwise anchor on the live P&L price so
    // Trending always agrees with Holdings.
    const estimate = newest.source === 'steam' && !steamPriced;
    const live = getMarketPrice(item);
    const currentPrice = (!estimate && live != null && live > 0) ? live : newest.best;
    const change = ((currentPrice - oldest.best) / oldest.best) * 100;
    const totalValue = currentPrice * item.qty;

    results.push({
      item,
      currentPrice,
      oldPrice: oldest.best,
      change,
      totalValue,
      dataPoints: history.length,
      marketHash: item.marketHash,
      estimate,
      history,
    });
  });

  return results;
}

// Trending state (v2.7.2: declarations restored — they were lost in a refactor,
// causing a ReferenceError in renderTrending that blanked Holdings/Analytics)
let _trendRange = 30;
let _trendCategory = 'all';

function setTrendRange(days, btn) {
  _trendRange = days;
  document.querySelectorAll('.trend-range-btn').forEach(b => b.classList.remove('active'));
  if (btn) btn.classList.add('active');
  renderTrending();
}

function setTrendCategory(cat, btn) {
  _trendCategory = cat;
  document.querySelectorAll('.trend-cat-btn').forEach(b => b.classList.remove('active'));
  if (btn) btn.classList.add('active');
  renderTrending();
}

function renderTrending() {
  const gainersEl = document.getElementById('trendGainers');
  const losersEl = document.getElementById('trendLosers');
  const emptyEl = document.getElementById('trendEmpty');
  const tabsEl = document.getElementById('trendingCategoryTabs');
  if (!gainersEl || !losersEl || !emptyEl || !tabsEl) return;

  // Build category tabs
  const categories = { all: 'All' };
  const typeCounts = {};
  holdings.forEach(h => {
    if (!typeCounts[h.type]) typeCounts[h.type] = 0;
    typeCounts[h.type]++;
  });
  Object.keys(typeCounts).forEach(t => { categories[t] = ({ knife: 'Knives', armory: 'Armory' })[t] || (typeLabels[t] || t) + 's'; });

  tabsEl.innerHTML = Object.entries(categories).map(([key, label]) =>
    `<button class="hchip trend-cat-btn ${_trendCategory === key ? 'active' : ''}" onclick="setTrendCategory('${key}', this)">${label}</button>`
  ).join('');

  // Filter items by category
  let items = holdings;
  if (_trendCategory !== 'all') {
    items = holdings.filter(h => h.type === _trendCategory);
  }

  const trends = calculateTrends(items, _trendRange);

  if (trends.length < 1) {
    emptyEl.style.display = 'block';
    document.getElementById('trendingGrid').style.display = 'none';
    gainersEl.innerHTML = '';
    losersEl.innerHTML = '';
    return;
  }
  emptyEl.style.display = 'none';
  document.getElementById('trendingGrid').style.display = '';

  // Sort for gainers (highest change first) and losers (lowest change first)
  const gainers = [...trends].filter(t => t.change > 0).sort((a, b) => b.change - a.change).slice(0, 5);
  const losers = [...trends].filter(t => t.change < 0).sort((a, b) => a.change - b.change).slice(0, 5);

  const trendSpark = (pts, color) => {
    const prices = pts.map(e => e.best).filter(v => v != null);
    if (prices.length < 2) return '<div class="trend-spark"></div>';
    // Cap at ~60 points so long Steam histories stay light
    const step0 = Math.max(1, Math.floor(prices.length / 60));
    const sampled = prices.filter((_, i) => i % step0 === 0 || i === prices.length - 1);
    const min = Math.min(...sampled), max = Math.max(...sampled);
    const range = max - min || 1;
    const w = 64, h = 24, step = w / (sampled.length - 1);
    const points = sampled.map((p, i) => `${(i * step).toFixed(1)},${(h - 3 - ((p - min) / range) * (h - 6)).toFixed(1)}`).join(' ');
    return `<div class="trend-spark"><svg viewBox="0 0 ${w} ${h}" width="${w}" height="${h}"><polyline points="${points}" fill="none" stroke="${color}" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" opacity="0.85"/></svg></div>`;
  };

  const renderRow = (t, isGainer) => {
    const color = isGainer ? 'var(--green)' : 'var(--red)';
    const imgUrl = getSteamImageUrl(t.marketHash);
    const imgHtml = imgUrl ? `<img class="trend-img" src="${imgUrl}" alt="" onerror="this.style.display='none'">` : `<div class="trend-img" style="display:flex;align-items:center;justify-content:center;"></div>`;
    const srcBadge = t.estimate ? '<span class="trend-src-badge" title="Not enough CSFloat price history for this period — trend estimated from Steam Market sale history">From Steam</span>' : '';

    return `<div class="trend-row" onclick="openPriceHistoryModal('${t.item.id}')" title="Click for full price history">
      ${imgHtml}
      <div class="trend-info">
        <div class="trend-name">${escHtml(t.item.name)}</div>
        <div class="trend-sub">${typeLabels[t.item.type] || t.item.type} · ${t.item.qty.toLocaleString()} held${srcBadge}</div>
      </div>
      ${trendSpark(t.history, color)}
      <div class="trend-price">
        <div class="trend-price-now">${fmtMoneyLoc(t.currentPrice, 2)}</div>
        <div class="trend-price-was">was ${fmtMoneyLoc(t.oldPrice, 2)}</div>
      </div>
      <div class="trend-change" style="color:${color};">${isGainer ? '+' : '-'}${Math.abs(t.change).toFixed(1)}%</div>
      <div class="trend-value">${fmtMoneyLoc(t.totalValue, 2)}</div>
    </div>`;
  };

  gainersEl.innerHTML = `
    <div class="trend-panel-hd">
      <div class="trend-panel-title" style="color:var(--green);">Biggest rises</div>
    </div>
    ${gainers.length > 0 ? gainers.map(t => renderRow(t, true)).join('') : '<div style="padding:20px;text-align:center;color:var(--text2);font-size:13px;">Nothing rose in this period</div>'}`;

  losersEl.innerHTML = `
    <div class="trend-panel-hd">
      <div class="trend-panel-title" style="color:var(--red);">Biggest falls</div>
    </div>
    ${losers.length > 0 ? losers.map(t => renderRow(t, false)).join('') : '<div style="padding:20px;text-align:center;color:var(--text2);font-size:13px;">Nothing fell in this period</div>'}`;
}

// ========================
// PORTFOLIO HEALTH REPORT
// ========================
function renderHealthReport() {
  const emptyEl = document.getElementById('healthEmpty');
  const withPrices = holdings.filter(h => getBestPrice(h) != null);

  if (withPrices.length === 0) {
    emptyEl.style.display = 'block';
    ['healthScore','healthConcentration','healthDiversification','healthSignals','healthStaleness','healthOutliers'].forEach(id => document.getElementById(id).innerHTML = '');
    return;
  }
  emptyEl.style.display = 'none';

  // ─── Calculate metrics ───
  let totalInvested = 0, totalValue = 0, pricedCost = 0; // pricedCost: only items with a price, so a missing one isn't a loss
  const typeBreakdown = {};
  const itemValues = [];

  holdings.forEach(h => {
    const inv = h.buyPrice * h.qty;
    const best = getBestPrice(h);
    const val = best ? best * h.qty : 0;
    totalInvested += inv;
    totalValue += val;
    if (best) pricedCost += inv;
    if (!typeBreakdown[h.type]) typeBreakdown[h.type] = { invested: 0, value: 0, cost: 0, count: 0, items: [] };
    typeBreakdown[h.type].invested += inv;
    typeBreakdown[h.type].value += val;
    if (best) typeBreakdown[h.type].cost += inv;
    typeBreakdown[h.type].count++;
    typeBreakdown[h.type].items.push(h);
    if (best) itemValues.push({ name: h.name, type: h.type, invested: inv, value: val, pct: totalInvested > 0 ? (inv / totalInvested * 100) : 0, pnlPct: h.buyPrice > 0 ? ((best - h.buyPrice) / h.buyPrice * 100) : 0, qty: h.qty, id: h.id, staleMs: h.prices?.fetchedAt ? Date.now() - h.prices.fetchedAt : null });
  });

  // Recalculate pct with final totalInvested
  itemValues.forEach(iv => iv.pct = totalInvested > 0 ? (iv.invested / totalInvested * 100) : 0);

  // ─── Concentration Risk ───
  const sorted = [...itemValues].sort((a, b) => b.pct - a.pct);
  const top5 = sorted.slice(0, 5);
  const top5Pct = top5.reduce((s, i) => s + i.pct, 0);
  const maxConcentration = top5.length > 0 ? top5[0].pct : 0;

  // ─── Diversification Score (0-100) ───
  const typeCount = Object.keys(typeBreakdown).length;
  const maxTypes = 5; // case, sticker, armory, skin, knife
  const typeScore = Math.min(100, (typeCount / maxTypes) * 100);
  // Herfindahl index — lower = more diversified
  const hhi = itemValues.reduce((s, i) => s + Math.pow(i.pct / 100, 2), 0);
  const hhiScore = Math.max(0, Math.min(100, (1 - hhi) * 100));
  const diversificationScore = Math.round((typeScore * 0.3 + hhiScore * 0.7));

  // ─── Staleness check ───
  const staleItems = holdings.filter(h => {
    if (!h.prices?.fetchedAt) return true;
    return (Date.now() - h.prices.fetchedAt) > 7 * 24 * 60 * 60 * 1000; // >7 days
  });
  const neverPriced = holdings.filter(h => !h.prices?.fetchedAt);

  // ─── Performance outliers ───
  const performers = [...itemValues].sort((a, b) => b.pnlPct - a.pnlPct);
  const topPerformers = performers.filter(p => p.pnlPct > 20).slice(0, 5);
  const worstPerformers = performers.filter(p => p.pnlPct < -20).reverse().slice(0, 5);

  // ─── Signals ───
  const signals = [];

  // Concentration warnings
  if (maxConcentration > 40) signals.push({ title: `${escHtml(top5[0].name)} is ${maxConcentration.toFixed(1)}% of your portfolio`, desc: 'A lot of your money is in one item. If it drops, your whole total drops with it.', type: 'danger' });
  else if (maxConcentration > 25) signals.push({ title: `${escHtml(top5[0].name)} is ${maxConcentration.toFixed(1)}% of your portfolio`, desc: 'A fair chunk of your money is in one item.', type: 'warning' });

  // Top 5 dominance
  if (top5Pct > 70) signals.push({ title: `Top 5 items = ${top5Pct.toFixed(1)}% of portfolio`, desc: 'Most of your money is in a few items. Spreading it out lowers the risk.', type: 'warning' });

  // Type diversification
  if (typeCount === 1) signals.push({ title: 'Only holding one item type', desc: `All your investments are ${Object.keys(typeBreakdown)[0]}s. Diversify across cases, stickers, skins, and charms.`, type: 'danger' });
  else if (typeCount === 2) signals.push({ title: 'Only two types of item', desc: 'Holding more kinds of item lowers the risk.', type: 'warning' });
  else if (typeCount >= 4) signals.push({ title: `Good spread: ${typeCount} types of item`, desc: 'Your money is spread across different kinds of item.', type: 'success' });

  // Staleness
  if (staleItems.length > holdings.length * 0.5) signals.push({ title: `${staleItems.length} items have prices over 7 days old`, desc: 'Refresh prices to get an accurate total.', type: 'warning' });
  if (neverPriced.length > 0) signals.push({ title: `${neverPriced.length} item${neverPriced.length !== 1 ? 's have' : ' has'} no price`, desc: 'They are left out of your totals until they get one.', type: 'danger' });

  // Big winners — consider profit taking
  topPerformers.forEach(p => {
    if (p.pnlPct > 40 && p.invested > 100) {
      signals.push({ title: `${escHtml(p.name)} is up ${p.pnlPct.toFixed(1)}%`, desc: `${fmtMoneyLoc(p.invested, 0)} invested, now worth ${fmtMoneyLoc(p.value, 0)}. Selling some would lock that in.`, type: 'success' });
    }
  });

  // Big losers
  worstPerformers.forEach(p => {
    if (p.pnlPct < -30 && p.invested > 50) {
      signals.push({ title: `${escHtml(p.name)} is down ${Math.abs(p.pnlPct).toFixed(1)}%`, desc: `${fmtMoneyLoc(p.invested, 0)} invested, now worth ${fmtMoneyLoc(p.value, 0)}. Worth checking you still want to hold it.`, type: 'danger' });
    }
  });

  // Overall P&L
  const totalPnl = pricedCost > 0 ? ((totalValue - pricedCost) / pricedCost * 100) : 0;
  if (totalPnl > 10) signals.push({ title: `Portfolio up ${totalPnl.toFixed(1)}% overall`, desc: 'Your holdings are worth more than you paid.', type: 'success' });
  else if (totalPnl < -10) signals.push({ title: `Portfolio down ${Math.abs(totalPnl).toFixed(1)}% overall`, desc: 'Your holdings are worth less than you paid. You only lose money if you sell.', type: 'warning' });

  // ─── Overall Health Score (0-100) ───
  let healthScore = 50;
  healthScore += diversificationScore * 0.3; // up to 30 points
  healthScore -= Math.max(0, maxConcentration - 20) * 0.3; // penalise concentration
  healthScore -= staleItems.length * 0.5; // penalise stale data
  healthScore += Math.min(20, totalPnl > 0 ? totalPnl * 0.5 : totalPnl * 0.3); // P&L influence
  healthScore = Math.max(0, Math.min(100, Math.round(healthScore)));

  const grade = healthScore >= 85 ? 'A' : healthScore >= 70 ? 'B' : healthScore >= 55 ? 'C' : healthScore >= 40 ? 'D' : 'F';
  const gradeColor = healthScore >= 70 ? 'var(--green)' : healthScore >= 50 ? 'var(--accent)' : 'var(--red)';
  const ringColor = healthScore >= 70 ? '#22c55e' : healthScore >= 50 ? '#e8993c' : '#ef4444';
  const circumference = 2 * Math.PI * 42;
  const dashOffset = circumference - (healthScore / 100) * circumference;

  // ─── Render Score Card ───
  document.getElementById('healthScore').innerHTML = `
    <div class="health-score-card">
      <div class="health-ring">
        <svg width="100" height="100" viewBox="0 0 100 100">
          <circle cx="50" cy="50" r="42" fill="none" stroke="var(--border)" stroke-width="6"/>
          <circle cx="50" cy="50" r="42" fill="none" stroke="${ringColor}" stroke-width="6"
            stroke-dasharray="${circumference}" stroke-dashoffset="${dashOffset}"
            stroke-linecap="round" style="transition:stroke-dashoffset 1s ease;"/>
        </svg>
        <div class="health-ring-label">
          <div class="health-ring-val" style="color:${gradeColor};">${healthScore}</div>
          <div class="health-ring-sub">/ 100</div>
        </div>
      </div>
      <div>
        <div class="health-grade" style="color:${gradeColor};">Grade ${grade}</div>
        <div class="health-summary">${
          healthScore >= 85 ? 'Well spread out, with up-to-date prices.' :
          healthScore >= 70 ? 'In good shape. Spreading out more or refreshing prices would raise it.' :
          healthScore >= 55 ? 'Some money is bunched up in a few items, or some prices are old.' :
          healthScore >= 40 ? 'Too much in a few items, or a lot of missing prices.' :
          'Most of your money is in very few items, or most prices are missing.'
        }</div>
      </div>
      <div style="margin-left:auto;text-align:right;line-height:1.6;font-size:13px;color:var(--text2);">
        <div>${holdings.length} holdings</div>
        <div>${withPrices.length} priced</div>
        <div>${typeCount} item types</div>
      </div>
    </div>`;

  // ─── Render Concentration ───
  const concBarColor = (pct) => pct > 30 ? 'var(--red)' : pct > 15 ? 'var(--accent)' : 'var(--green)';
  document.getElementById('healthConcentration').innerHTML = `
    <div class="health-panel">
      <div class="health-panel-hd">
        <div class="health-panel-title">Biggest positions</div>
        <div style="font-size:13px;color:var(--text2);">Top 5 = ${top5Pct.toFixed(1)}%</div>
      </div>
      <div class="health-panel-body">
        ${sorted.slice(0, 10).map(i => `
          <div class="health-bar-row">
            <div class="health-bar-name">${escHtml(i.name)}<div style="font-size:13px;color:var(--text2);">${typeLabels[i.type] || i.type} · ${fmtMoneyLoc(i.invested, 0)} invested</div></div>
            <div class="health-bar-track"><div class="health-bar-fill" style="width:${Math.min(100, i.pct)}%;background:${concBarColor(i.pct)};"></div></div>
            <div class="health-bar-pct" style="color:${concBarColor(i.pct)};">${i.pct.toFixed(1)}%</div>
          </div>
        `).join('')}
      </div>
    </div>`;

  // ─── Render Diversification ───
  document.getElementById('healthDiversification').innerHTML = `
    <div class="health-panel">
      <div class="health-panel-hd">
        <div class="health-panel-title">Spread across types</div>
        <div style="font-size:13px;color:var(--text2);">Score: ${diversificationScore}/100</div>
      </div>
      <div class="health-panel-body">
        ${Object.entries(typeBreakdown).sort((a, b) => b[1].invested - a[1].invested).map(([type, data]) => {
          const pct = totalInvested > 0 ? (data.invested / totalInvested * 100) : 0;
          const pnl = data.value - data.cost;
          return `<div class="health-bar-row">
            <div class="health-bar-name"><span style="display:inline-block;width:8px;height:8px;border-radius:50%;background:${TYPE_COLORS[type] || '#64748b'};margin-right:6px;"></span>${typeLabels[type] || type}<div style="font-size:13px;color:var(--text2);">${data.count} item${data.count !== 1 ? 's' : ''} · ${pnl >= 0 ? '+' : ''}${fmtMoneyLoc(pnl, 0)}</div></div>
            <div class="health-bar-track"><div class="health-bar-fill" style="width:${pct}%;background:${TYPE_COLORS[type] || '#64748b'};"></div></div>
            <div class="health-bar-pct">${pct.toFixed(1)}%</div>
          </div>`;
        }).join('')}
      </div>
    </div>`;

  // ─── Render Signals ───
  document.getElementById('healthSignals').innerHTML = signals.length > 0 ? `
    <div class="health-panel">
      <div class="health-panel-hd">
        <div class="health-panel-title">Worth a look</div>
        <div style="font-size:13px;color:var(--text2);">${signals.length} signal${signals.length !== 1 ? 's' : ''}</div>
      </div>
      <div class="health-panel-body">
        ${signals.map(s => `
          <div class="health-signal">
            <div class="health-dot" style="background:${{ danger: 'var(--red)', warning: 'var(--gold)', success: 'var(--green)' }[s.type]};"></div>
            <div class="health-signal-body">
              <div class="health-signal-title">${s.title}</div>
              <div class="health-signal-desc">${s.desc}</div>
            </div>
          </div>
        `).join('')}
      </div>
    </div>` : '';

  // ─── Render Staleness ───
  document.getElementById('healthStaleness').innerHTML = staleItems.length > 0 ? `
    <div class="health-panel">
      <div class="health-panel-hd">
        <div class="health-panel-title">Old prices</div>
        <div style="font-size:13px;color:var(--text2);">${staleItems.length} over 7 days old or missing</div>
      </div>
      <div class="health-panel-body" style="font-size:14px;">
        ${staleItems.slice(0, 8).map(h => {
          const ago = h.prices?.fetchedAt ? timeAgo(h.prices.fetchedAt) : 'Never';
          return `<div style="display:flex;justify-content:space-between;padding:7px 0;border-bottom:1px solid var(--border);"><span>${escHtml(h.name)}</span><span style="color:var(--text2);">${ago}</span></div>`;
        }).join('')}
        ${staleItems.length > 8 ? `<div style="color:var(--text2);padding:9px 0;font-size:13px;">...and ${staleItems.length - 8} more</div>` : ''}
      </div>
    </div>` : '';

  // ─── Render Outliers ───
  const outlierHtml = (list, label, color) => list.length > 0 ? list.map(p => `
    <div style="display:flex;justify-content:space-between;align-items:center;padding:9px 0;border-bottom:1px solid var(--border);">
      <div><span style="font-weight:600;">${escHtml(p.name)}</span><span style="font-size:13px;color:var(--text2);margin-left:8px;">${fmtMoneyLoc(p.invested, 0)} in, ${p.qty.toLocaleString()} held</span></div>
      <span style="color:${color};font-weight:700;">${p.pnlPct >= 0 ? '+' : ''}${p.pnlPct.toFixed(1)}%</span>
    </div>
  `).join('') : `<div style="color:var(--text2);font-size:13px;padding:8px 0;">None</div>`;

  document.getElementById('healthOutliers').innerHTML = (topPerformers.length > 0 || worstPerformers.length > 0) ? `
    <div style="display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:16px;">
      <div class="health-panel">
        <div class="health-panel-hd"><div class="health-panel-title" style="color:var(--green);">Up more than 20%</div></div>
        <div class="health-panel-body">${outlierHtml(topPerformers, 'Top', 'var(--green)')}</div>
      </div>
      <div class="health-panel">
        <div class="health-panel-hd"><div class="health-panel-title" style="color:var(--red);">Down more than 20%</div></div>
        <div class="health-panel-body">${outlierHtml(worstPerformers, 'Worst', 'var(--red)')}</div>
      </div>
    </div>` : '';
}

const TABS = ['holdings', 'selling', 'history', 'analytics', 'skins', 'settings'];
const _tabScroll = {};
function goTab(tab) { switchTab(tab, document.querySelector('.nav-tab[data-tab="' + tab + '"]')); }
function switchTab(tab, el) {
  const from = document.body.dataset.tab;
  if (from) _tabScroll[from] = window.scrollY;   // each tab keeps its place
  document.body.dataset.tab = tab;
  document.querySelectorAll('.nav-tab').forEach(t => t.classList.remove('active'));
  document.querySelectorAll('.tab-panel').forEach(p => p.classList.remove('active'));
  // Activate the panel BEFORE rendering — a render error must never leave the
  // whole tab blank (pre-v2.7.1 a throw in updateStats() did exactly that)
  if (el) el.classList.add('active');
  const tabEl = document.getElementById(`tab-${tab}`);
  if (tabEl) tabEl.classList.add('active');
  else console.error('[switchTab] panel not found: tab-' + tab);
  const safe = (label, fn) => {
    try { fn(); }
    catch(e) {
      console.error(`[switchTab] ${label} render failed:`, e);
      try { toast(`Render error (${label}): ${e.message}`, 'error'); } catch(_) {}
    }
  };
  if (tab === 'holdings') safe('holdings', updateStats);
  if (tab === 'selling') { safe('orders', renderOrders); safe('selling', renderListings); safe('alerts', renderAlerts); }
  if (tab === 'skins') safe('skins', renderSkins);
  if (tab === 'analytics') { safe('analytics', renderPortfolio); safe('health', renderHealthReport); }
  if (tab === 'settings') safe('settings', () => { if (typeof window.cs2vault !== 'undefined') updateSettingsInfo(); else populateSettingsFallback(); });
  if (tab === 'history') { safe('stats', updateStats); safe('history', renderHistory); }
  window.scrollTo(0, from === tab ? 0 : _tabScroll[tab] || 0);   // clicking the open tab goes to the top
}
function filterTable(q) { currentFilter = q; renderHoldings(); }
function sortTable(key) { if (sortKey===key) sortDir*=-1; else{sortKey=key;sortDir=1;} renderHoldings(); }
async function exportCSV() {
  if (!featureUnlocked('csvExport')) { showProToast('csvExport'); return; }
  const rows=[['Name','Type','TUF','Qty','Buy Price','Buy Date','Market Hash','CSFloat','Steam','Best Price','P&L','Category','Notes']];
  holdings.forEach(h=>{
    const best=getBestPrice(h);
    const pnl=best!=null?((best-h.buyPrice)*h.qty).toFixed(2):'';
    const cf=getPlatformPrice(h,'csfloat');
    const stm=getPlatformPrice(h,'steam');
    rows.push([h.name,h.type,h.isTuf?'Yes':'No',h.qty,h.buyPrice,h.buyDate||'',h.marketHash||'',cf||'',stm||'',best||'',pnl,h.category||'',h.notes||'']);
  });
  const csvStr = rows.map(r => r.map(c => `"${String(c).replace(/"/g,'""')}"`).join(',')).join('\n');
  if (typeof window.cs2vault !== 'undefined') {
    const result = await window.cs2vault.exportSave('cs2vault_holdings.csv', csvStr);
    if (result && result.saved) toast('Saved to ' + result.filePath, 'success');
  }
}
async function exportHistoryCSV() {
  if (!featureUnlocked('csvExport')) { showProToast('csvExport'); return; }
  const rows=[['Name','Type','Qty','Buy Price','Sell Price','Date','Platform','Fee %','Fee Amount','Net Realised','Net Profit']];
  tradeHistory.forEach(t=>{
    const g=(t.gross!=null)?t.gross:t.sellPrice*t.qty;
    const f=(t.feeAmount!=null)?t.feeAmount:g*(t.feePercent/100);
    const nr=(t.netRealised!=null)?t.netRealised:g-f;
    const n=(nr-(t.buyPrice*t.qty)).toFixed(2);
    rows.push([t.name,t.type,t.qty,t.buyPrice,t.sellPrice,t.sellDate,tradePlatform(t),t.feePercent,f.toFixed(2),nr.toFixed(2),n]);
  });
  const csvStr = rows.map(r => r.map(c => `"${String(c).replace(/"/g,'""')}"`).join(',')).join('\n');
  if (typeof window.cs2vault !== 'undefined') {
    const result = await window.cs2vault.exportSave('cs2vault_history.csv', csvStr);
    if (result && result.saved) toast('Saved to ' + result.filePath, 'success');
  }
}

// Excel saves dates as 31/12/2026 (UK). Anything else that isn't 2026-12-31 is left blank,
// because a date in the wrong form would put the purchase in the wrong order for tax.
function isoDate(v) {
  v = String(v || '').trim();
  const uk = v.match(/^(\d{1,2})[\/.-](\d{1,2})[\/.-](\d{4})$/);
  const iso = uk ? uk[3] + '-' + uk[2].padStart(2, '0') + '-' + uk[1].padStart(2, '0') : v.slice(0, 10);
  const d = new Date(iso + 'T12:00:00Z');
  return /^\d{4}-\d{2}-\d{2}$/.test(iso) && !isNaN(d) && d.toISOString().slice(0, 10) === iso ? iso : '';
}

async function importCSV() {
  if (typeof window.cs2vault === 'undefined') { toast('Import only works in desktop app', 'error'); return; }
  const result = await window.cs2vault.importOpen();
  if (!result || !result.opened) return;

  // Parse CSV
  const lines = result.content.split('\n').map(l => l.trim()).filter(l => l.length > 0);
  if (lines.length < 2) { toast('CSV is empty or has no data rows', 'error'); return; }

  // Parse header
  const parseRow = (line) => {
    const cells = [];
    let current = '', inQuotes = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (ch === '"') { inQuotes = !inQuotes; continue; }
      if (ch === ',' && !inQuotes) { cells.push(current.trim()); current = ''; continue; }
      current += ch;
    }
    cells.push(current.trim());
    return cells;
  };

  const header = parseRow(lines[0]).map(h => h.toLowerCase().replace(/[^a-z0-9]/g, ''));
  const nameIdx = header.findIndex(h => h === 'name' || h === 'itemname');
  const typeIdx = header.findIndex(h => h === 'type' || h === 'itemtype');
  const qtyIdx = header.findIndex(h => h === 'qty' || h === 'quantity');
  const priceIdx = header.findIndex(h => h.includes('buyprice') || h.includes('price') || h.includes('cost'));
  const dateIdx = header.findIndex(h => h.includes('date') || h.includes('buydate'));
  const hashIdx = header.findIndex(h => h.includes('hash') || h.includes('markethash'));
  const notesIdx = header.findIndex(h => h === 'notes' || h === 'note');
  const catIdx = header.findIndex(h => h === 'category' || h === 'cat');

  if (nameIdx < 0 || priceIdx < 0) {
    toast('CSV must have at least "Name" and "Buy Price" columns', 'error');
    return;
  }

  // Preview
  const items = [];
  let skipped = 0;
  for (let i = 1; i < lines.length; i++) {
    const row = parseRow(lines[i]);
    const name = row[nameIdx];
    const buyPrice = parseFloat(row[priceIdx]);
    if (!name || isNaN(buyPrice) || buyPrice <= 0) { skipped++; continue; }

    const item = {
      id: uid(),
      name,
      type: typeIdx >= 0 ? (row[typeIdx] || 'skin').toLowerCase() : 'skin',
      qty: qtyIdx >= 0 ? (parseInt(row[qtyIdx]) || 1) : 1,
      buyPrice,
      buyDate: dateIdx >= 0 ? isoDate(row[dateIdx]) : '',
      marketHash: hashIdx >= 0 ? (row[hashIdx] || '') : '',
      notes: notesIdx >= 0 ? (row[notesIdx] || '') : 'Imported from CSV',
      category: catIdx >= 0 ? (row[catIdx] || '') : '',
      origCurrency: 'GBP', origAmount: buyPrice, fxRate: 1,
      prices: null,
    };
    item.lots = [ makeLot(item.qty, item.buyPrice, item.buyDate, 'GBP', 1, item.buyPrice) ];
    // Check for duplicates
    if (!holdings.some(h => h.name === item.name && h.buyPrice === item.buyPrice && h.qty === item.qty)) {
      items.push(item);
    } else {
      skipped++;
    }
  }

  if (items.length === 0) {
    toast(`No new items to import (${skipped} skipped/duplicates)`, 'info');
    return;
  }

  if (!(await confirmDialog({ title: 'Import holdings', ok: 'Import', danger: false, message: `Import ${items.length} item(s)? (${skipped} skipped)\n\nThis will add them to your holdings.` }))) return;

  holdings.push(...items);
  saveData(holdings);
  items.forEach(it => logActivity('add', 'holding', _logSnapshot(it), null));
  renderHoldings();
  updateStats();
  toast(`Imported ${items.length} item(s)!`, 'success');
}

// ============================================================
// STEAM INVENTORY IMPORT (Phase 5, v3.6.0) — free tier
// ============================================================
// Pulls the user's PUBLIC floating CS2 inventory via Steam's community
// endpoint /inventory/{steamId64}/730/2 (no auth, no API key) and merges it
// into Holdings with a dedupe preview. Steam doesn't know buy prices, so the
// user supplies a default price/date (editable per row) before anything is
// saved. KNOWN LIMIT (documented in the modal): items inside STORAGE UNITS
// are invisible to this endpoint — only the floating inventory is returned.
// All traffic goes through window.cs2vault.fetch (main-process IPC).

const STEAM_ID_KEY = 'cs2vault_steam_id';
const STEAM_INV_PAGE_SIZE = 2000;   // max Steam honours per request
const STEAM_INV_MAX_PAGES = 10;     // 20k items — safety cap
const STEAM_INV_PAGE_DELAY = 1500;  // ms between pages (be polite, avoid 429)

let _steamImportRows = [];          // preview rows (module state, not persisted)
let _steamImportBusy = false;

// ── Input parsing ───────────────────────────────────────────
// Accepts: bare SteamID64, /profiles/<id64> URL, /id/<vanity> URL, or a bare
// vanity name. Returns { kind:'id64'|'vanity', value } or null.
function parseSteamIdInput(raw) {
  const s = (raw || '').trim();
  if (!s) return null;
  let m = s.match(/steamcommunity\.com\/profiles\/(\d{17})/i);
  if (m) return { kind: 'id64', value: m[1] };
  m = s.match(/steamcommunity\.com\/id\/([^\/\s?#]+)/i);
  if (m) return { kind: 'vanity', value: m[1] };
  if (/^\d{17}$/.test(s) && s.indexOf('7656') === 0) return { kind: 'id64', value: s };
  if (/^[A-Za-z0-9_-]{2,64}$/.test(s)) return { kind: 'vanity', value: s };
  return null;
}

// Vanity → SteamID64 via the profile XML endpoint (no API key needed).
async function resolveSteamVanity(vanity) {
  const url = 'https://steamcommunity.com/id/' + encodeURIComponent(vanity) + '/?xml=1';
  let res;
  try { res = await window.cs2vault.fetch(url); } catch (e) { return { error: 'network' }; }
  if (!res || !res.ok) return { error: res && res.status === 429 ? 'ratelimit' : 'network' };
  const m = (res.body || '').match(/<steamID64>(\d{17})<\/steamID64>/);
  if (m) return { id64: m[1] };
  if ((res.body || '').indexOf('could not be found') !== -1) return { error: 'notfound' };
  return { error: 'notfound' };
}

// ── Inventory fetch (paginated) ─────────────────────────────
// Returns { items:[{hash, qty, steamType}], skippedNonMarket, truncated }
// or { error: 'private' | 'ratelimit' | 'network' | 'empty' }.
async function fetchSteamInventory(id64) {
  const byHash = {};           // market_hash_name -> { hash, qty, steamType }
  let skippedNonMarket = 0;
  let truncated = false;
  let startAssetId = null;

  for (let page = 0; page < STEAM_INV_MAX_PAGES; page++) {
    let url = 'https://steamcommunity.com/inventory/' + id64 + '/730/2?l=english&count=' + STEAM_INV_PAGE_SIZE;
    if (startAssetId) url += '&start_assetid=' + encodeURIComponent(startAssetId);

    let res;
    try { res = await window.cs2vault.fetch(url); } catch (e) { return { error: 'network' }; }
    if (!res) return { error: 'network' };
    if (res.status === 429) return { error: 'ratelimit' };
    if (res.status === 403) return { error: 'private' };
    if (!res.ok) return { error: 'network' };

    // Steam returns the literal string "null" for private/empty inventories.
    const bodyStr = (res.body || '').trim();
    if (!bodyStr || bodyStr === 'null') return { error: page === 0 ? 'private' : 'network' };

    let data;
    try { data = JSON.parse(bodyStr); } catch (e) { return { error: 'network' }; }
    if (!data || data.success !== 1) return { error: 'network' };

    const assets = Array.isArray(data.assets) ? data.assets : [];
    const descs = Array.isArray(data.descriptions) ? data.descriptions : [];
    if (page === 0 && assets.length === 0) return { error: 'empty' };

    // Descriptions are keyed by classid_instanceid
    const descMap = {};
    descs.forEach(function(d) { descMap[d.classid + '_' + d.instanceid] = d; });

    assets.forEach(function(a) {
      const d = descMap[a.classid + '_' + a.instanceid];
      if (!d || !d.market_hash_name) { skippedNonMarket++; return; }
      // Skip non-marketable clutter (medals, coins, storage units themselves…)
      if (d.marketable !== 1) { skippedNonMarket++; return; }
      const hash = d.market_hash_name;
      const amount = parseInt(a.amount) || 1;
      if (!byHash[hash]) byHash[hash] = { hash: hash, qty: 0, steamType: d.type || '' };
      byHash[hash].qty += amount;
    });

    if (data.more_items && data.last_assetid) {
      startAssetId = data.last_assetid;
      if (page === STEAM_INV_MAX_PAGES - 1) { truncated = true; break; }
      await sleep(STEAM_INV_PAGE_DELAY);
    } else {
      break;
    }
  }

  const items = Object.keys(byHash).map(function(k) { return byHash[k]; });
  items.sort(function(a, b) { return a.hash < b.hash ? -1 : a.hash > b.hash ? 1 : 0; });
  return { items: items, skippedNonMarket: skippedNonMarket, truncated: truncated };
}

// ── Modal flow ──────────────────────────────────────────────
function openSteamImport() {
  _steamImportRows = [];
  const idInput = document.getElementById('steamImportId');
  if (idInput) idInput.value = window._store[STEAM_ID_KEY] || '';
  const status = document.getElementById('steamImportStatus');
  if (status) status.textContent = '';
  _steamImportShowStep(1);
  const dateEl = document.getElementById('steamImportDate');
  if (dateEl && !dateEl.value) dateEl.value = todayStr();
  try { populateCcySelects(); } catch (e) {}
  openModal('steamImportModal');
}

// Toggle between the two modal steps (footer Back/Import only apply to step 2)
function _steamImportShowStep(n) {
  document.getElementById('steamImportStep1').style.display = n === 1 ? '' : 'none';
  document.getElementById('steamImportStep2').style.display = n === 2 ? '' : 'none';
  const back = document.getElementById('steamImportBackBtn');
  const conf = document.getElementById('steamImportConfirmBtn');
  if (back) back.style.display = n === 2 ? '' : 'none';
  if (conf) conf.style.display = n === 2 ? '' : 'none';
}

function _steamImportStatus(msg) {
  const el = document.getElementById('steamImportStatus');
  if (el) el.textContent = msg || '';
}

async function startSteamImport() {
  if (_steamImportBusy) return;
  const raw = (document.getElementById('steamImportId') || {}).value || '';
  const parsed = parseSteamIdInput(raw);
  if (!parsed) { toast('Enter a SteamID64, profile URL, or vanity name', 'error'); return; }

  _steamImportBusy = true;
  const btn = document.getElementById('steamImportFetchBtn');
  if (btn) btn.disabled = true;
  try {
    let id64 = parsed.value;
    if (parsed.kind === 'vanity') {
      _steamImportStatus('Resolving vanity name…');
      const r = await resolveSteamVanity(parsed.value);
      if (r.error === 'notfound') { toast('No Steam profile found for "' + parsed.value + '"', 'error'); _steamImportStatus(''); return; }
      if (r.error === 'ratelimit') { toast('Steam is rate-limiting requests — wait a minute and try again', 'error'); _steamImportStatus(''); return; }
      if (r.error) { toast('Could not reach Steam — check your connection', 'error'); _steamImportStatus(''); return; }
      id64 = r.id64;
    }

    _steamImportStatus('Fetching inventory… (large inventories take a few pages)');
    const inv = await fetchSteamInventory(id64);
    if (inv.error === 'private') { toast('That inventory is private — set it to Public in Steam privacy settings', 'error'); _steamImportStatus('Inventory is private or unavailable.'); return; }
    if (inv.error === 'ratelimit') { toast('Steam is rate-limiting inventory requests — wait a minute and try again', 'error'); _steamImportStatus(''); return; }
    if (inv.error === 'empty') { toast('That inventory has no items', 'info'); _steamImportStatus('No items found.'); return; }
    if (inv.error) { toast('Could not fetch the inventory — Steam may be down or blocking requests', 'error'); _steamImportStatus(''); return; }

    // Remember the ID for next time (only once a fetch succeeds)
    window._storeSet(STEAM_ID_KEY, raw.trim());

    // Build preview rows against CURRENT holdings (fresh read)
    const existingArr = loadData();
    const findExisting = function(hash) {
      const h = hash.toLowerCase();
      return existingArr.find(function(x) {
        return (x.marketHash || '').toLowerCase() === h || (x.name || '').toLowerCase() === h;
      }) || null;
    };

    _steamImportRows = inv.items.map(function(it) {
      const ex = findExisting(it.hash);
      const inferred = inferTypeFromSteamResult({ steamType: it.steamType, hash: it.hash }, 'holding');
      let importQty = it.qty, include = true, status = 'new';
      if (ex) {
        const diff = it.qty - (ex.qty || 0);
        if (diff > 0) { importQty = diff; status = 'more'; }
        else { importQty = it.qty; include = false; status = 'tracked'; }
      }
      return {
        hash: it.hash, steamQty: it.qty, type: inferred,
        existingId: ex ? ex.id : null, existingQty: ex ? ex.qty : 0,
        importQty: importQty, include: include, status: status, price: ''
      };
    });

    let note = inv.items.length + ' marketable item type(s) found';
    if (inv.skippedNonMarket) note += ' · ' + inv.skippedNonMarket + ' non-marketable item(s) skipped';
    if (inv.truncated) note += ' · ⚠ inventory larger than ' + (STEAM_INV_MAX_PAGES * STEAM_INV_PAGE_SIZE) + ' items — list truncated';
    _steamImportStatus(note);

    _steamImportShowStep(2);
    renderSteamImportPreview();
  } finally {
    _steamImportBusy = false;
    if (btn) btn.disabled = false;
  }
}

function steamImportBack() {
  _steamImportShowStep(1);
}

function steamImportToggleAll(checked) {
  _steamImportRows.forEach(function(r) { r.include = !!checked; });
  renderSteamImportPreview();
}

// Preview table — built with createElement/textContent (injection-safe: item
// names can contain quotes and angle brackets).
function renderSteamImportPreview() {
  const body = document.getElementById('steamImportRows');
  if (!body) return;
  body.innerHTML = '';
  const TYPES = ['skin', 'case', 'sticker', 'armory', 'knife'];

  _steamImportRows.forEach(function(r, idx) {
    const tr = document.createElement('tr');
    if (!r.include) tr.style.opacity = '0.45';

    // include checkbox
    let td = document.createElement('td');
    td.style.textAlign = 'center';
    const cb = document.createElement('input');
    cb.type = 'checkbox'; cb.checked = r.include;
    cb.addEventListener('change', function() { r.include = cb.checked; tr.style.opacity = cb.checked ? '1' : '0.45'; updateSteamImportCount(); });
    td.appendChild(cb); tr.appendChild(td);

    // name
    td = document.createElement('td');
    td.textContent = r.hash; td.title = r.hash;
    td.style.maxWidth = '260px'; td.style.overflow = 'hidden'; td.style.textOverflow = 'ellipsis'; td.style.whiteSpace = 'nowrap';
    tr.appendChild(td);

    // status badge
    td = document.createElement('td');
    const badge = document.createElement('span');
    badge.style.fontSize = '13px';
    badge.style.padding = '2px 6px'; badge.style.borderRadius = '4px'; badge.style.whiteSpace = 'nowrap';
    if (r.status === 'new') { badge.textContent = 'New'; badge.style.background = 'rgba(34,197,94,0.12)'; badge.style.color = 'var(--green,#22c55e)'; }
    else if (r.status === 'more') { badge.textContent = '+' + (r.steamQty - r.existingQty) + ' more'; badge.title = 'You track ' + r.existingQty + ', Steam shows ' + r.steamQty + ' — importing the difference as a new lot'; badge.style.background = 'rgba(234,179,8,0.12)'; badge.style.color = '#eab308'; }
    else { badge.textContent = 'Already tracked'; badge.title = 'Already in holdings (' + r.existingQty + ' tracked, ' + r.steamQty + ' on Steam)'; badge.style.background = 'rgba(148,163,184,0.12)'; badge.style.color = 'var(--text2)'; }
    td.appendChild(badge); tr.appendChild(td);

    // type select
    td = document.createElement('td');
    const sel = document.createElement('select');
    sel.style.fontSize = '13px'; sel.style.padding = '0 8px';
    TYPES.forEach(function(t) {
      const o = document.createElement('option');
      o.value = t; o.textContent = t.charAt(0).toUpperCase() + t.slice(1);
      sel.appendChild(o);
    });
    sel.value = r.type;
    sel.addEventListener('change', function() { r.type = sel.value; });
    tr.appendChild(td); td.appendChild(sel);

    // qty
    td = document.createElement('td');
    const qtyIn = document.createElement('input');
    qtyIn.type = 'number'; qtyIn.min = '1'; qtyIn.step = '1'; qtyIn.value = r.importQty;
    qtyIn.style.width = '84px'; qtyIn.style.fontSize = '13px'; qtyIn.style.padding = '0 8px';
    qtyIn.title = 'Steam shows ' + r.steamQty;
    qtyIn.addEventListener('input', function() { r.importQty = parseInt(qtyIn.value) || 0; });
    td.appendChild(qtyIn); tr.appendChild(td);

    // per-row buy price override (blank = use default)
    td = document.createElement('td');
    const prIn = document.createElement('input');
    prIn.type = 'number'; prIn.min = '0'; prIn.step = '0.01'; prIn.placeholder = 'default';
    prIn.value = r.price;
    prIn.style.width = '100px'; prIn.style.fontSize = '13px'; prIn.style.padding = '0 8px';
    prIn.title = 'Buy price per unit — leave blank to use the default above';
    prIn.addEventListener('input', function() { r.price = prIn.value; });
    td.appendChild(prIn); tr.appendChild(td);

    body.appendChild(tr);
  });
  updateSteamImportCount();
}

function updateSteamImportCount() {
  const el = document.getElementById('steamImportCount');
  if (!el) return;
  const inc = _steamImportRows.filter(function(r) { return r.include && r.importQty > 0; });
  const units = inc.reduce(function(s, r) { return s + r.importQty; }, 0);
  el.textContent = inc.length + ' item type(s) · ' + units + ' unit(s) selected';
}

// ── Commit ──────────────────────────────────────────────────
async function confirmSteamImport() {
  if (_steamImportBusy) return;
  const rows = _steamImportRows.filter(function(r) { return r.include && r.importQty > 0; });
  if (!rows.length) { toast('Nothing selected to import', 'info'); return; }

  const defPriceRaw = (document.getElementById('steamImportPrice') || {}).value;
  const defPrice = parseFloat(defPriceRaw);
  const ccy = (document.getElementById('steamImportCcy') || {}).value || 'GBP';
  const date = (document.getElementById('steamImportDate') || {}).value || todayStr();

  // Every row needs a price — its own override, or the default.
  const missing = rows.filter(function(r) { return !(parseFloat(r.price) > 0) && !(defPrice > 0); });
  if (missing.length) { toast('Set a default buy price (or fill in every selected row)', 'error'); return; }

  _steamImportBusy = true;
  const btn = document.getElementById('steamImportConfirmBtn');
  if (btn) { btn.disabled = true; btn.textContent = 'Importing…'; }
  try {
    // One FX rate covers all rows (single currency + date). toBaseGBP caches
    // historical rates permanently, so per-row calls are effectively free.
    const probe = await toBaseGBP(1, ccy, date);
    if (!probe) { toast('FX rate unavailable for ' + ccy + ' — nothing imported', 'error'); return; }
    const fxRate = probe.fxRate;

    // ATOMIC WRITE: re-read storage immediately before mutating (v2.4.3 pattern)
    const fresh = loadData();
    let added = 0, merged = 0;

    rows.forEach(function(r) {
      const perUnitEntered = (parseFloat(r.price) > 0) ? parseFloat(r.price) : defPrice;
      const baseGBP = +(perUnitEntered * fxRate).toFixed(6);
      const target = r.existingId ? fresh.find(function(h) { return h.id === r.existingId; }) : null;

      if (target) {
        // MERGE: append a lot to the existing holding (same pattern as top-up)
        const before = _logSnapshot(target);
        ensureLots(target);
        target.lots.push(makeLot(r.importQty, baseGBP, date, ccy, fxRate, perUnitEntered));
        recalcHoldingFromLots(target);
        const mergeNote = '+' + r.importQty + ' via Steam import on ' + date;
        target.notes = target.notes ? target.notes + ' | ' + mergeNote : mergeNote;
        const diff = _logDiff(before, _logSnapshot(target));
        logActivity('edit', 'holding', _logSnapshot(target),
          diff.length ? diff : [{ field: 'Steam import', from: '', to: '+' + r.importQty }]);
        merged++;
      } else {
        // NEW holding — full lot data + FX provenance (matches importCSV v3.4.1)
        const item = {
          id: uid(),
          name: r.hash,
          type: r.type,
          qty: r.importQty,
          buyPrice: baseGBP,
          buyDate: date,
          marketHash: r.hash,
          notes: 'Imported from Steam inventory',
          origCurrency: ccy, origAmount: perUnitEntered, fxRate: fxRate,
          prices: null
        };
        item.lots = [ makeLot(item.qty, item.buyPrice, date, ccy, fxRate, perUnitEntered) ];
        fresh.push(item);
        logActivity('add', 'holding', _logSnapshot(item), null);
        added++;
      }
    });

    saveData(fresh);
    holdings = fresh;
    renderHoldings();
    updateStats();
    closeModal('steamImportModal');
    let msg = 'Steam import complete — ' + added + ' new item(s)';
    if (merged) msg += ', ' + merged + ' merged into existing holdings';
    toast(msg, 'success');
  } finally {
    _steamImportBusy = false;
    if (btn) { btn.disabled = false; btn.textContent = 'Import Selected'; }
  }
}

// ========================
// STORAGE UNITS (Vault Pro Phase 6 — session 1: connect + enumerate)
// ========================
// Talks to the main-process GC bridge (src/steam-gc.js) via window.cs2vault.gc.
// Session 1: Steam login (password used once, encrypted token persisted), GC
// connect, casket list. Session 2: schema name mapping. Session 3 (this):
// merge into holdings — per-unit or all-units, via src/su-merge-plan.js
// (pure aggregation/dedupe planner) + the v3.6.0 import preview semantics.

let _suBusy = false;

function _suEl(id) { return document.getElementById(id); }
function _suStatus(msg, isErr) {
  const el = _suEl('suStatus');
  if (el) { el.textContent = msg || ''; el.style.color = isErr ? 'var(--red)' : 'var(--text3)'; }
}

function openStorageUnits() {
  const lock = _suEl('suLockPanel');
  const step1 = _suEl('suStep1');
  const step2 = _suEl('suStep2');
  if (!featureUnlocked('storageUnitImport')) {
    if (lock) { lock.innerHTML = proLockPanel('storageUnitImport'); lock.style.display = ''; }
    if (step1) step1.style.display = 'none';
    if (step2) step2.style.display = 'none';
    openModal('storageUnitModal');
    return;
  }
  if (lock) lock.style.display = 'none';
  if (step2) step2.style.display = 'none';
  if (step1) step1.style.display = '';
  const guardRow = _suEl('suGuardRow');
  if (guardRow) guardRow.style.display = 'none';
  _suStatus('');
  openModal('storageUnitModal');
  // If already connected from earlier in this app session, or a saved token
  // exists, surface that instead of asking for a password again.
  if (window.cs2vault.gc) {
    window.cs2vault.gc.status().then(function (st) {
      if (st && st.gc) { _suShowCaskets(st.account); return; }
      const saved = _suEl('suSavedRow');
      if (saved) saved.style.display = (st && st.hasToken) ? '' : 'none';
    }).catch(function () {});
  } else {
    _suStatus('Update in progress — restart the app to enable Storage Units.', true);
  }
}

function closeStorageUnits() {
  closeModal('storageUnitModal');
  // Leave the GC session up while the app runs — reopening the modal is
  // instant and Steam logins are rate-limited. Disconnect is explicit.
}

async function suLogin() {
  if (_suBusy) return;
  const account = (_suEl('suAccount') || {}).value || '';
  const password = (_suEl('suPassword') || {}).value || '';
  if (!account.trim() || !password) { _suStatus('Enter your Steam account name and password.', true); return; }
  _suBusy = true;
  const btn = _suEl('suLoginBtn');
  if (btn) { btn.disabled = true; btn.textContent = 'Connecting…'; }
  _suStatus('Signing in to Steam…');
  try {
    const res = await window.cs2vault.gc.login(account, password);
    _suHandleLoginResult(res);
  } catch (e) {
    _suStatus('Login failed: ' + e.message, true);
  } finally {
    _suBusy = false;
    if (btn) { btn.disabled = false; btn.textContent = 'Connect to Steam'; }
  }
}

async function suUseSaved() {
  if (_suBusy) return;
  _suBusy = true;
  const btn = _suEl('suTokenBtn');
  if (btn) { btn.disabled = true; btn.textContent = 'Connecting…'; }
  _suStatus('Connecting with saved session…');
  try {
    const res = await window.cs2vault.gc.loginToken();
    _suHandleLoginResult(res);
    if (res && res.status === 'error') {
      // Expired/invalid token — fall back to fresh login
      const saved = _suEl('suSavedRow');
      if (saved) saved.style.display = 'none';
    }
  } catch (e) {
    _suStatus('Saved session failed: ' + e.message, true);
  } finally {
    _suBusy = false;
    if (btn) { btn.disabled = false; btn.textContent = 'Connect with saved session'; }
  }
}

function _suHandleLoginResult(res) {
  if (!res) { _suStatus('No response from Steam — try again.', true); return; }
  if (res.status === 'guard') {
    const row = _suEl('suGuardRow');
    const label = _suEl('suGuardLabel');
    if (row) row.style.display = '';
    if (label) label.textContent = res.domain ? ('Steam Guard code (emailed to ' + res.domain + ')') : 'Steam Guard code (mobile authenticator)';
    const btn = _suEl('suLoginBtn');
    if (btn) { btn.textContent = 'Submit code'; btn.onclick = suSubmitGuard; }
    _suStatus(res.message || 'Enter your Steam Guard code to continue.');
    const codeEl = _suEl('suGuardCode');
    if (codeEl) codeEl.focus();
    return;
  }
  if (res.status === 'ok') {
    const pw = _suEl('suPassword');
    if (pw) pw.value = '';
    _suShowCaskets(res.account);
    return;
  }
  if (res.status === 'ok-nogc') {
    _suStatus(res.message || 'Logged in, but the CS2 Game Coordinator did not respond.', true);
    return;
  }
  _suStatus(res.message || 'Steam login failed.', true);
}

async function suSubmitGuard() {
  if (_suBusy) return;
  const code = (_suEl('suGuardCode') || {}).value || '';
  if (!code.trim()) { _suStatus('Enter the Steam Guard code.', true); return; }
  _suBusy = true;
  const btn = _suEl('suLoginBtn');
  if (btn) { btn.disabled = true; btn.textContent = 'Verifying…'; }
  _suStatus('Verifying code…');
  try {
    const res = await window.cs2vault.gc.guard(code);
    _suHandleLoginResult(res);
  } catch (e) {
    _suStatus('Code check failed: ' + e.message, true);
  } finally {
    _suBusy = false;
    if (btn && btn.textContent === 'Verifying…') { btn.disabled = false; btn.textContent = 'Submit code'; }
    else if (btn) { btn.disabled = false; }
  }
}

function _suShowCaskets(account) {
  const step1 = _suEl('suStep1');
  const step2 = _suEl('suStep2');
  if (step1) step1.style.display = 'none';
  if (step2) step2.style.display = '';
  const who = _suEl('suConnectedAs');
  if (who) who.textContent = 'Connected as ' + (account || 'Steam account') + ' — account shows "In-Game: CS2" while this session is open';
  const panel = _suEl('suContentsPanel');
  if (panel) panel.style.display = 'none';
  suLoadCaskets();
}

async function suLoadCaskets() {
  const rows = _suEl('suCasketRows');
  const count = _suEl('suCasketCount');
  if (rows) rows.innerHTML = '';
  if (count) count.textContent = 'Reading storage units…';
  try {
    const res = await window.cs2vault.gc.caskets();
    if (!res || res.status !== 'ok') {
      if (count) count.textContent = (res && res.message) ? res.message : 'Could not read storage units.';
      return;
    }
    if (!res.caskets.length) {
      if (count) count.textContent = 'No storage units found on this account (GC inventory: ' + res.inventoryCount + ' items).';
      return;
    }
    let total = 0;
    res.caskets.forEach(function (c) {
      total += c.count;
      const tr = document.createElement('tr');
      const tdName = document.createElement('td');
      tdName.textContent = c.name;
      const tdCount = document.createElement('td');
      tdCount.style.fontFamily = "'Share Tech Mono',monospace";
      tdCount.textContent = String(c.count);
      const tdBtn = document.createElement('td');
      const btn = document.createElement('button');
      btn.className = 'btn btn-secondary';
      btn.style.padding = '3px 10px';
      btn.style.fontSize = '13px';
      btn.textContent = 'View contents';
      btn.onclick = function () { suViewCasket(c.id, c.name); };
      tdBtn.appendChild(btn);
      tr.appendChild(tdName); tr.appendChild(tdCount); tr.appendChild(tdBtn);
      rows.appendChild(tr);
    });
    if (count) count.textContent = res.caskets.length + ' storage unit(s) · ' + total + ' item(s) inside — invisible to every public inventory tool';
  } catch (e) {
    if (count) count.textContent = 'Error: ' + e.message;
  }
}

async function suViewCasket(casketId, casketName) {
  const panel = _suEl('suContentsPanel');
  const title = _suEl('suContentsTitle');
  const rows = _suEl('suContentsRows');
  if (panel) panel.style.display = '';
  if (title) title.textContent = 'Reading "' + (casketName || 'Storage Unit') + '"…';
  if (rows) rows.innerHTML = '';
  try {
    const res = await window.cs2vault.gc.casketContents(casketId);
    if (!res || res.status !== 'ok') {
      if (title) title.textContent = (res && res.message) ? res.message : 'Could not read the storage unit.';
      _suLastContents = null;
      const ibFail = _suEl('suImportUnitBtn');
      if (ibFail) ibFail.style.display = 'none';
      return;
    }
    _suLastContents = { casketId: casketId, casketName: casketName || 'Storage Unit', items: res.items };
    const ib = _suEl('suImportUnitBtn');
    if (ib) ib.style.display = '';
    // Session 2: group by resolved market_hash_name (raw GC identity is the
    // fallback for anything the schema can't map — e.g. brand-new items
    // before a schema refresh lands).
    const groups = {};
    let unmapped = 0;
    res.items.forEach(function (it) {
      let key, mapped;
      if (it.name) {
        mapped = true;
        key = it.name
          + (it.phase ? ' — ' + it.phase : '')
          + (it.customName ? ' · "' + it.customName + '"' : '');
      } else {
        mapped = false;
        key = 'def ' + it.defIndex
          + (it.paintIndex !== null ? ' · paint ' + it.paintIndex : '')
          + (it.statTrak ? ' · StatTrak' : '')
          + (it.customName ? ' · "' + it.customName + '"' : '');
      }
      if (!groups[key]) groups[key] = { n: 0, mapped: mapped };
      groups[key].n++;
      if (!mapped) unmapped++;
    });
    const entries = Object.keys(groups).map(function (k) { return { key: k, n: groups[k].n, mapped: groups[k].mapped }; });
    entries.sort(function (a, b) { return b.n - a.n; });
    entries.forEach(function (g) {
      const tr = document.createElement('tr');
      const tdK = document.createElement('td');
      tdK.style.fontSize = '13px';
      if (g.mapped) {
        tdK.textContent = g.key;
      } else {
        // unmapped: keep the raw-GC monospace look so it reads as a code, not a name
        tdK.style.fontFamily = "'Share Tech Mono',monospace";
        tdK.style.color = 'var(--text2)';
        tdK.textContent = g.key;
        tdK.title = 'Not in the item schema yet — a schema refresh usually resolves this';
      }
      const tdN = document.createElement('td');
      tdN.style.fontFamily = "'Share Tech Mono',monospace";
      tdN.textContent = String(g.n);
      tr.appendChild(tdK); tr.appendChild(tdN);
      rows.appendChild(tr);
    });
    if (title) {
      title.textContent = '"' + (casketName || 'Storage Unit') + '" — ' + res.items.length + ' item(s), ' + entries.length + ' distinct'
        + (unmapped ? ' · ' + unmapped + ' unmapped' : '');
    }
    const metaEl = _suEl('suSchemaMeta');
    if (metaEl) {
      if (res.schema) {
        const src = res.schema.origin === 'bundled' ? 'bundled snapshot' : (res.schema.origin === 'fetched' ? 'live' : 'cached');
        metaEl.textContent = 'Item names from the CS2 game schema (' + src + (res.schema.generated ? ', ' + res.schema.generated : '') + ') — refreshed automatically.';
      } else {
        metaEl.textContent = 'Item schema unavailable — showing raw GC identities. Check the connection and reopen this unit.';
      }
    }
  } catch (e) {
    if (title) title.textContent = 'Error: ' + e.message;
  }
}

async function suDisconnect() {
  try { await window.cs2vault.gc.logout(); } catch (e) {}
  const step1 = _suEl('suStep1');
  const step2 = _suEl('suStep2');
  if (step2) step2.style.display = 'none';
  if (step1) step1.style.display = '';
  _suStatus('Disconnected. Your saved session (if any) is kept — use "Forget session" to remove it.');
  if (window.cs2vault.gc) {
    window.cs2vault.gc.status().then(function (st) {
      const saved = _suEl('suSavedRow');
      if (saved) saved.style.display = (st && st.hasToken) ? '' : 'none';
    }).catch(function () {});
  }
}

async function suForgetSession() {
  if (!(await confirmDialog({ title: 'Forget Steam session', ok: 'Forget', danger: true, message: 'Remove the saved Steam session from this machine? You will need your password next time.' }))) return;
  try { await window.cs2vault.gc.clearToken(); } catch (e) {}
  const saved = _suEl('suSavedRow');
  if (saved) saved.style.display = 'none';
  toast('Saved Steam session removed', 'info');
}

// ── Import into Holdings (session 3) ────────────────────────────────
// Aggregation + dedupe planning live in src/su-merge-plan.js (pure, loaded
// before app.js). This block is the UI + commit path only. Commit mirrors
// confirmSteamImport (v3.6.0): lots, one FX probe, atomic write, activity log.

let _suLastContents = null;   // { casketId, casketName, items } from suViewCasket
let _suImportRows = [];       // current plan rows (module state, not persisted)
let _suImportMeta = { unmapped: 0, failedUnits: 0, unitCount: 0, unitNames: [] };
let _suImportBusy = false;

function suImportThisUnit() {
  if (!_suLastContents) { toast('Open a storage unit first', 'info'); return; }
  _suOpenImportPreview([_suLastContents]);
}

async function suImportAllUnits() {
  if (_suImportBusy) return;
  if (!isPro()) { toast('Storage-unit import is a Vault Pro feature', 'info'); return; }
  _suImportBusy = true;
  const btn = _suEl('suImportAllBtn');
  if (btn) btn.disabled = true;
  const count = _suEl('suCasketCount');
  try {
    const list = await window.cs2vault.gc.caskets();
    if (!list || list.status !== 'ok' || !list.caskets.length) {
      toast('Could not read the storage unit list', 'error');
      return;
    }
    const batches = [];
    let failed = 0;
    for (let i = 0; i < list.caskets.length; i++) {
      const c = list.caskets[i];
      if (count) count.textContent = 'Reading unit ' + (i + 1) + '/' + list.caskets.length + ' — "' + c.name + '"…';
      try {
        const res = await window.cs2vault.gc.casketContents(c.id);
        if (res && res.status === 'ok') batches.push({ casketName: c.name, items: res.items });
        else failed++;
      } catch (e) { failed++; }
    }
    if (count) count.textContent = list.caskets.length + ' storage unit(s) read' + (failed ? ' · ' + failed + ' failed' : '');
    if (!batches.length) { toast('No storage units could be read', 'error'); return; }
    _suOpenImportPreview(batches, failed);
  } finally {
    _suImportBusy = false;
    if (btn) btn.disabled = false;
  }
}

function _suOpenImportPreview(batches, failedUnits) {
  if (!isPro()) { toast('Storage-unit import is a Vault Pro feature', 'info'); return; }
  const agg = suMergePlan.aggregate(batches);
  if (!agg.rows.length) {
    toast(agg.unmappedCount
      ? 'Nothing importable — all ' + agg.unmappedCount + ' item(s) are unmapped (wait for a schema refresh)'
      : 'The selected storage unit(s) are empty', 'info');
    return;
  }
  _suImportRows = suMergePlan.planMerge(agg.rows, holdings);
  _suImportMeta = {
    unmapped: agg.unmappedCount,
    failedUnits: failedUnits || 0,
    unitCount: batches.length,
    unitNames: batches.map(function (b) { return b.casketName; })
  };
  const dateEl = _suEl('suImportDate');
  if (dateEl && !dateEl.value) dateEl.value = todayStr();
  const note = _suEl('suImportNote');
  if (note) {
    let t = agg.totalItems + ' item(s) across ' + _suImportMeta.unitCount + ' unit(s)';
    if (_suImportMeta.unmapped) t += ' · ' + _suImportMeta.unmapped + ' unmapped item(s) excluded (schema refresh usually resolves these)';
    if (_suImportMeta.failedUnits) t += ' · ⚠ ' + _suImportMeta.failedUnits + ' unit(s) failed to read and are NOT included';
    note.textContent = t;
  }
  renderSuImportPreview();
  openModal('suImportModal');
}

// Preview table — createElement/textContent throughout (names can contain
// quotes and angle brackets).
function renderSuImportPreview() {
  const body = _suEl('suImportRows');
  if (!body) return;
  body.innerHTML = '';
  const TYPES = ['skin', 'case', 'sticker', 'armory', 'knife'];

  _suImportRows.forEach(function (r) {
    const tr = document.createElement('tr');
    if (!r.include) tr.style.opacity = '0.45';

    let td = document.createElement('td');
    td.style.textAlign = 'center';
    const cb = document.createElement('input');
    cb.type = 'checkbox'; cb.checked = r.include;
    cb.addEventListener('change', function () { r.include = cb.checked; tr.style.opacity = cb.checked ? '1' : '0.45'; updateSuImportCount(); });
    td.appendChild(cb); tr.appendChild(td);

    td = document.createElement('td');
    td.textContent = r.displayName;
    td.title = r.displayName + ' — in: ' + r.caskets.join(', ');
    td.style.maxWidth = '260px'; td.style.overflow = 'hidden'; td.style.textOverflow = 'ellipsis'; td.style.whiteSpace = 'nowrap';
    tr.appendChild(td);

    td = document.createElement('td');
    const badge = document.createElement('span');
    badge.style.fontSize = '13px';
    badge.style.padding = '2px 6px'; badge.style.borderRadius = '4px'; badge.style.whiteSpace = 'nowrap';
    if (r.status === 'new') { badge.textContent = 'New'; badge.style.background = 'rgba(34,197,94,0.12)'; badge.style.color = 'var(--green,#22c55e)'; }
    else if (r.status === 'more') { badge.textContent = '+' + (r.storageQty - r.existingQty) + ' more'; badge.title = 'You track ' + r.existingQty + ', storage holds ' + r.storageQty + ' — importing the difference as a new lot'; badge.style.background = 'rgba(234,179,8,0.12)'; badge.style.color = '#eab308'; }
    else { badge.textContent = 'Already tracked'; badge.title = 'Already in holdings (' + r.existingQty + ' tracked, ' + r.storageQty + ' in storage)'; badge.style.background = 'rgba(148,163,184,0.12)'; badge.style.color = 'var(--text2)'; }
    td.appendChild(badge);
    if (r.sharedMatch) {
      const warn = document.createElement('span');
      warn.textContent = ' ⚠';
      warn.title = 'Several phase variants match the same tracked position — check quantities manually';
      td.appendChild(warn);
    }
    tr.appendChild(td);

    td = document.createElement('td');
    const sel = document.createElement('select');
    sel.style.fontSize = '13px'; sel.style.padding = '0 8px';
    TYPES.forEach(function (t) {
      const o = document.createElement('option');
      o.value = t; o.textContent = t.charAt(0).toUpperCase() + t.slice(1);
      sel.appendChild(o);
    });
    sel.value = r.type;
    sel.addEventListener('change', function () { r.type = sel.value; });
    td.appendChild(sel); tr.appendChild(td);

    td = document.createElement('td');
    const qtyIn = document.createElement('input');
    qtyIn.type = 'number'; qtyIn.min = '1'; qtyIn.step = '1'; qtyIn.value = r.importQty;
    qtyIn.style.width = '84px'; qtyIn.style.fontSize = '13px'; qtyIn.style.padding = '0 8px';
    qtyIn.title = 'Storage holds ' + r.storageQty;
    qtyIn.addEventListener('input', function () { r.importQty = parseInt(qtyIn.value) || 0; });
    td.appendChild(qtyIn); tr.appendChild(td);

    td = document.createElement('td');
    const prIn = document.createElement('input');
    prIn.type = 'number'; prIn.min = '0'; prIn.step = '0.01'; prIn.placeholder = 'default';
    prIn.value = r.price;
    prIn.style.width = '100px'; prIn.style.fontSize = '13px'; prIn.style.padding = '0 8px';
    prIn.title = 'Buy price per unit — leave blank to use the default above';
    prIn.addEventListener('input', function () { r.price = prIn.value; });
    td.appendChild(prIn); tr.appendChild(td);

    body.appendChild(tr);
  });
  updateSuImportCount();
}

function suImportToggleAll(checked) {
  _suImportRows.forEach(function (r) { r.include = !!checked; });
  renderSuImportPreview();
}

function updateSuImportCount() {
  const el = _suEl('suImportCount');
  if (!el) return;
  const inc = _suImportRows.filter(function (r) { return r.include && r.importQty > 0; });
  const units = inc.reduce(function (s, r) { return s + r.importQty; }, 0);
  el.textContent = inc.length + ' item type(s) · ' + units + ' unit(s) selected';
}

async function confirmSuImport() {
  if (_suImportBusy) return;
  if (!isPro()) { toast('Storage-unit import is a Vault Pro feature', 'info'); return; }
  const rows = _suImportRows.filter(function (r) { return r.include && r.importQty > 0; });
  if (!rows.length) { toast('Nothing selected to import', 'info'); return; }

  const defPriceRaw = (_suEl('suImportPrice') || {}).value;
  const defPrice = parseFloat(defPriceRaw);
  const ccy = (_suEl('suImportCcy') || {}).value || 'GBP';
  const date = (_suEl('suImportDate') || {}).value || todayStr();

  const missing = rows.filter(function (r) { return !(parseFloat(r.price) > 0) && !(defPrice > 0); });
  if (missing.length) { toast('Set a default buy price (or fill in every selected row)', 'error'); return; }

  _suImportBusy = true;
  const btn = _suEl('suImportConfirmBtn');
  if (btn) { btn.disabled = true; btn.textContent = 'Importing…'; }
  try {
    const probe = await toBaseGBP(1, ccy, date);
    if (!probe) { toast('FX rate unavailable for ' + ccy + ' — nothing imported', 'error'); return; }
    const fxRate = probe.fxRate;

    const provenance = _suImportMeta.unitCount === 1
      ? 'Imported from storage unit "' + _suImportMeta.unitNames[0] + '"'
      : 'Imported from ' + _suImportMeta.unitCount + ' storage units';

    // ATOMIC WRITE: re-read storage immediately before mutating (v2.4.3 pattern)
    const fresh = loadData();
    let added = 0, merged = 0;

    rows.forEach(function (r) {
      const perUnitEntered = (parseFloat(r.price) > 0) ? parseFloat(r.price) : defPrice;
      const baseGBP = +(perUnitEntered * fxRate).toFixed(6);
      const target = r.existingId ? fresh.find(function (h) { return h.id === r.existingId; }) : null;

      if (target) {
        const before = _logSnapshot(target);
        ensureLots(target);
        target.lots.push(makeLot(r.importQty, baseGBP, date, ccy, fxRate, perUnitEntered));
        recalcHoldingFromLots(target);
        const mergeNote = '+' + r.importQty + ' via storage-unit import on ' + date;
        target.notes = target.notes ? target.notes + ' | ' + mergeNote : mergeNote;
        const diff = _logDiff(before, _logSnapshot(target));
        logActivity('edit', 'holding', _logSnapshot(target),
          diff.length ? diff : [{ field: 'Storage-unit import', from: '', to: '+' + r.importQty }]);
        merged++;
      } else {
        const item = {
          id: uid(),
          name: r.displayName,
          type: r.type,
          qty: r.importQty,
          buyPrice: baseGBP,
          buyDate: date,
          marketHash: r.marketHash,
          notes: provenance,
          origCurrency: ccy, origAmount: perUnitEntered, fxRate: fxRate,
          prices: null
        };
        item.lots = [ makeLot(item.qty, item.buyPrice, date, ccy, fxRate, perUnitEntered) ];
        fresh.push(item);
        logActivity('add', 'holding', _logSnapshot(item), null);
        added++;
      }
    });

    saveData(fresh);
    holdings = fresh;
    renderHoldings();
    updateStats();
    closeModal('suImportModal');
    let msg = 'Storage-unit import complete — ' + added + ' new item(s)';
    if (merged) msg += ', ' + merged + ' merged into existing holdings';
    toast(msg, 'success');
  } finally {
    _suImportBusy = false;
    if (btn) { btn.disabled = false; btn.textContent = 'Import Selected'; }
  }
}

// ========================
// UTILS
// ========================
// In-app replacement for the native confirm() box. Resolves true or false.
// Cancel has the focus on destructive questions, so a stray Enter is harmless.
let _confirmDone = null;
function confirmDialog(opts) {
  if (_confirmDone) _confirmDone(false);
  const overlay = document.getElementById('confirmModal');
  const ok = document.getElementById('confirmOk');
  const cancel = document.getElementById('confirmCancel');
  const before = document.activeElement;
  document.getElementById('confirmTitle').textContent = opts.title;
  document.getElementById('confirmMessage').textContent = opts.message;
  ok.textContent = opts.ok;
  ok.className = 'btn ' + (opts.danger ? 'btn-danger' : 'btn-primary');
  overlay.classList.add('open');
  (opts.danger ? cancel : ok).focus();
  return new Promise(resolve => {
    const onKey = e => {
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); done(false); }
      else if (e.key === 'Tab') { e.preventDefault(); (document.activeElement === ok ? cancel : ok).focus(); }
    };
    const done = result => {
      _confirmDone = null;
      document.removeEventListener('keydown', onKey, true);
      ok.onclick = cancel.onclick = overlay.onclick = null;
      overlay.classList.remove('open');
      if (before && before.focus) before.focus();
      resolve(result);
    };
    _confirmDone = done;
    document.addEventListener('keydown', onKey, true);
    ok.onclick = () => done(true);
    cancel.onclick = () => done(false);
    overlay.onclick = e => { if (e.target === overlay) done(false); };
  });
}
function openModal(id){document.getElementById(id).classList.add('open');}
function closeModal(id){document.getElementById(id).classList.remove('open');}
// Bottom right, click to dismiss. Errors stay longer, and the timer waits while the mouse is over it.
function toast(msg, type = 'info') {
  const c = document.getElementById('toastContainer');
  const t = document.createElement('button');
  t.className = `toast ${type}`;
  t.title = 'Dismiss';
  t.innerHTML = `<span>${{ success: '✓', error: '✕', info: 'ℹ' }[type]}</span><span></span>`;
  t.lastChild.textContent = msg;   // item names go in here, so never as HTML
  let timer;
  const wait = () => { timer = setTimeout(() => t.remove(), type === 'error' ? 9000 : 4500); };
  t.onmouseenter = () => clearTimeout(timer);
  t.onmouseleave = wait;
  t.onclick = () => t.remove();
  c.appendChild(t);
  while (c.children.length > 4) c.firstChild.remove();
  wait();
}

// Global error surfacing (v2.7.1) — uncaught errors used to die silently in the
// console; now they toast on screen (throttled so an error loop can't spam)
let _lastErrToast = { msg: '', ts: 0 };
function surfaceError(prefix, e) {
  const msg = (e && (e.message || e.reason && e.reason.message)) || String(e);
  console.error(`[${prefix}]`, e);
  const now = Date.now();
  if (_lastErrToast.msg === msg && now - _lastErrToast.ts < 10000) return;
  _lastErrToast = { msg, ts: now };
  try { toast(`${prefix}: ${msg}`, 'error'); } catch(_) {}
}
window.addEventListener('error', ev => surfaceError('Error', ev.error || ev));
window.addEventListener('unhandledrejection', ev => surfaceError('Async error', ev.reason || ev));
function uid(){return Date.now().toString(36)+Math.random().toString(36).slice(2);}
function escHtml(s){return String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;').replace(/'/g,'&#39;');}
function localDateStr(d){return d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0');}
// v3.6.3: local date, not UTC — toISOString() meant that between midnight and
// 1am BST "today" was still yesterday, so snapshots, value-history points and
// prefilled buy/sell dates could land on the wrong day
function todayStr(){return localDateStr(new Date());}
function timeAgo(ts){const d=(Date.now()-ts)/60000;if(d<1)return 'just now';if(d<60)return`${Math.floor(d)}m ago`;if(d<1440)return`${Math.floor(d/60)}h ago`;return`${Math.floor(d/1440)}d ago`;}

// Modals stay open on backdrop click — close only via the ✕, Cancel, or Save buttons.
// (Price-history chart modal is exempt: backdrop click still dismisses it.)

// ========================
// WINDOWS + KEYBOARD
// ========================
// Every window: puts the cursor in the first box when it opens, notices typing, and
// gives the focus back when it closes. Esc closes it, and asks first if you had typed.
const READ_ONLY_WINDOWS = ['priceHistoryModal', 'cashOutModal', 'bulkSellModal', 'activityLogModal', 'keysModal'];
const FIRST_BOX = { sellModal: '#sellPrice', listModal: '#listPrice' };
let _typedIn = new Set();
let _lastOutside = null;   // what had the focus before a window opened
document.addEventListener('focusin', e => { if (!e.target.closest('.modal-overlay')) _lastOutside = e.target; });
// Some windows sit after the scripts in index.html, so wait for the whole page
document.addEventListener('DOMContentLoaded', () => document.querySelectorAll('.modal-overlay').forEach(o => {
  if (o.id === 'confirmModal') return;
  if (o.id === 'priceHistoryModal') o.addEventListener('click', e => { if (e.target === o) closePriceHistoryModal(); });
  let open = false;
  o.addEventListener('input', () => _typedIn.add(o.id));
  new MutationObserver(() => {
    const now = o.classList.contains('open');
    if (now === open) return;
    open = now;
    _typedIn.delete(o.id);
    if (!now) { if (_lastOutside && document.contains(_lastOutside) && !topWindow()) _lastOutside.focus({ preventScroll: true }); return; }
    if (o.contains(document.activeElement)) return;   // the window picked its own box
    const shown = [...o.querySelectorAll(FIRST_BOX[o.id] || '.modal-body input:not([type=hidden]):not([type=checkbox]), .modal-body select, .modal-body textarea')].find(x => x.offsetParent && !x.disabled);
    const el = shown || o.querySelector('.modal-close');
    if (el) el.focus();
  }).observe(o, { attributes: true, attributeFilter: ['class'] });
}));
function topWindow() {
  const all = [...document.querySelectorAll('.modal-overlay.open')];
  return all.length ? all[all.length - 1] : null;
}
async function escapeWindow(o) {
  const x = o.querySelector('.modal-close');
  if (!x) return;                                  // first-run setup has no close button
  if (_typedIn.has(o.id) && !READ_ONLY_WINDOWS.includes(o.id) &&
      !await confirmDialog({ title: 'Close without saving?', message: 'What you typed here will be lost.', ok: 'Close it', danger: true })) return;
  x.click();
}
function focusSearch() {
  if (!['history', 'holdings'].includes(document.body.dataset.tab)) goTab('holdings');
  const el = document.getElementById(document.body.dataset.tab === 'history' ? 'histSearch' : 'searchInput');
  el.focus();
  el.select();
}
document.addEventListener('keydown', e => {
  if (e.defaultPrevented || document.getElementById('confirmModal').classList.contains('open')) return;
  const win = topWindow(), el = e.target, ctrl = e.ctrlKey || e.metaKey;
  if (win) {
    if (e.key === 'Escape') { if (!document.querySelector('.steam-ac-dd.open')) { e.preventDefault(); escapeWindow(win); } }
    else if (e.key === 'Enter' && ctrl) { const b = win.querySelector('.modal-footer .btn-primary'); if (b && !b.disabled && b.offsetParent) { e.preventDefault(); b.click(); } }
    else if (e.key === 'Tab') {
      const f = [...win.querySelectorAll('button,input,select,textarea,summary,a[href]')].filter(x => x.offsetParent && !x.disabled);
      if (!f.length) return;
      const first = f[0], last = f[f.length - 1];
      if (e.shiftKey && el === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && el === last) { e.preventDefault(); first.focus(); }
    }
    return;
  }
  if (ctrl && e.key.toLowerCase() === 'f') { e.preventDefault(); focusSearch(); return; }
  if (e.key === 'Escape' && el.type === 'search') { if (el.value) { el.value = ''; el.dispatchEvent(new Event('input')); } else el.blur(); e.preventDefault(); return; }
  if (ctrl || e.altKey || el.closest('input,select,textarea')) return;
  const add = { skins: openAddSkinModal, selling: () => openOrderModal() }[document.body.dataset.tab] || openAddModal;
  const key = e.key.toLowerCase();
  if (key >= '1' && key <= '6' && key.length === 1) goTab(TABS[key - 1]);
  else if (key === '/') focusSearch();
  else if (key === 'n') add();
  else if (key === 'r' && !e.repeat) refreshAllPrices();
  else if (key === '?') openModal('keysModal');
  else return;
  e.preventDefault();
});

// Analytics: jump to a section, and keep long tables short until asked
function jumpTo(btn) { document.getElementById(btn.dataset.to).scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' }); }
window.addEventListener('scroll', () => {
  if (document.body.dataset.tab !== 'analytics') return;
  const btns = [...document.querySelectorAll('#jumpBar button')];
  const edge = document.getElementById('jumpBar').getBoundingClientRect().bottom + 40;
  const atEnd = window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 4;
  const cur = atEnd ? btns[btns.length - 1] : btns.filter(b => document.getElementById(b.dataset.to).getBoundingClientRect().top <= edge).pop();
  btns.forEach(b => b.classList.toggle('active', b === cur));
}, { passive: true });
const _unfolded = {};
const FOLD_AT = 6;
function foldRows(tbodyId, what) {
  const body = document.getElementById(tbodyId);
  const rows = [...body.rows];
  if (rows.length <= FOLD_AT + 1) return;
  if (!_unfolded[tbodyId]) rows.slice(FOLD_AT).forEach(r => { r.style.display = 'none'; });
  const tr = body.insertRow();
  tr.className = 'fold';
  tr.innerHTML = '<td colspan="' + rows[0].cells.length + '"><button class="link">' + (_unfolded[tbodyId] ? 'Show fewer' : 'Show all ' + rows.length + ' ' + what) + '</button></td>';
  tr.querySelector('button').onclick = () => {
    _unfolded[tbodyId] = !_unfolded[tbodyId];
    rows.forEach((r, i) => { r.style.display = _unfolded[tbodyId] || i < FOLD_AT ? '' : 'none'; });
    tr.remove();
    foldRows(tbodyId, what);
  };
}

// ========================
// INIT
// ========================

// ---- Install-state detection (Phase 4a) -------------------------------------
// A genuinely FRESH install must start EMPTY — never seeded with the developer's
// personal portfolio. An EXISTING user (Rudi's machine, or anyone who already
// has data) keeps every byte and is silently marked onboarded.
//
// Detection runs ONCE, before any seeding. The rule:
//   - If cs2vault_install_state is already set → honour it (idempotent).
//   - Else if any real user data exists (holdings / history / skins / snapshots)
//     → this is a pre-existing user upgrading into v3.1.0. Mark 'existing' and
//       'onboarded' so we never wipe them and never show the wizard.
//   - Else (no install-state, no data) → 'fresh'. Seeding is suppressed and the
//     onboarding wizard runs on first paint.
const INSTALL_STATE_KEY = 'cs2vault_install_state';   // 'fresh' | 'existing'
const ONBOARDED_KEY      = 'cs2vault_onboarded';       // 'true' once done/skipped

function _hasAnyUserData() {
  const keys = ['cs2vault_holdings','cs2vault_history','cs2vault_skins','cs2vault_snapshots'];
  for (const k of keys) {
    try {
      const arr = JSON.parse(window._store[k] || '[]');
      if (Array.isArray(arr) && arr.length) return true;
    } catch (e) {}
  }
  // An API key also indicates a real, configured install.
  if ((window._store['cs2vault_apikey'] || '').trim()) return true;
  return false;
}

// Computed once per launch and cached for the rest of init.
let _isFreshInstall = false;

function detectInstallState() {
  const stored = window._store[INSTALL_STATE_KEY];
  if (stored === 'fresh' || stored === 'existing') {
    _isFreshInstall = (stored === 'fresh');
    return;
  }
  if (_hasAnyUserData()) {
    // Pre-existing user upgrading in — protect their data, skip the wizard.
    window._storeSet(INSTALL_STATE_KEY, 'existing');
    window._storeSet(ONBOARDED_KEY, 'true');
    _isFreshInstall = false;
  } else {
    window._storeSet(INSTALL_STATE_KEY, 'fresh');
    _isFreshInstall = true;
  }
}

function isFreshInstall() { return _isFreshInstall; }
function hasOnboarded() { return window._store[ONBOARDED_KEY] === 'true'; }

// API key loaded inside initApp() after store is ready

// One-off upgrades to data the user already has. RULE: start-up code may correct
// saved records but must NEVER add, remove or replace any. (Until v3.13.1 this
// re-added a built-in portfolio on every launch, so sold items came back.)
function migrateStoredData() {
  if (isFreshInstall()) return;
  const existingH = JSON.parse(window._store['cs2vault_holdings'] || '[]');
  let changed = false;
  // Migration (v2.5.1): Elemental Craft papers have no "(Holo)" variant on Steam -
  // fix wrongly-stored market hashes so the Steam lookup hits first time (no strip-retry needed)
  const HASH_FIXES = {
    'Sticker | Bolt Strike (Holo)': 'Sticker | Bolt Strike',
    'Sticker | Bolt Charge (Holo)': 'Sticker | Bolt Charge',
    'Sticker | Boom Trail (Holo)':  'Sticker | Boom Trail',
    'Sticker | High Heat (Holo)':   'Sticker | High Heat',
  };
  existingH.forEach(h => {
    if (h.marketHash && HASH_FIXES[h.marketHash]) {
      console.log('[Migration] Fixing market hash: ' + h.marketHash + ' -> ' + HASH_FIXES[h.marketHash]);
      h.marketHash = HASH_FIXES[h.marketHash];
      changed = true;
    }
  });
  if (changed) {
    window._storeSet('cs2vault_holdings', JSON.stringify(existingH));
    holdings = existingH;
  }

  const existingT = JSON.parse(window._store['cs2vault_history'] || '[]');
  let tChanged = false;
  // Migration: backfill missing platform on older records (infer from fee rate).
  // 15% fee = Steam Market sale (excluded from CGT); anything else = CSFloat.
  existingT.forEach(t => {
    if (!t.platform) {
      t.platform = (t.feePercent != null && t.feePercent >= 13) ? 'steam' : 'csfloat';
      tChanged = true;
    }
  });
  if (tChanged) {
    window._storeSet('cs2vault_history', JSON.stringify(existingT));
    tradeHistory = existingT;
  }

  // Migration (v2.9.0): backfill FX provenance on all stored records.
  // Everything stored to date is GBP-native, so this is lossless:
  // origCurrency 'GBP', fxRate 1, origAmount = the stored GBP figure.
  try {
    let fxChanged = false;
    const backfill = (rec, amountField) => {
      if (rec && rec.origCurrency == null && rec[amountField] != null) {
        rec.origCurrency = 'GBP'; rec.fxRate = 1; rec.origAmount = rec[amountField];
        return true;
      }
      return false;
    };
    const hArr = JSON.parse(window._store['cs2vault_holdings'] || '[]');
    let hChanged = false;
    hArr.forEach(h => { if (backfill(h, 'buyPrice')) hChanged = true; });
    if (hChanged) { window._storeSet('cs2vault_holdings', JSON.stringify(hArr)); holdings = hArr; fxChanged = true; }

    const sArr = JSON.parse(window._store['cs2vault_skins'] || 'null');
    if (Array.isArray(sArr)) {
      let sChanged = false;
      sArr.forEach(s => { if (backfill(s, 'buyPrice')) sChanged = true; });
      if (sChanged) { window._storeSet('cs2vault_skins', JSON.stringify(sArr)); skins = sArr; fxChanged = true; }
    }

    const tArr = JSON.parse(window._store['cs2vault_history'] || '[]');
    let tFxChanged = false;
    tArr.forEach(t => { if (backfill(t, 'sellPrice')) tFxChanged = true; });
    if (tFxChanged) { window._storeSet('cs2vault_history', JSON.stringify(tArr)); tradeHistory = tArr; fxChanged = true; }

    if (fxChanged) console.log('[Migration] v2.9.0 FX provenance backfilled (GBP, rate 1)');
  } catch(e) { console.warn('[Migration] FX backfill failed:', e); }

  // Migration (v2.10.0): give every holding a lots[] array (Phase 2 cost basis).
  // Lossless — a holding without lots becomes a single lot from its existing
  // buyPrice/qty/buyDate + FX provenance. Lots become the source of truth for
  // tax; buyPrice/qty remain as the derived weighted-average mirror.
  try {
    const hArr = JSON.parse(window._store['cs2vault_holdings'] || '[]');
    let lotsChanged = false;
    hArr.forEach(h => {
      if (!Array.isArray(h.lots) || !h.lots.length) {
        h.lots = [ makeLot(h.qty, h.buyPrice, h.buyDate, h.origCurrency, h.fxRate, h.origAmount) ];
        lotsChanged = true;
      }
    });
    if (lotsChanged) {
      window._storeSet('cs2vault_holdings', JSON.stringify(hArr));
      holdings = hArr;
      console.log('[Migration] v2.10.0 lots backfilled on ' + hArr.length + ' holdings');
    }
  } catch(e) { console.warn('[Migration] lots backfill failed:', e); }
}
function initApp() {
  try { detectInstallState(); }        catch(e) { console.warn('[initApp] detectInstallState:', e); }
  // Vault Pro (Phase 4b): begin the no-card trial on a genuinely fresh install.
  try { ensureTrialStarted(); }        catch(e) { console.warn('[initApp] ensureTrialStarted:', e); }
  try { holdings     = loadData(); }      catch(e) { console.warn('[initApp] loadData:', e); holdings = []; }
  try { tradeHistory = loadHistory(); }   catch(e) { console.warn('[initApp] loadHistory:', e); tradeHistory = []; }
  // Load play skins AFTER initStore so window._store is populated
  try {
    const storedSkins = loadSkins();
    skins = storedSkins || [];
    if (!storedSkins) saveSkins(skins);
    // One-time fix: patch Number K market hash and type if stored with old bare name
    let skinsPatched = false;
    skins.forEach(s => {
      if (s.id === 'skin010' || s.marketHash === 'Number K') {
        if (s.marketHash !== 'Number K | The Professionals') { s.marketHash = 'Number K | The Professionals'; skinsPatched = true; }
        if (s.type !== 'agent') { s.type = 'agent'; skinsPatched = true; }
      }
    });
    if (skinsPatched) saveSkins(skins);
  } catch(e) { console.warn('[initApp] loadSkins:', e); skins = []; }
  try { migrateStoredData(); }            catch(e) { console.warn('[initApp] migrateStoredData:', e); }
  try { populateCcySelects(); }           catch(e) { console.warn('[initApp] populateCcySelects:', e); }
  // Display currency: async — re-renders money-bearing views once the rate lands (GBP = instant)
  try { initDisplayCurrency().then(() => { if (_displayCcy !== 'GBP') { try { renderHoldings(); updateStats(); renderSkins(); } catch(e){} } }); } catch(e) { console.warn('[initApp] initDisplayCurrency:', e); }
  try { renderHoldings(); }               catch(e) { console.warn('[initApp] renderHoldings:', e); }
  try { updateStats(); }                  catch(e) { console.warn('[initApp] updateStats:', e); }
  try { checkApiStatus(); }               catch(e) { console.warn('[initApp] checkApiStatus:', e); }
  try { checkTargetsOnLoad(); }           catch(e) { console.warn('[initApp] checkTargetsOnLoad:', e); }
  try { cleanupSnapshotArtifacts(); }     catch(e) { console.warn('[initApp] cleanupSnapshotArtifacts:', e); }
  try { checkAutoSnapshot(); }            catch(e) { console.warn('[initApp] checkAutoSnapshot:', e); }
  try { seedValueHistoryFromSnapshots(); } catch(e) { console.warn('[initApp] seedValueHistory:', e); }
  try { recordValueSnapshot(); }          catch(e) { console.warn('[initApp] recordValueSnapshot:', e); }
  try { pruneValueHistory(); }            catch(e) { console.warn('[initApp] pruneValueHistory:', e); }
  try { prunePriceLog(); }                catch(e) { console.warn('[initApp] prunePriceLog:', e); }
  try { pruneCaseSupply(); }              catch(e) { console.warn('[initApp] pruneCaseSupply:', e); }
  try { initSteamAutocomplete(); }        catch(e) { console.warn('[initApp] initSteamAutocomplete:', e); }
  try { initAutoRefresh(); }              catch(e) { console.warn('[initApp] initAutoRefresh:', e); }
  try {
    const arEl = document.getElementById('settingsAutoRefresh');
    if (arEl) arEl.value = String(getAutoRefreshHours());
  } catch(e) { console.warn('[initApp] autoRefresh dropdown:', e); }
  try { syncCostBasisSettingsUI(); } catch(e) { console.warn('[initApp] costBasis UI:', e); }
  // Pro tier UI sync — reflect override state and lock state across Settings.
  try { syncProUI(); }            catch(e) { console.warn('[initApp] syncProUI:', e); }
  // Vault Pro (Phase 4b): re-validate a stored licence in the background. Never
  // blocks the UI; honours the offline-grace window on any network failure.
  try { refreshLicenceIfDue().catch(()=>{}); } catch(e) { console.warn('[initApp] refreshLicence:', e); }
  try { syncDisplayCcyLock(); }   catch(e) { console.warn('[initApp] displayCcyLock:', e); }
  try { syncJurisdictionLock(); } catch(e) { console.warn('[initApp] jurisdictionLock:', e); }
  // First-run onboarding wizard — only on a genuinely fresh install, once.
  try { maybeStartOnboarding(); } catch(e) { console.warn('[initApp] onboarding:', e); }
  if (typeof window.cs2vault !== 'undefined') {
    window.cs2vault.version().then(v => { document.title = `CS2 Vault v${v}`; }).catch(() => {});
    // Auto-updater listeners — silent download bar + auto-restart
    if (window.cs2vault.updater) {
      window.cs2vault.updater.onStatus((status, detail) => {
        const bar = document.getElementById('updateBar');
        const label = document.getElementById('updateBarLabel');
        if (!bar || !label) return;
        if (status === 'available') {
          label.textContent = 'Downloading update v' + detail + '...';
          bar.classList.add('show');
        } else if (status === 'ready') {
          label.textContent = 'Update ready — restarting in ';
          const fill = document.getElementById('updateBarFill');
          const countdown = document.getElementById('updateBarCountdown');
          if (fill) fill.style.width = '100%';
          if (countdown) countdown.textContent = '3s';
          let secs = 3;
          const tick = setInterval(() => {
            secs--;
            if (secs <= 0) {
              clearInterval(tick);
              if (countdown) countdown.textContent = '0s';
              window.cs2vault.updater.install();
            } else {
              if (countdown) countdown.textContent = secs + 's';
            }
          }, 1000);
        } else if (status === 'up-to-date' || status === 'error') {
          bar.classList.remove('show');
          if (status === 'error') console.warn('[Updater] Error:', detail);
        }
      });
      window.cs2vault.updater.onProgress((pct) => {
        const fill = document.getElementById('updateBarFill');
        const label = document.getElementById('updateBarLabel');
        if (fill) fill.style.width = pct + '%';
        if (label && label.textContent.indexOf('restarting') === -1) {
          label.textContent = 'Downloading update... ' + pct + '%';
        }
      });
    }
  }
  console.log('[App] Initialised — holdings:', holdings.length, 'trades:', tradeHistory.length);
}
