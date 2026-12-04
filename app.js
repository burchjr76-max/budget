// My Budget: the part of the app that runs on your phone's browser.
// It asks Code.gs (in your Google account) for your data and does all the adding-up here.
// The address of your Google part is set in config.js.
'use strict';

// ---------- small helpers ----------
const $ = (s, el = document) => el.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const money = (n, cents = true) => (n < -0.004 ? '-' : '') + '$' + Math.abs(n).toLocaleString('en-CA',
  { minimumFractionDigits: cents ? 2 : 0, maximumFractionDigits: cents ? 2 : 0 });
const pct = n => (isFinite(n) ? Math.round(n) : 0) + '%';
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const PER_YEAR = { weekly: 52, biweekly: 26, semimonthly: 24, monthly: 12 };
const FREQ_LABEL = { weekly: 'every week', biweekly: 'every 2 weeks', semimonthly: 'twice a month', monthly: 'once a month' };
const PALETTE = ['#d9534f', '#e8913a', '#d4b106', '#4caf7a', '#2f9fb0', '#3b6fd1', '#7b5cc4', '#c2549b', '#8d6e63', '#607d8b'];
const KIND_LABEL = { expense: 'Spending', income: 'Income', savings: 'Savings', debt: 'Credit card payment', ignore: 'Ignore (own transfers)' };

let D = null;               // all data from the server
const S = { tab: 'dashboard', period: 'month', range: 'cur', spendN: 6, txSearch: '', txCat: '', txMonth: '', remember: true };

function ymd(d) { return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); }
function parseD(s) { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); }
function addDays(s, n) { const d = parseD(s); d.setDate(d.getDate() + n); return ymd(d); }
const today = () => D.today;
function weekKey(s) { const d = parseD(s); d.setDate(d.getDate() - ((d.getDay() + 6) % 7)); return ymd(d); } // weeks start Monday
const monthKey = s => s.slice(0, 7);
const periodKey = (s, p) => p === 'week' ? weekKey(s) : monthKey(s);
function periodEnd(k, p) {
  if (p === 'week') return addDays(k, 6);
  const [y, m] = k.split('-').map(Number); return ymd(new Date(y, m, 0));
}
function periodLabel(k, p, long) {
  if (p === 'week') { const d = parseD(k); return (long ? 'Week of ' : '') + MONTHS[d.getMonth()] + ' ' + d.getDate(); }
  const [y, m] = k.split('-').map(Number); return MONTHS[m - 1] + ' ' + y;
}
function lastPeriods(p, n) {
  const out = [];
  if (p === 'week') { const w = weekKey(today()); for (let i = n - 1; i >= 0; i--) out.push(addDays(w, -7 * i)); }
  else { const [y, m] = today().split('-').map(Number); for (let i = n - 1; i >= 0; i--) out.push(ymd(new Date(y, m - 1 - i, 1)).slice(0, 7)); }
  return out;
}
function fmtDate(s) { const d = parseD(s); return MONTHS[d.getMonth()] + ' ' + d.getDate() + ', ' + d.getFullYear(); }

// ---------- talking to the server ----------
const SERVER = (window.BUDGET_SERVER_URL || '').trim();
// No Google address in config.js? Then everything is kept in this browser (see local.js).
const LOCAL = !SERVER || /PASTE/.test(SERVER);
const TOKEN_KEY = 'myBudgetToken';
const getToken = () => { try { return localStorage.getItem(TOKEN_KEY) || ''; } catch (e) { return ''; } };
const setToken = t => { try { t ? localStorage.setItem(TOKEN_KEY, t) : localStorage.removeItem(TOKEN_KEY); } catch (e) { } };
async function api(path, body) {
  if (LOCAL) {
    if (!Local.unlocked()) { showLogin(); throw new Error('Please log in'); }
    const j = await Local.run(path, body);
    if (j && j.data) D = j.data;
    return j ? j.result : null;
  }
  let r;
  try {
    r = await fetch(SERVER, { method: 'POST', body: JSON.stringify({ path, body: body || {}, token: getToken() }) });
  } catch (e) { throw new Error("Can't reach your Google sheet. Check your internet connection and the address in config.js."); }
  const j = await r.json().catch(() => null);
  if (!j) throw new Error('Google sent back something unexpected. Did you deploy the Apps Script as a Web app with access "Anyone"?');
  if (j.error === 'LOGIN') { setToken(''); showLogin(); throw new Error('Please log in'); }
  if (j.error) throw new Error(j.error);
  if (j.data) D = j.data;
  return j.result;
}
function toast(msg, err) {
  const t = $('#toast'); t.textContent = msg; t.className = err ? 'err' : ''; t.hidden = false;
  clearTimeout(toast.t); toast.t = setTimeout(() => (t.hidden = true), err ? 7000 : 3500);
}
function busy(on) { document.body.classList.toggle('busy', !!on); }
async function load() {
  busy(true);
  try {
    await api('/api/data');
    // Once, after the smarter sorting arrived: try again on everything still Uncategorized.
    if (localStorage.getItem('myBudgetSortV') !== '2' && (D.transactions || []).some(t => t.category === 'Uncategorized' && !t.category_locked)) {
      const r = await api('/api/recategorize', { only_uncategorized: true });
      localStorage.setItem('myBudgetSortV', '2');
      if (r && r.changed) setTimeout(() => toast(`Sorted ${r.changed} transaction(s) that were Uncategorized.`), 300);
    }
    render();
  } finally { busy(false); }
}
async function setCat(el) {
  let category = el.value;
  if (category === '__new') {
    const name = (prompt('Name for the new category (for example: Fishing, Pets, Kids):') || '').trim();
    if (!name) { render(); return; }
    const found = D.categories.find(c => c.name.toLowerCase() === name.toLowerCase());
    if (/^__/.test(name)) { toast("A category name can't start with __", true); render(); return; }
    if (found) category = found.name;
    else {
      const tx = D.transactions.find(t => t.id === +el.dataset.id);
      try { await api('/api/category/save', { name, kind: tx && tx.is_credit ? 'income' : 'expense', goal: '', goal_period: 'month', keywords: '' }); }
      catch (e) { toast(e.message, true); render(); return; }
      category = name;
    }
  }
  act('/api/transaction/category', { id: +el.dataset.id, category, remember: S.remember },
    r => r.changed > 1 ? `Changed ${r.changed} transactions: this store, plus others I could now sort. I'll remember it.` : 'Category changed').catch(() => {});
}
async function act(path, body, okMsg) {
  busy(true);
  try { const r = await api(path, body); render(); if (okMsg) toast(typeof okMsg === 'function' ? okMsg(r) : okMsg); return r; }
  catch (e) { toast(e.message, true); throw e; }
  finally { busy(false); }
}
// A yes/no box that matches the app's look.
function ask(msg, yes = 'Delete') {
  return new Promise(res => {
    const d = $('#ask'); $('#askMsg').textContent = msg; $('#askYes').textContent = yes; d.hidden = false;
    const done = v => { d.hidden = true; $('#askYes').onclick = $('#askNo').onclick = null; res(v); };
    $('#askYes').onclick = () => done(true); $('#askNo').onclick = () => done(false);
  });
}

// ---------- the maths ----------
const catMap = () => Object.fromEntries(D.categories.map(c => [c.name, c]));
function kindOf(name) { return (catMap()[name] || { kind: 'expense' }).kind; }

// How much a transaction adds to its category's total (refunds count against spending).
function flowOf(t, kind) {
  const a = t.amount;
  if (kind === 'income') return t.is_credit ? a : -a;
  if (kind === 'debt') return t.is_credit ? 0 : a;
  if (kind === 'ignore') return 0;
  if (t.category === 'Uncategorized' && t.is_credit) return 0; // unsorted money in: not counted until you sort it
  return t.is_credit ? -a : a;        // spending and savings
}
// totals[periodKey][category] = amount
function totalsBy(p) {
  const cm = catMap(), out = {};
  for (const t of D.transactions) {
    const k = periodKey(t.date, p), kind = (cm[t.category] || { kind: 'expense' }).kind;
    (out[k] ||= {})[t.category] = ((out[k] || {})[t.category] || 0) + flowOf(t, kind);
  }
  return out;
}
// Your pay setting in effect on a date, converted to per-week and per-month.
function payOn(dateStr) {
  const hist = D.income.filter(i => i.effective_date <= dateStr);
  const cur = hist[hist.length - 1];
  if (!cur) return { weekly: 0, monthly: 0, entry: null };
  const yearly = cur.amount * PER_YEAR[cur.frequency];
  return { weekly: yearly / 52, monthly: yearly / 12, entry: cur };
}
function expectedIncome(k, p) {
  const end = periodEnd(k, p), on = end < today() ? end : today();
  const pay = payOn(on); return p === 'week' ? pay.weekly : pay.monthly;
}
function goalFor(c, p) {
  if (c.goal == null || c.goal === '') return null;
  if (c.goal_period === p) return c.goal;
  return p === 'week' ? c.goal * 12 / 52 : c.goal * 52 / 12;
}
const warnPct = () => Number(D.settings.warn_percent || 80);
function goalStatus(spent, goal) {
  if (!goal) return '';
  const r = spent / goal * 100;
  return r >= 100 ? 'over' : r >= warnPct() ? 'near' : '';
}
function summary(k, p) {
  const tot = totalsBy(p)[k] || {}, cm = catMap();
  const s = { received: 0, spent: 0, cc: 0, saved: 0, byCat: {} };
  for (const [cat, v] of Object.entries(tot)) {
    const kind = (cm[cat] || { kind: 'expense' }).kind;
    if (kind === 'income') s.received += v;
    else if (kind === 'expense') { s.spent += v; s.byCat[cat] = v; }
    else if (kind === 'debt') s.cc += v;
    else if (kind === 'savings') s.saved += v;
  }
  s.expected = expectedIncome(k, p);
  s.income = s.received > 0 ? s.received : s.expected;
  s.incomeSource = s.received > 0 ? 'received' : 'expected';
  s.left = s.income - s.spent - s.saved;
  return s;
}
function savingsInfo() {
  const st = D.settings;
  const start = Number(st.savings_start_balance || 0), goal = Number(st.savings_goal_amount || 0);
  const cm = catMap();
  const txs = D.transactions.filter(t => (cm[t.category] || {}).kind === 'savings').slice().reverse();
  const total = start + txs.reduce((a, t) => a + flowOf(t, 'savings'), 0);
  const info = { start, goal, total, txs, date: st.savings_goal_date || '', remaining: Math.max(0, goal - total) };
  // average saved per month over the last 3 months
  const months = lastPeriods('month', 3), tm = totalsBy('month');
  info.avgMonthly = months.reduce((a, m) => a + Object.entries(tm[m] || {}).filter(([c]) => (cm[c] || {}).kind === 'savings')
    .reduce((x, [, v]) => x + v, 0), 0) / 3;
  if (goal && info.date) {
    const days = (parseD(info.date) - parseD(today())) / 864e5;
    info.daysLeft = days;
    if (days > 0) {
      info.perWeek = info.remaining / Math.max(days / 7, 1);
      info.perMonth = info.remaining / Math.max(days / 30.437, 1);
    }
  }
  return info;
}
// Do your goals add up to more than you make? (monthly)
function commitments() {
  const p = 'month', pay = payOn(today()).monthly;
  const goals = D.categories.filter(c => (c.kind === 'expense' || c.kind === 'debt') && goalFor(c, p))
    .map(c => ({ name: c.name, amount: goalFor(c, p) }));
  const sav = savingsInfo();
  const savingsNeed = sav.perMonth || 0;
  const total = goals.reduce((a, g) => a + g.amount, 0) + savingsNeed;
  return { pay, goals, savingsNeed, total, over: pay > 0 && total > pay };
}

// ---------- page sections ----------
function seg(name, value, options) {
  return `<span class="seg">${options.map(([v, l]) => `<button data-act="seg" data-name="${name}" data-value="${v}" class="${value === v ? 'on' : ''}">${l}</button>`).join('')}</span>`;
}
function catOptions(sel, includeAuto) {
  return (includeAuto ? '<option value="">Auto (guess for me)</option>' : '') +
    D.categories.map(c => `<option ${c.name === sel ? 'selected' : ''}>${esc(c.name)}</option>`).join('');
}
function bar(spent, goal) {
  const st = goalStatus(spent, goal), w = goal ? Math.min(100, spent / goal * 100) : 0;
  return `<div class="bar ${st}"><span style="width:${w}%"></span></div>`;
}
function backupReminder() {
  if (!LOCAL || !D.transactions.length) return '';
  const last = Local.lastBackup(), days = last ? (Date.now() - Date.parse(last)) / 864e5 : Infinity;
  if (days < 14) return '';
  return `<div class="alert warn">Your budget is saved only in this browser. ${last ? `Your last backup was ${Math.floor(days)} days ago.` : "You haven't made a backup yet."}
    <button class="link" data-act="backup">Download a backup now</button>.</div>`;
}
function setupHints() {
  const hints = [];
  if (!D.income.length) hints.push(`Tell me your pay on the <button class="link" data-tab="income">Income</button> page.`);
  if (!D.transactions.length) hints.push(`Load your past transactions on the <button class="link" data-tab="import">Import CSV</button> page.`);
  if (!D.categories.some(c => c.goal)) hints.push(`Set spending goals on the <button class="link" data-tab="categories">Categories &amp; goals</button> page.`);
  if (!LOCAL && !D.settings.gmail_configured) hints.push(`Connect your alerts Gmail on the <button class="link" data-tab="gmail">Gmail alerts</button> page.`);
  return hints.length ? `<div class="card"><h2>Getting started</h2><ol class="steps">${hints.map(h => `<li>${h}</li>`).join('')}</ol></div>` : '';
}

// Which weeks or months the Summary page adds up.
function rangeChoices(p) {
  const cur = periodKey(today(), p);
  if (p === 'week') return [['cur', 'This week'], ['last', 'Last week'], ['w4', 'Last 4 weeks'], ['w13', 'Last 13 weeks (3 months)']];
  const [y, m] = cur.split('-').map(Number);
  const ago = n => ymd(new Date(y, m - 1 - n, 1)).slice(0, 7);
  const short = k => MONTHS[+k.slice(5) - 1];
  const months = [...new Set(D.transactions.map(t => monthKey(t.date)))].filter(k => k < cur).sort().reverse().slice(0, 24);
  return [['cur', 'This month'], ['last', 'Last month (' + periodLabel(ago(1), 'month') + ')'],
    ['m3', `Last 3 months (${short(ago(3))} – ${short(ago(1))})`], ['m6', `Last 6 months (${short(ago(6))} – ${short(ago(1))})`],
    ['ytd', `This year so far (${y})`]].concat(months.map(k => ['M:' + k, periodLabel(k, 'month')]));
}
function rangeKeys(p, r) {
  const cur = periodKey(today(), p);
  const back = n => lastPeriods(p, n + 1).slice(0, n); // the n periods before the current one
  if (r === 'last') return back(1);
  if (r === 'm3') return back(3);
  if (r === 'm6') return back(6);
  if (r === 'w4') return back(4);
  if (r === 'w13') return back(13);
  if (r === 'ytd') return lastPeriods('month', +cur.slice(5, 7));
  if (r && r.startsWith('M:')) return [r.slice(2)];
  return [cur];
}
// Adds up several weeks or months. Income counts what was received, or the expected pay for periods with none.
function summaryOf(keys, p) {
  const t = { received: 0, spent: 0, cc: 0, saved: 0, expected: 0, income: 0, byCat: {}, got: 0 };
  for (const k of keys) {
    const s = summary(k, p);
    for (const f of ['received', 'spent', 'cc', 'saved', 'expected', 'income']) t[f] += s[f];
    if (s.incomeSource === 'received') t.got++;
    for (const [c, v] of Object.entries(s.byCat)) t.byCat[c] = (t.byCat[c] || 0) + v;
  }
  t.incomeSource = t.got === keys.length ? 'received' : t.got ? 'mixed' : 'expected';
  t.left = t.income - t.spent - t.saved;
  return t;
}

function viewDashboard() {
  const p = S.period, word = p === 'week' ? 'week' : 'month';
  const choices = rangeChoices(p);
  if (!choices.some(([v]) => v === S.range)) S.range = 'cur';
  const keys = rangeKeys(p, S.range), n = keys.length, isCur = S.range === 'cur';
  const k = keys[keys.length - 1], s = summaryOf(keys, p);
  const avg = v => n > 1 ? `about ${money(v / n, false)} a ${word}` : '';
  const title = isCur ? `This ${word}: ${periodLabel(k, p, true)}`
    : n === 1 ? periodLabel(k, p, true)
    : `${periodLabel(keys[0], p, true)} – ${p === 'week' ? periodLabel(periodEnd(k, p), 'week') : periodLabel(k, p)}`;
  const curEmpty = isCur && !D.transactions.some(t => periodKey(t.date, p) === k);
  const prevHas = D.transactions.some(t => t.date < k);
  const warnings = [];
  if (curEmpty && prevHas) warnings.push(['info', `Nothing recorded yet this ${word}. See an earlier one:
    <button class="link" data-act="range" data-value="last">last ${word}</button> or
    <button class="link" data-act="range" data-value="${p === 'week' ? 'w4' : 'm3'}">${p === 'week' ? 'the last 4 weeks' : 'the last 3 months'}</button>.`]);
  for (const c of (isCur ? D.categories : [])) {
    for (const pp of ['week', 'month']) {
      const g = goalFor(c, pp); if (!g || c.kind !== 'expense') continue;
      if (c.goal_period !== pp) continue;
      const spent = (totalsBy(pp)[periodKey(today(), pp)] || {})[c.name] || 0, st = goalStatus(spent, g);
      if (st === 'over') warnings.push(['bad', `<b>${esc(c.name)}</b> is over its ${pp}ly goal: ${money(spent)} spent of ${money(g)} (${pct(spent / g * 100)}).`]);
      else if (st === 'near') warnings.push(['warn', `<b>${esc(c.name)}</b> is getting close to its ${pp}ly goal: ${money(spent)} of ${money(g)} (${pct(spent / g * 100)}). ${money(g - spent)} left.`]);
    }
  }
  const cm = commitments();
  if (cm.over) warnings.push(['bad', `Your goals add up to <b>${money(cm.total)}</b> a month, but you make about <b>${money(cm.pay)}</b>. That is ${money(cm.total - cm.pay)} too much. Lower some goals or push back your savings date.`]);
  const unc = D.transactions.filter(t => t.category === 'Uncategorized').length;
  if (unc) warnings.push(['info', `${unc} transaction(s) still need a category. <button class="link" data-act="showUncat">Sort them now</button>.`]);
  if (D.settings.gmail_last_error) warnings.push(['bad', `Gmail: ${esc(D.settings.gmail_last_error)}`]);
  if (s.left < 0 && s.income > 0) warnings.push(['bad', `You spent and saved ${money(-s.left)} more than your income ${isCur ? 'this ' + word : 'in this period'}.`]);
  const cmap = catMap(), inRange = t => keys.includes(periodKey(t.date, p));
  if (!s.saved && D.transactions.some(t => inRange(t) && (cmap[t.category] || {}).kind === 'ignore' && !t.is_credit))
    warnings.push(['info', `<b>Saved</b> is $0. Transfers between your own accounts are ignored, so if some of them are you putting money into savings,
      open <button class="link" data-act="showTransfers">those transfers</button> and change their category to <b>Savings</b> (tick “remember”).`]);

  const goalCats = D.categories.filter(c => c.kind === 'expense' && goalFor(c, p));
  const goalN = c => goalFor(c, p) * n;
  const shares = Object.entries(s.byCat).filter(([, v]) => Math.abs(v) > 0.004).sort((a, b) => b[1] - a[1]);
  const barMax = Math.max(1, s.saved, ...shares.map(x => x[1]));
  const bar = (v, col) => `<span class="share" style="--sc:${col};width:${Math.min(100, Math.max(0, v / barMax * 100)).toFixed(1)}%"></span>`;
  const sav = savingsInfo();
  return `
  <div class="row"><div><h1>${title}</h1>
  <p class="lead">${isCur ? `Everything you have earned, spent and saved so far this ${word}.` : n > 1 ? `Totals for these ${n} ${word}s, with the average per ${word} underneath.` : `Everything you earned, spent and saved that ${word}.`}</p></div>
  <div class="btns">${seg('period', p, [['week', 'Weekly'], ['month', 'Monthly']])}
  <label class="rangepick"><span class="sr">Show</span><select data-change="range" aria-label="Which ${word}s to show">${choices.map(([v, l]) => `<option value="${esc(v)}" ${v === S.range ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select></label></div></div>
  ${setupHints()}${backupReminder()}
  ${warnings.map(([c, m]) => `<div class="alert ${c}">${m}</div>`).join('')}
  <div class="stats">
    <div class="stat"><div class="label">Income</div><div class="value in">${money(s.income)}</div>
      <div class="sub">${s.incomeSource === 'received' ? `received (expected ${money(s.expected)})` : s.incomeSource === 'mixed' ? 'received, plus expected pay where none was found' : 'expected, from your pay setting'}${n > 1 ? '<br>' + avg(s.income) : ''}</div></div>
    <div class="stat"><div class="label">Total spent</div><div class="value">${money(s.spent)}</div><div class="sub">${s.income ? pct(s.spent / s.income * 100) + ' of income' : ''}${n > 1 ? '<br>' + avg(s.spent) : ''}</div></div>
    <div class="stat"><div class="label">Credit card payments</div><div class="value">${money(s.cc)}</div><div class="sub">card purchases already count as spending</div></div>
    <div class="stat"><div class="label">Saved</div><div class="value">${money(s.saved)}</div><div class="sub">${s.income ? pct(s.saved / s.income * 100) + ' of income' : ''}${n > 1 ? '<br>' + avg(s.saved) : ''}</div></div>
    <div class="stat"><div class="label">Left over</div><div class="value ${s.left < 0 ? '' : 'in'}" style="${s.left < 0 ? 'color:var(--bad)' : ''}">${money(s.left)}</div><div class="sub">income − spent − saved${n > 1 ? '<br>' + avg(s.left) : ''}</div></div>
  </div>
  <div class="grid">
    <div class="card"><h2>${isCur ? 'Goals this ' + word : n > 1 ? `Goals over ${n} ${word}s` : 'Goals that ' + word}</h2>
      ${goalCats.length ? goalCats.map(c => { const g = goalN(c), v = s.byCat[c.name] || 0;
        return `<div class="goalrow"><div class="gname"><span>${esc(c.name)}</span><span class="amt">${money(v)} of ${money(g, false)}</span></div>${bar(v, g)}</div>`; }).join('')
        : `<p class="muted">No goals yet. Add them on <button class="link" data-tab="categories">Categories &amp; goals</button>.</p>`}
      ${goalCats.some(c => c.goal_period !== p) ? `<p class="muted small">Goals set for a different period are converted (1 month ≈ 4.33 weeks).</p>` : ''}
    </div>
    <div class="card"><h2>Where your income goes</h2>
      ${shares.length ? `<table><tr><th>Category</th><th class="num">Spent</th><th class="num">% of income</th></tr>
        ${shares.map(([c, v], i) => `<tr><td>${esc(c)}${bar(v, PALETTE[i % PALETTE.length])}</td><td class="num">${money(v)}</td><td class="num">${s.income ? pct(v / s.income * 100) : '–'}</td></tr>`).join('')}
        <tr><td>Savings${bar(s.saved, 'var(--c-saved)')}</td><td class="num">${money(s.saved)}</td><td class="num">${s.income ? pct(s.saved / s.income * 100) : '–'}</td></tr>
        <tr class="total"><td>Left over</td><td class="num">${money(s.left)}</td><td class="num">${s.income ? pct(s.left / s.income * 100) : '–'}</td></tr></table>`
        : `<p class="muted">No spending recorded ${isCur ? 'this ' + word + ' yet' : 'in this period'}.</p>`}
    </div>
    ${n > 1 ? `<div class="card scroll"><h2>${word === 'week' ? 'Week' : 'Month'} by ${word}</h2><table><tr><th>${word === 'week' ? 'Week of' : 'Month'}</th><th class="num">Income</th><th class="num">Spent</th><th class="num">Saved</th><th class="num">Left over</th></tr>
      ${keys.slice().reverse().map(kk => { const x = summary(kk, p); return `<tr><td><button class="link" data-act="range" data-value="${p === 'month' ? 'M:' + kk : 'cur'}" ${p === 'week' ? 'disabled' : ''}>${periodLabel(kk, p)}</button></td>
        <td class="num in">${money(x.income)}</td><td class="num">${money(x.spent)}</td><td class="num">${money(x.saved)}</td><td class="num" style="${x.left < 0 ? 'color:var(--bad)' : ''}">${money(x.left)}</td></tr>`; }).join('')}
      <tr class="total"><td>Total</td><td class="num in">${money(s.income)}</td><td class="num">${money(s.spent)}</td><td class="num">${money(s.saved)}</td><td class="num">${money(s.left)}</td></tr></table></div>` : ''}
    <div class="card"><h2>Savings</h2>
      ${sav.goal ? `<p><b>${money(sav.total)}</b> saved of your <b>${money(sav.goal)}</b> goal</p>${bar(sav.total, sav.goal).replace(/class="bar [a-z]*"/, 'class="bar"')}
        <p class="small muted">${sav.date ? 'Target date: ' + fmtDate(sav.date) : 'No target date set'}</p>`
        : `<p>Total saved: <b>${money(sav.total)}</b></p><p class="muted">Set a savings goal on the <button class="link" data-tab="savings">Savings</button> page.</p>`}
    </div>
  </div>`;
}

function viewSpending() {
  const p = S.period, n = p === 'week' ? 8 : 6, keys = lastPeriods(p, n), tot = totalsBy(p);
  const cats = D.categories.filter(c => c.kind === 'expense' && (goalFor(c, p) || keys.some(k => Math.abs((tot[k] || {})[c.name] || 0) > 0.004)));
  const colTotal = k => cats.reduce((a, c) => a + ((tot[k] || {})[c.name] || 0), 0);
  return `
  <div class="row"><div><h1>Spending by category</h1><p class="lead">How much you spent in each category, ${p === 'week' ? 'week by week (weeks start Monday)' : 'month by month'}.
  Cells turn <span class="pill" style="background:var(--warn-bg);color:var(--warn)">amber</span> at ${warnPct()}% of your goal and
  <span class="pill" style="background:var(--bad-bg);color:var(--bad)">red</span> when you go over.</p></div>
  ${seg('period', p, [['week', 'Weekly'], ['month', 'Monthly']])}</div>
  <div class="card scroll">
  ${cats.length ? `<table><tr><th>Category</th>${keys.map(k => `<th class="num">${periodLabel(k, p)}</th>`).join('')}<th class="num">Goal</th></tr>
    ${cats.map(c => { const g = goalFor(c, p); return `<tr><td>${esc(c.name)}</td>${keys.map(k => { const v = (tot[k] || {})[c.name] || 0;
      return `<td class="num ${goalStatus(v, g)}" title="${g ? pct(v / g * 100) + ' of goal' : ''}">${Math.abs(v) > 0.004 ? money(v) : '<span class="muted">–</span>'}</td>`; }).join('')}
      <td class="num muted">${g ? money(g) : '–'}</td></tr>`; }).join('')}
    <tr class="total"><td>Total spent</td>${keys.map(k => `<td class="num">${money(colTotal(k))}</td>`).join('')}<td></td></tr>
    <tr><td class="muted">Income</td>${keys.map(k => `<td class="num in">${money(summary(k, p).income)}</td>`).join('')}<td></td></tr>
    </table>` : '<p class="muted">Nothing to show yet. Import a statement first.</p>'}
  </div>`;
}

function viewTransactions() {
  const q = S.txSearch.toLowerCase();
  const months = [...new Set(D.transactions.map(t => monthKey(t.date)))];
  let list = D.transactions.filter(t => (!q || t.description.toLowerCase().includes(q)) &&
    (!S.txCat || t.category === S.txCat) && (!S.txMonth || monthKey(t.date) === S.txMonth));
  const shown = list.slice(0, 500);
  return `
  <h1>Transactions</h1><p class="lead">Change a category with the drop-down. When “remember” is ticked, I'll also fix past purchases from the same store and use that category automatically next time.</p>
  <div class="card"><h2>Add one by hand</h2>
  <form class="inline" data-form="addTx">
    <label>Date<input type="date" name="date" value="${today()}" required></label>
    <label>Description<input name="description" placeholder="e.g. Cash at farmers market" required></label>
    <label>Amount<input type="number" name="amount" step="0.01" min="0.01" required></label>
    <label>Type<select name="is_credit"><option value="0">Money out</option><option value="1">Money in</option></select></label>
    <label>Category<select name="category">${catOptions('', true)}</select></label>
    <button class="btn">Add</button></form></div>
  <div class="card">
  <div class="row"><form class="inline" data-form="filter">
    <label>Search<input name="txSearch" value="${esc(S.txSearch)}" placeholder="store name"></label>
    <label>Category<select name="txCat"><option value="">All</option>${D.categories.map(c => `<option ${c.name === S.txCat ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}</select></label>
    <label>Month<select name="txMonth"><option value="">All</option>${months.map(m => `<option value="${m}" ${m === S.txMonth ? 'selected' : ''}>${periodLabel(m, 'month')}</option>`).join('')}</select></label>
  </form>
  <label class="check"><input type="checkbox" data-change="remember" ${S.remember ? 'checked' : ''}> Remember my category changes for this store</label></div>
  <p class="muted small">${list.length} transaction(s)${list.length > 500 ? ', showing the newest 500' : ''}.</p>
  <div class="scroll"><table class="tx"><tr><th>Date</th><th>Description</th><th class="num">Amount</th><th>Category</th><th>From</th><th></th></tr>
  ${shown.map(t => `<tr><td class="d">${fmtDate(t.date)}</td><td class="desc">${esc(t.description)}${t.note ? `<div class="small muted">${esc(t.note)}</div>` : ''}</td>
    <td class="num amt ${t.is_credit ? 'in' : ''}">${t.is_credit ? '+' : ''}${money(t.amount)}</td>
    <td class="c"><select data-change="setCat" data-id="${t.id}">${catOptions(t.category)}<option value="__new">+ New category…</option></select></td>
    <td class="src">${t.source === 'email' ? `<span class="pill email">email${t.matched ? ' + statement' : ''}</span>` : t.source === 'manual' ? '<span class="pill manual">by hand</span>' : t.source === 'scan' ? `<span class="pill scan">scanned${t.matched ? ' + statement' : ''}</span>` : `<span class="pill">${esc(t.account || 'statement')}</span>`}</td>
    <td class="x"><button class="link" data-act="delTx" data-id="${t.id}" title="Delete">✕</button></td></tr>`).join('')}
  </table></div></div>`;
}

function viewScan() {
  const sc = S.scan || { status: 'idle' };
  const pick = `<div class="btns">
      <label class="btn filebtn">Take a photo<input type="file" accept="image/*" capture="environment" data-change="scanFile" class="hiddenfile"></label>
      <label class="btn secondary filebtn">Choose a photo or PDF<input type="file" accept="image/*,application/pdf,.pdf" data-change="scanFile" class="hiddenfile"></label></div>`;
  let body = '';
  if (sc.status === 'reading') body = `<div class="card"><h2>Reading ${esc(sc.fileName)}…</h2>
      <p id="scanMsg" class="muted">${esc(sc.msg || 'Starting…')}</p><div class="bar"><span id="scanBar" style="width:${Math.round((sc.progress || 0) * 100)}%"></span></div></div>`;
  else if (sc.status === 'error') body = `<div class="alert bad">${esc(sc.error)}</div>`;
  else if (sc.status === 'saved') body = `<div class="alert good">${esc(sc.saved)} <button class="link" data-tab="transactions">See your transactions →</button></div>`;
  else if (sc.status === 'done') {
    const r = sc.receipt, p = sc.paystub, inc = payOn(today()).entry;
    const KN = { receipt: 'receipt', paystub: 'pay stub', statement: 'bank or card statement' };
    const kindSwitch = `<div class="row"><p class="muted" style="margin:0">I think this is a <b>${KN[sc.kind]}</b>. Wrong? Switch it:</p>
      <span class="seg">${Object.entries({ receipt: 'Receipt', paystub: 'Pay stub', statement: 'Statement' }).map(([k, l]) => `<button data-act="scanKind" data-value="${k}" class="${sc.kind === k ? 'on' : ''}">${l}</button>`).join('')}</span></div>`;
    const st = sc.statement;
    const form = sc.kind === 'statement' ? (st.rows.length ? `<form data-form="scanStatement">
      <p>I found <b>${st.rows.length} transactions</b> from <b>${fmtDate(st.from)}</b> to <b>${fmtDate(st.to)}</b>.
        Money out: <b>${money(st.rows.reduce((a, r) => a + (r.out || 0), 0))}</b>. Money in: <b class="in">${money(st.rows.reduce((a, r) => a + (r.in || 0), 0))}</b>.</p>
      <p><label>Which account is this?<input name="account" list="accts2" value="${esc(st.account)}" required>
        <datalist id="accts2"><option>TD Chequing</option><option>TD Savings</option><option>TD Visa</option></datalist></label></p>
      <div class="scroll" style="max-height:360px;overflow:auto"><table class="stmt"><tr><th>Date</th><th>Description</th><th class="num">Out</th><th class="num">In</th></tr>
        ${st.rows.map(r => `<tr><td class="d">${fmtDate(r.date)}</td><td class="desc">${esc(r.description)}</td><td class="num amt">${r.out != null ? money(r.out) : ''}</td><td class="num amt in">${r.in != null ? '+' + money(r.in) : ''}</td></tr>`).join('')}</table></div>
      <p class="small muted">Look down the list: money out and money in should be in the right columns. Importing the same statement twice is safe; I skip ones I already have. Purchases you already scanned or got by email are matched, not doubled.</p>
      <div class="btns"><button class="btn">Import ${st.rows.length} transactions</button><button type="button" class="btn secondary" data-act="scanReset">Cancel</button></div></form>`
      : `<div class="alert warn">I couldn't find any transactions in this. If it's a TD statement, send me the text I read (below, with account numbers hidden) and I'll teach the app its layout.</div>
      <div class="btns"><button type="button" class="btn secondary" data-act="scanReset">Start again</button></div>`)
      : sc.kind === 'receipt' ? `<form data-form="scanReceipt">
      <p><label>Store<input name="description" value="${esc(r.store)}" placeholder="Store name" required></label></p>
      <div class="two"><p><label>Date<input type="date" name="date" value="${esc(r.date)}" required></label></p>
      <p><label>Total<input type="number" name="amount" step="0.01" min="0.01" value="${r.total == null ? '' : r.total.toFixed(2)}" required></label></p></div>
      <p><label>Category<select name="category">${catOptions('', true)}</select></label></p>
      <p><label>Note (optional)<input name="note"></label></p>
      <div class="btns"><button class="btn">Save purchase</button><button type="button" class="btn secondary" data-act="scanReset">Cancel</button></div></form>`
      : `<form data-form="scanPay">
      <div class="two"><p><label>Pay date<input type="date" name="date" value="${esc(p.date)}" required></label></p>
      <p><label>Net pay (take-home)<input type="number" name="amount" step="0.01" min="0.01" value="${p.net == null ? '' : p.net.toFixed(2)}" required></label></p></div>
      <p><label>Employer<input name="employer" value="${esc(p.employer)}" placeholder="optional"></label></p>
      <p><label>How often you're paid<select name="frequency"><option value="">Not sure</option>${Object.entries(FREQ_LABEL).map(([k, l]) => `<option value="${k}" ${p.frequency === k ? 'selected' : ''}>${l}</option>`).join('')}</select></label></p>
      <p><label class="check"><input type="checkbox" name="logIncome" checked> Add this paycheque to my income</label></p>
      <p><label class="check"><input type="checkbox" name="setPay" ${!inc || (p.net && Math.abs(inc.amount - p.net) > 0.5) ? 'checked' : ''}> Use this as my regular pay from this date${inc ? ` (now ${money(inc.amount)} ${FREQ_LABEL[inc.frequency]})` : ''}</label></p>
      <div class="btns"><button class="btn">Save pay stub</button><button type="button" class="btn secondary" data-act="scanReset">Cancel</button></div></form>`;
    body = `<div class="card"><h2>Check the numbers, then save</h2>${kindSwitch}
      ${sc.kind !== 'statement' && (sc.kind === 'receipt' ? r.total == null : p.net == null) ? `<div class="alert warn">I couldn't find the ${sc.kind === 'receipt' ? 'total' : 'net pay'}. Please type it in. A sharper, brighter photo helps.</div>` : ''}
      ${form}
      <details><summary class="small">Show the text I read</summary><pre class="ocr">${esc(sc.text)}</pre></details></div>`;
  }
  return `
  <h1>Scan a receipt, pay stub or statement</h1><p class="lead">Take a photo or pick a PDF. It's read <b>on this device</b> and never uploaded. You check the numbers before anything is saved.</p>
  ${sc.status === 'reading' ? '' : `<div class="card">${pick}
    <p class="small muted">For best results: lay it flat, use good light, and fill the screen with it. QuickBooks Workforce pay stubs and TD bank or Visa statements work best as PDF files: download them, then choose them here.</p></div>`}
  ${body}
  <div class="card"><h2>When the same purchase shows up on your statement</h2><p class="small muted">If you import a TD statement later, scanned items are matched with the statement line (same amount, within a few days), so nothing is counted twice.</p></div>`;
}

function viewImport() {
  return `
  <h1>Import TD statement files</h1><p class="lead">Load your past transactions from <b>PDF statements</b> or <b>CSV files</b> you download from TD EasyWeb. You can import the same file twice. I skip transactions I already have.</p>
  <div class="grid">
  <div class="card"><h2>How to download the file from TD</h2><ol class="steps">
    <li>Sign in to <b>EasyWeb</b> (TD online banking) in a web browser (Safari or Chrome works, even on your phone). The TD app can't export CSV files.</li>
    <li>Click the account (for example your chequing account or your TD credit card).</li>
    <li>Look for <b>Download</b> (sometimes an arrow icon above the transaction list).</li>
    <li>Choose the date range you want and the format <b>Spreadsheet (.csv)</b>, then save the file. On an iPhone it goes to the <i>Files</i> app, in <i>Downloads</i>.</li>
    <li><b>PDF statements work too:</b> in EasyWeb open <i>Statements</i> (or <i>eStatements</i>), open one and save it. Choose it here or on the <button class="link" data-tab="scan">Scan</button> page, and you'll get a list to check before anything is imported.</li>
    <li>Do this once for each account you use, then load each file here.</li></ol>
    <p class="small muted">The transactions are saved in your private Google Sheet, behind your app password. Nothing is saved on GitHub.</p></div>
  <div class="card"><h2>Load a file</h2>
  <form data-form="importCsv">
    <p><label>Which account is this?<input name="account" list="accts" value="TD Chequing" required>
      <datalist id="accts"><option>TD Chequing</option><option>TD Savings</option><option>TD Visa</option><option>TD Credit Card</option></datalist></label></p>
    <p><label>CSV or PDF file(s)<input type="file" name="files" accept=".csv,text/csv,.pdf,application/pdf" multiple required></label></p>
    <button class="btn">Import</button></form>
    <div id="importResult"></div></div></div>`;
}

function viewGmail() {
  if (LOCAL) return `
  <h1>Gmail purchase alerts</h1>
  <div class="card"><h2>This needs the Google connection</h2>
    <p>Right now your budget is saved only in this browser, so the app can't read email. Until you connect Google, add purchases by importing TD statements on the <button class="link" data-tab="import">Import CSV</button> page, or one at a time on the <button class="link" data-tab="transactions">Transactions</button> page.</p>
    <p>When you're ready, connecting Google (about 15 minutes, see the README) gives you:</p>
    <ul><li>TD purchase alert emails logged automatically, every few minutes</li><li>the same budget on your computer and your phone, always in sync</li></ul>
    <p class="small muted">Your data comes with you: Settings → <i>Bring in data saved in this browser</i>.</p></div>
  <div class="card"><h2>Test with an email</h2>
    <p class="muted">You can still check how a TD alert email would be read. Paste its text here.</p>
    <form data-form="testParse"><textarea name="text" placeholder="A purchase of $45.67 was made at COSTCO WHOLESALE on your TD credit card ending in 1234."></textarea>
    <p><button class="btn secondary">Test</button></p></form><div id="parseResult"></div></div>`;
  const st = D.settings;
  const statusLine = st.gmail_last_error ? `<div class="alert bad">${esc(st.gmail_last_error)}</div>`
    : st.gmail_last_check ? `<div class="alert good">Last checked ${esc(st.gmail_last_check.slice(0, 16).replace('T', ' at '))}: ${esc(st.gmail_last_result || '')}</div>` : '';
  const iv = String(st.gmail_interval_min || 15);
  return `
  <h1>Gmail purchase alerts</h1><p class="lead">The app reads the TD purchase alert emails in this Google account and logs each purchase for you. It can only <b>read</b> email. It can't send, delete or change anything. Google runs the check for you every few minutes, even when your phone is off.</p>
  <div class="grid">
  <div class="card"><h2>Connection</h2>
  ${statusLine}
  <form data-form="gmail">
    <p><label>Read emails received since<input type="date" name="gmail_start_date" value="${esc(st.gmail_start_date || addDays(today(), -14))}"></label></p>
    <p><label>Only read emails from (optional)<input name="gmail_from" value="${esc(st.gmail_from || '')}" placeholder="td.com"></label></p>
    <p><label>Check every<select name="gmail_interval_min">${[5, 10, 15, 30].map(m => `<option value="${m}" ${iv === String(m) ? 'selected' : ''}>${m} minutes</option>`).join('')}</select></label></p>
    <p><label class="check"><input type="checkbox" name="gmail_enabled" ${st.gmail_enabled === '1' ? 'checked' : ''}> Check automatically</label></p>
    <div class="btns"><button class="btn">Save</button> <button type="button" class="btn secondary" data-act="gmailCheck">Check now</button></div>
  </form></div>
  <div class="card"><h2>Getting TD alerts into this account</h2><ol class="steps">
    <li>In the <b>TD app</b> or <b>EasyWeb</b>, open <i>Profile</i> → <i>Alerts</i> (or <i>Manage alerts</i>).</li>
    <li>Turn on <b>purchase / transaction alerts</b> for your card. Set the minimum low, like $0.01.</li>
    <li>Choose <b>email</b> and enter this Google account's address.</li>
    <li>If TD will only email your personal address, make a Gmail filter there that forwards TD alerts to this account.</li>
    <li>Make a small purchase, wait a few minutes, then tap <i>Check now</i>.</li></ol></div></div>
  <div class="card"><h2>Test with an email</h2>
    <p class="muted">Paste the text of a TD alert email to see what would be logged. If it gets something wrong, show me the email (hide your card number) and I'll adjust the reader.</p>
    <form data-form="testParse"><textarea name="text" placeholder="A purchase of $45.67 was made at COSTCO WHOLESALE on your TD credit card ending in 1234."></textarea>
    <p><button class="btn secondary">Test</button></p></form><div id="parseResult"></div></div>
  <div class="card"><h2>Recent emails</h2>
  ${D.emails.length ? `<table class="mail"><tr><th>Received</th><th>Subject</th><th>Result</th></tr>${D.emails.map(e => `<tr><td class="d">${esc((e.received || '').replace('T', ' '))}</td>
    <td>${esc(e.subject)}<details><summary class="small">show text</summary><div class="small muted">${esc(e.snippet)}</div></details></td>
    <td>${e.status === 'logged' ? '<span class="pill ok">logged</span>' : `<span class="small muted">${esc(e.status)}</span>`}</td></tr>`).join('')}</table>`
    : '<p class="muted">No emails read yet.</p>'}</div>`;
}

function viewCategories() {
  return `
  <h1>Categories &amp; goals</h1><p class="lead">Each category has a type, an optional goal, and <b>keywords</b>. If a purchase description contains a keyword, it goes in that category. Categories higher in the list win. Your own fixes on the Transactions page always win over keywords. You can also make a new category right from a transaction: pick <b>+ New category…</b> in its list.</p>
  <div class="card addcat"><h2>➕ Add a new category</h2><form class="inline" data-form="saveCat">
    <label>Name<input name="name" required placeholder="e.g. Fishing"></label>
    <label>Type<select name="kind">${Object.entries(KIND_LABEL).map(([k, l]) => `<option value="${k}">${l}</option>`).join('')}</select></label>
    <label>Goal<input type="number" name="goal" min="0" step="1" placeholder="none"></label>
    <label>Per<select name="goal_period"><option value="month">month</option><option value="week">week</option></select></label>
    <label>Keywords<input name="keywords" placeholder="BASS PRO, CABELAS"></label>
    <button class="btn">Add</button></form></div>
  <div class="card"><h2>Your categories</h2><table class="cats"><tr><th>Name</th><th>Type</th><th>Goal</th><th>Per</th><th>Keywords (comma separated)</th><th></th></tr>
  ${D.categories.map((c, ci) => `<tr><td><form id="cat-${ci}" data-form="saveCat"><input type="hidden" name="old_name" value="${esc(c.name)}"></form>
    <input form="cat-${ci}" name="name" value="${esc(c.name)}" ${c.name === 'Uncategorized' ? 'readonly' : ''} aria-label="Name"></td>
    <td data-l="Type"><select form="cat-${ci}" name="kind" aria-label="Type">${Object.entries(KIND_LABEL).map(([k, l]) => `<option value="${k}" ${c.kind === k ? 'selected' : ''}>${l}</option>`).join('')}</select></td>
    <td data-l="Goal"><input form="cat-${ci}" type="number" step="1" min="0" name="goal" value="${c.goal ?? ''}" placeholder="no goal" aria-label="Goal"></td>
    <td data-l="Per"><select form="cat-${ci}" name="goal_period" aria-label="Per"><option value="week" ${c.goal_period === 'week' ? 'selected' : ''}>week</option><option value="month" ${c.goal_period !== 'week' ? 'selected' : ''}>month</option></select></td>
    <td data-l="Keywords"><input form="cat-${ci}" name="keywords" value="${esc(c.keywords)}" aria-label="Keywords" class="kw"></td>
    <td class="acts"><button class="btn secondary" form="cat-${ci}">Save</button>
    ${c.name !== 'Uncategorized' ? `<button class="link" data-act="delCat" data-name="${esc(c.name)}" title="Delete">✕</button>` : ''}</td></tr>`).join('')}
  </table></div>
  <div class="grid">
  <div class="card"><h2>Re-sort with the new keywords</h2><p class="muted">After changing keywords, click this to re-sort all transactions you haven't fixed by hand.</p>
    <button class="btn secondary" data-act="recat">Re-sort transactions</button></div>
  <div class="card"><h2>What the types mean</h2><ul class="small">
    <li><b>Spending</b>: counts toward “total spent”.</li>
    <li><b>Income</b>: paycheques and other money in. Keywords here only match deposits. Deposits whose description contains the word PAY are found automatically; if yours look different, put your employer's name as it appears on your statement in the <i>Income</i> keywords.</li>
    <li><b>Savings</b>: money moved to savings. Put the description TD shows for transfers to your savings account (for example the last digits of the account) in its keywords.</li>
    <li><b>Credit card payment</b>: payments to your card. Shown separately so card purchases aren't counted twice.</li>
    <li><b>Ignore</b>: moving money between your own accounts.</li></ul></div></div>`;
}

function viewIncome() {
  const pay = payOn(today()), cm = commitments();
  const cmap = catMap();
  const deposits = D.transactions.filter(t => (cmap[t.category] || {}).kind === 'income' && t.is_credit).slice(0, 12);
  return `
  <h1>Income</h1><p class="lead">Tell me what you're paid and how often. When your pay changes, add a new entry with the date it starts. Your history is kept so past weeks stay correct.</p>
  <div class="stats">
    <div class="stat"><div class="label">Per week</div><div class="value in">${money(pay.weekly)}</div></div>
    <div class="stat"><div class="label">Per month</div><div class="value in">${money(pay.monthly)}</div></div>
    <div class="stat"><div class="label">Per year</div><div class="value in">${money(pay.weekly * 52, false)}</div></div>
    <div class="stat"><div class="label">Monthly goals + savings</div><div class="value" style="${cm.over ? 'color:var(--bad)' : ''}">${money(cm.total)}</div><div class="sub">${cm.over ? 'more than you make!' : pay.monthly ? pct(cm.total / pay.monthly * 100) + ' of income' : ''}</div></div>
  </div>
  ${cm.over ? `<div class="alert bad">Your spending goals (${money(cm.total - cm.savingsNeed)}) plus savings needed (${money(cm.savingsNeed)}) add up to more than your monthly income of ${money(cm.pay)}.</div>` : ''}
  <div class="grid">
  <div class="card"><h2>Set or update my pay</h2><form data-form="addIncome">
    <p><label>Take-home pay per cheque (after tax)<input type="number" name="amount" step="0.01" min="0" required></label></p>
    <p><label>How often<select name="frequency">${Object.entries(FREQ_LABEL).map(([k, l]) => `<option value="${k}">${l}</option>`).join('')}</select></label></p>
    <p><label>Starting from<input type="date" name="effective_date" value="${pay.entry ? today() : addDays(today(), -365)}" required></label></p>
    <button class="btn">Save pay</button></form>
    <p class="small muted">Example: if you get $1,200 every two weeks, enter 1200 and “every 2 weeks”. I'll show it as ${money(1200 * 26 / 52)}/week and ${money(1200 * 26 / 12)}/month.</p></div>
  <div class="card"><h2>Pay history</h2>${D.income.length ? `<table><tr><th>From</th><th class="num">Amount</th><th>How often</th><th></th></tr>
    ${D.income.slice().reverse().map(i => `<tr><td>${fmtDate(i.effective_date)}</td><td class="num">${money(i.amount)}</td><td>${FREQ_LABEL[i.frequency]}</td>
    <td><button class="link" data-act="delIncome" data-id="${i.id}">✕</button></td></tr>`).join('')}</table>` : '<p class="muted">Nothing yet.</p>'}</div>
  <div class="card"><h2>Paycheques found in your transactions</h2>
    ${deposits.length ? `<table>${deposits.map(t => `<tr><td>${fmtDate(t.date)}</td><td>${esc(t.description)}</td><td class="num in">${money(t.amount)}</td></tr>`).join('')}</table>`
      : `<p class="muted">None found yet. To have paycheques detected automatically, add your employer's name (as it appears on your bank statement) to the <b>Income</b> keywords on the <button class="link" data-tab="categories">Categories</button> page, or change a deposit's category to Income on the Transactions page.</p>`}
  </div></div>`;
}

function viewSavings() {
  const v = savingsInfo(), st = D.settings;
  let verdict = '';
  if (v.goal && v.total >= v.goal) verdict = `<div class="alert good">🎉 You reached your goal!</div>`;
  else if (v.goal && v.date && v.daysLeft <= 0) verdict = `<div class="alert bad">Your target date has passed. Pick a new date.</div>`;
  else if (v.goal && v.date) {
    const room = payOn(today()).monthly - commitments().total + (v.perMonth || 0);
    const realistic = v.avgMonthly >= v.perMonth ? `<div class="alert good">On track. Over the last 3 months you saved an average of ${money(v.avgMonthly)}/month.</div>`
      : `<div class="alert warn">Over the last 3 months you saved an average of ${money(v.avgMonthly)}/month, so you'd need to save more to hit your date.</div>`;
    const fits = payOn(today()).monthly ? (room >= v.perMonth ? `<div class="alert good">After your spending goals you have about ${money(room)}/month free, so this target is realistic.</div>`
      : `<div class="alert bad">After your spending goals you have only about ${money(Math.max(0, room))}/month free. This target date isn't realistic yet. Lower some goals or choose a later date.</div>`) : '';
    verdict = `<p>To reach <b>${money(v.goal)}</b> by <b>${fmtDate(v.date)}</b>, save about <b>${money(v.perWeek)}/week</b> or <b>${money(v.perMonth)}/month</b>.</p>${realistic}${fits}`;
  }
  let running = v.start;
  const rows = v.txs.map(t => { running += flowOf(t, 'savings'); return { t, running }; }).reverse();
  return `
  <h1>Savings</h1><p class="lead">Set a goal, log money you put away, and watch the total grow. Transfers to your savings account count automatically if you add their description to the Savings keywords.</p>
  <div class="stats">
    <div class="stat"><div class="label">Total saved</div><div class="value in">${money(v.total)}</div></div>
    <div class="stat"><div class="label">Goal</div><div class="value">${v.goal ? money(v.goal) : '–'}</div><div class="sub">${v.date ? 'by ' + fmtDate(v.date) : ''}</div></div>
    <div class="stat"><div class="label">Still to save</div><div class="value">${v.goal ? money(v.remaining) : '–'}</div></div>
    <div class="stat"><div class="label">Progress</div><div class="value">${v.goal ? pct(v.total / v.goal * 100) : '–'}</div></div>
  </div>
  ${v.goal ? `<div class="card">${bar(v.total, v.goal).replace(/class="bar [a-z]*"/, 'class="bar"')}<div style="margin-top:12px">${verdict}</div></div>` : ''}
  <div class="grid">
  <div class="card"><h2>My savings goal</h2><form data-form="savingsGoal">
    <p><label>Goal amount<input type="number" name="savings_goal_amount" min="0" step="1" value="${esc(st.savings_goal_amount || '')}"></label></p>
    <p><label>Target date (optional)<input type="date" name="savings_goal_date" value="${esc(st.savings_goal_date || '')}"></label></p>
    <p><label>Already saved before using this app<input type="number" name="savings_start_balance" min="0" step="0.01" value="${esc(st.savings_start_balance || '')}"></label></p>
    <button class="btn">Save goal</button></form></div>
  <div class="card"><h2>Log money in or out of savings</h2><form data-form="logSaving">
    <p><label>Date<input type="date" name="date" value="${today()}" required></label></p>
    <p><label>Amount<input type="number" name="amount" min="0.01" step="0.01" required></label></p>
    <p><label>Direction<select name="dir"><option value="in">Put into savings</option><option value="out">Took out of savings</option></select></label></p>
    <p><label>Note<input name="note" placeholder="optional"></label></p>
    <button class="btn">Log it</button></form></div></div>
  <div class="card"><h2>History</h2>${rows.length ? `<table><tr><th>Date</th><th>Description</th><th class="num">Amount</th><th class="num">Running total</th></tr>
    ${rows.map(({ t, running }) => `<tr><td>${fmtDate(t.date)}</td><td>${esc(t.description)}</td><td class="num">${t.is_credit ? '−' : '+'}${money(t.amount)}</td><td class="num">${money(running)}</td></tr>`).join('')}
    </table>` : '<p class="muted">Nothing logged yet.</p>'}</div>`;
}

function viewSettings() {
  const st = D.settings;
  return `
  <h1>Settings</h1>
  <div class="grid">
  <div class="card"><h2>Goal warnings</h2><form data-form="settings">
    <p><label>Warn me when a category reaches this % of its goal<input type="number" name="warn_percent" min="10" max="100" value="${esc(st.warn_percent || 80)}"></label></p>
    <button class="btn">Save</button></form></div>
  ${LOCAL ? `<div class="card"><h2>App password</h2>
    <p class="muted">Your budget is locked with this password. It can't be recovered if you forget it, so write it down somewhere safe.</p>
    <form data-form="password">
      <p><label>Current password<input type="password" name="current" autocomplete="current-password" required></label></p>
      <p><label>New password (10 or more characters)<input type="password" name="new" autocomplete="new-password" minlength="10" required></label></p>
      <button class="btn">Change password</button></form>
    <p class="btns" style="margin-top:14px"><button class="btn secondary" data-act="logout">Lock now</button></p></div>
  <div class="card"><h2>Backups &amp; your phone</h2>
    <p>Your budget is saved <b>only in this browser on this device</b>. Download a backup every week or two, and keep it somewhere safe.</p>
    <p class="small muted">${Local.lastBackup() ? 'Last backup: ' + esc(fmtDate(Local.lastBackup().slice(0, 10))) : 'No backup yet.'}</p>
    <p><button class="btn" data-act="backup">Download a backup</button></p>
    <p><b>To use it on another device</b> (like moving it from your computer to your phone): download a backup here, send the file to the other device (AirDrop or email it to yourself), open this website there and choose <i>Restore from a backup</i>.</p>
    <form data-form="restore"><p><label>Restore from a backup file (this replaces what's here)<input type="file" name="file" accept=".json,application/json" required></label></p>
      <p><label>That backup's password<input type="password" name="password" autocomplete="off" required></label></p>
      <button class="btn secondary">Restore</button></form></div>
  <div class="card"><h2>Connect Google later</h2>
    <p>To have TD alert emails logged automatically and your computer and phone stay in sync, follow the README on GitHub. Your data comes with you.</p></div></div>`
  : `<div class="card"><h2>App password</h2>
    <p class="muted">Your budget only opens with this password. After 5 wrong tries, logins are blocked for 15 minutes.</p>
    <form data-form="password">
      <p><label>Current password<input type="password" name="current" autocomplete="current-password" required></label></p>
      <p><label>New password (10 or more characters)<input type="password" name="new" autocomplete="new-password" minlength="10" required></label></p>
      <button class="btn">Change password</button></form>
    <p class="btns" style="margin-top:14px"><button class="btn secondary" data-act="logout">Log out</button>
      <button class="btn danger" data-act="logoutAll">Log out everywhere</button></p>
    <p class="small muted">“Log out everywhere” signs out every computer and phone. Use it if you lose your phone.</p></div>
  <div class="card"><h2>Your data &amp; backups</h2>
    <p>Everything is saved in the Google Sheet <a href="${esc(D.sheet_url)}" target="_blank" rel="noopener">My Budget</a> in this account's Google Drive. Each tab holds one kind of data.</p>
    <p>To back it up, open the sheet and choose <i>File → Download → Microsoft Excel</i>, or <i>File → Make a copy</i>.</p>
    <p class="small muted">Look at the sheet as much as you like, but make changes in the app. Editing the tabs by hand can confuse it.</p></div>
  ${Local.hasData() ? `<div class="card"><h2>Bring in data saved in this browser</h2>
    <p>You used My Budget before connecting Google. Enter the password you used then to move that data into your Google Sheet. <b>This replaces what's in the sheet.</b></p>
    <form data-form="migrate"><p><label>Your old password<input type="password" name="password" autocomplete="off" required></label></p>
    <button class="btn secondary">Bring it in</button></form></div>` : ''}
  <div class="card"><h2>Restore from a backup file</h2>
    <p class="muted">Bring in a backup file downloaded from the browser-only version of the app. <b>This replaces what's in the sheet.</b></p>
    <form data-form="restore"><p><label>Backup file<input type="file" name="file" accept=".json,application/json" required></label></p>
      <p><label>That backup's password<input type="password" name="password" autocomplete="off" required></label></p>
      <button class="btn secondary">Restore</button></form></div></div>`}`;
}

function showLogin(first) {
  document.body.classList.add('locked');
  if (LOCAL) {
    $('#main').innerHTML = first ? `<div class="card login"><h1>Welcome to My Budget</h1>
    <p>Choose a password. Your budget will be saved <b>in this browser only</b>, locked with this password. Nothing is sent anywhere.</p>
    <form data-form="firstPassword">
      <p><label>New password (10 or more characters)<input type="password" name="password" autocomplete="new-password" minlength="10" required></label></p>
      <p><label>Type it again<input type="password" name="password2" autocomplete="new-password" minlength="10" required></label></p>
      <button class="btn">Start my budget</button></form>
    <p class="small muted">Write the password down. It can't be recovered if you forget it.</p></div>
    <div class="card login"><h2>Already have a backup?</h2><p class="muted">For example, one you downloaded on your computer and sent to this phone.</p>
    <form data-form="restore"><p><label>Backup file<input type="file" name="file" accept=".json,application/json" required></label></p>
      <p><label>That backup's password<input type="password" name="password" autocomplete="off" required></label></p>
      <button class="btn secondary">Restore from a backup</button></form></div>`
    : `<div class="card login"><h1>My Budget</h1><p class="muted">Enter your password to unlock your budget.</p>
    <form data-form="login"><p><input type="password" name="password" aria-label="Password" autocomplete="current-password" required style="width:100%"></p>
    <button class="btn">Unlock</button></form></div>`;
    const f = $('#main input[type=password]'); if (f) f.focus();
    return;
  }
  $('#main').innerHTML = first ? `<div class="card login"><h1>Choose your password</h1>
    <p class="muted">This is the first time you're opening My Budget. Type the <b>setup code</b> shown in the Apps Script editor when you ran <i>setup</i>, then choose a password you'll use on your computer and phone.</p>
    <form data-form="firstPassword">
      <p><label>Setup code<input name="code" autocomplete="off" autocapitalize="characters" required></label></p>
      <p><label>New password (10 or more characters)<input type="password" name="password" autocomplete="new-password" minlength="10" required></label></p>
      <p><label>Type it again<input type="password" name="password2" autocomplete="new-password" minlength="10" required></label></p>
      <button class="btn">Save password</button></form></div>`
    : `<div class="card login"><h1>My Budget</h1><p class="muted">Enter your app password.</p>
    <form data-form="login"><p><input type="password" name="password" aria-label="Password" autocomplete="current-password" required style="width:100%"></p>
    <button class="btn">Log in</button></form></div>`;
  const f = $('#main input'); if (f) f.focus();
}

const VIEWS = { dashboard: viewDashboard, spending: viewSpending, transactions: viewTransactions, scan: viewScan, import: viewImport, gmail: viewGmail,
  categories: viewCategories, income: viewIncome, savings: viewSavings, settings: viewSettings };
function render() {
  document.body.classList.remove('locked', 'menu-open');
  document.querySelectorAll('#tabs button').forEach(b => b.classList.toggle('active', b.dataset.tab === S.tab));
  const on = $('#tabs button.active span'); $('#topTitle').textContent = on ? on.textContent : 'My Budget';
  const focused = document.activeElement && document.activeElement.name;
  $('#main').innerHTML = VIEWS[S.tab]();
  if (focused === 'txSearch') { const i = $('[name=txSearch]'); i.focus(); i.setSelectionRange(i.value.length, i.value.length); }
}

// ---------- clicks, changes and forms ----------
const ACTIONS = {
  seg: el => { S[el.dataset.name] = el.dataset.value; if (el.dataset.name === 'period') S.range = 'cur'; render(); },
  delTx: el => ask('Delete this transaction?').then(y => y && act('/api/transaction/delete', { id: +el.dataset.id }, 'Deleted')),
  delCat: el => ask(`Delete “${el.dataset.name}”? Its transactions move to Uncategorized.`).then(y => y && act('/api/category/delete', { name: el.dataset.name }, 'Category deleted')),
  delIncome: el => ask('Remove this pay entry?', 'Remove').then(y => y && act('/api/income/delete', { id: +el.dataset.id }, 'Removed')),
  recat: () => act('/api/recategorize', {}, r => `Re-sorted: ${r.changed} transaction(s) changed`),
  showUncat: () => { S.tab = 'transactions'; S.txCat = 'Uncategorized'; render(); },
  logout: async () => {
    if (LOCAL) { Local.lock(); return showLogin(); }
    await api('/api/logout', {}).catch(() => {}); setToken(''); showLogin();
  },
  menu: () => document.body.classList.toggle('menu-open'),
  range: el => { S.range = el.dataset.value; render(); window.scrollTo(0, 0); },
  showTransfers: () => { S.tab = 'transactions'; S.txCat = (D.categories.find(c => c.kind === 'ignore') || {}).name || ''; render(); },
  scanKind: el => { S.scan.kind = el.dataset.value; render(); },
  scanReset: () => { S.scan = null; render(); },
  backup: () => {
    const blob = new Blob([Local.backupText()], { type: 'application/json' });
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob);
    a.download = 'my-budget-backup-' + today() + '.json'; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    toast('Backup downloaded. Keep it somewhere safe.'); render();
  },
  logoutAll: () => ask('Log out on every computer and phone?', 'Log out').then(async y => { if (!y) return; await api('/api/logout', { everywhere: true }).catch(() => {}); setToken(''); showLogin(); }),
  gmailCheck: async () => { toast('Checking Gmail…'); await act('/api/gmail/check', {}, r => r.status || `${r.logged} new purchase(s) logged`).catch(() => {}); },
};
document.addEventListener('click', e => {
  const tab = e.target.closest('[data-tab]');
  if (tab) { S.tab = tab.dataset.tab; render(); window.scrollTo(0, 0); return; }
  const a = e.target.closest('[data-act]');
  if (a && ACTIONS[a.dataset.act]) { e.preventDefault(); Promise.resolve(ACTIONS[a.dataset.act](a, e)).catch(() => {}); }
});
document.addEventListener('change', e => {
  const el = e.target;
  if (el.dataset.change === 'remember') S.remember = el.checked;
  if (el.dataset.change === 'range') { S.range = el.value; render(); }
  if (el.dataset.change === 'scanFile' && el.files && el.files[0]) runScan(el.files[0]);
  if (el.dataset.change === 'setCat') setCat(el);
  if (el.closest('[data-form=filter]') && el.tagName === 'SELECT') { S[el.name] = el.value; render(); }
});
document.addEventListener('input', e => {
  if (e.target.name === 'txSearch') { S.txSearch = e.target.value; render(); }
});
async function runScan(file) {
  S.scan = { status: 'reading', fileName: file.name || 'photo', progress: 0 };
  render();
  const progress = (msg, frac) => {
    S.scan.msg = msg; S.scan.progress = frac || 0;
    const m = $('#scanMsg'), b = $('#scanBar');
    if (m) m.textContent = msg; if (b) b.style.width = Math.round((frac || 0) * 100) + '%';
  };
  try {
    const { text, lines } = await Scan.readFile(file, progress);
    if (!text.trim()) throw new Error("I couldn't find any text in that. Try a sharper, brighter photo.");
    S.scan = { status: 'done', text, kind: Scan.guessKind(text), receipt: Scan.parseReceipt(text, today()), paystub: Scan.parsePayStub(text, today()),
      statement: Scan.parseStatement(lines, text, today()) };
  } catch (e) {
    S.scan = { status: 'error', error: e.message || String(e) };
  }
  if (S.tab === 'scan') render();
}
const readFile = f => new Promise((ok, bad) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = bad; r.readAsText(f); });

const FORMS = {
  async login(f) {
    busy(true);
    if (LOCAL) {
      try { await Local.unlock(f.password); await load(); } catch (e) { toast(e.message, true); } finally { busy(false); }
      return;
    }
    try { const r = await api('/api/login', { password: f.password }); setToken(r.token); await load(); }
    catch (e) { toast(e.message, true); } finally { busy(false); }
  },
  async firstPassword(f) {
    if (f.password !== f.password2) return toast("The two passwords don't match.", true);
    busy(true);
    if (LOCAL) {
      try { await Local.create(f.password); await load(); toast('Your budget is ready. Welcome!'); } catch (e) { toast(e.message, true); } finally { busy(false); }
      return;
    }
    try { const r = await api('/api/first_password', { code: f.code, password: f.password }); setToken(r.token); await load(); toast('Password saved. Welcome!'); }
    catch (e) { toast(e.message, true); } finally { busy(false); }
  },
  async password(f) {
    busy(true);
    if (LOCAL) {
      try {
        if (String(f.new).length < 10) throw new Error('Use at least 10 characters for your password.');
        await Local.changePassword(f.current, f.new); toast('Password changed. Old backups still open with their old password.'); render();
      } catch (e) { toast(e.message, true); } finally { busy(false); }
      return;
    }
    try { const r = await api('/api/password', f); setToken(r.token); toast('Password changed. Other devices need to log in again.'); render(); }
    catch (e) { toast(e.message, true); } finally { busy(false); }
  },
  async restore(f, form) {
    const file = form.querySelector('[name=file]').files[0];
    if (!file) return;
    const text = await readFile(file);
    if (D && !(await ask("Replace your current budget with this backup?", 'Replace'))) return;
    busy(true);
    try {
      if (LOCAL) { await Local.restore(text, f.password); await load(); }
      else { const tables = await Local.openBackup(text, f.password); await act('/api/import_all', { tables }); }
      toast('Backup restored.');
    } catch (e) { toast(e.message, true); } finally { busy(false); }
  },
  async migrate(f) {
    if (!(await ask("Replace what's in your Google Sheet with the data saved in this browser?", 'Replace'))) return;
    busy(true);
    try {
      await Local.unlock(f.password);
      const tables = await Local.currentTables();
      const r = await act('/api/import_all', { tables });
      Local.lock();
      toast(`Done: ${r.transactions} transactions moved to your Google Sheet.`);
    } catch (e) { toast(e.message, true); } finally { busy(false); }
  },
  async scanReceipt(f) {
    await act('/api/transaction/add', { date: f.date, description: f.description, amount: f.amount, is_credit: 0, category: f.category,
      note: f.note, source: 'scan', account: 'Scanned receipt' });
    S.scan = { status: 'saved', saved: `Saved ${money(+f.amount)} at ${f.description}.` }; render();
  },
  async scanStatement(f) {
    const st = S.scan.statement;
    busy(true);
    try {
      const r = await api('/api/import_csv', { account: f.account, text: Scan.statementCsv(st.rows) });
      S.scan = { status: 'saved', saved: `Statement imported: ${r.added} new, ${r.merged} matched to things you already logged, ${r.duplicates} already here.` };
      render();
    } catch (e) { toast(e.message, true); } finally { busy(false); }
  },
  async scanPay(f) {
    if (!f.logIncome && !f.setPay) return toast('Tick at least one of the two boxes.', true);
    if (f.setPay && !f.frequency) return toast("Pick how often you're paid, so I can work out your weekly and monthly pay.", true);
    const incomeCat = (D.categories.find(c => c.kind === 'income') || { name: 'Income' }).name;
    const done = [];
    if (f.logIncome) {
      await act('/api/transaction/add', { date: f.date, description: f.employer ? 'PAY - ' + f.employer.toUpperCase() : 'PAYCHEQUE', amount: f.amount,
        is_credit: 1, category: incomeCat, source: 'scan', account: 'Scanned pay stub' });
      done.push('added the paycheque to your income');
    }
    if (f.setPay) { await act('/api/income/add', { amount: f.amount, frequency: f.frequency, effective_date: f.date }); done.push('updated your regular pay'); }
    S.scan = { status: 'saved', saved: `Saved: ${money(+f.amount)} pay stub. I ${done.join(' and ')}.` }; render();
  },
  addTx: f => act('/api/transaction/add', f, 'Added'),
  async importCsv(f, form) {
    const files = form.querySelector('[name=files]').files, out = [];
    const pdf = [...files].find(f => /\.pdf$/i.test(f.name) || f.type === 'application/pdf');
    if (pdf) { S.tab = 'scan'; return runScan(pdf); } // PDF statements are read on the Scan page
    busy(true);
    for (const file of files) {
      try { const r = await api('/api/import_csv', { account: f.account, text: await readFile(file) });
        out.push(`<div class="alert good"><b>${esc(file.name)}</b>: ${r.added} new, ${r.merged} matched to things you already logged, ${r.duplicates} already here.</div>`); }
      catch (e) { out.push(`<div class="alert bad"><b>${esc(file.name)}</b>: ${esc(e.message)}</div>`); }
    }
    busy(false); render(); $('#importResult').innerHTML = out.join('') + (out.length ? `<p><button class="link" data-tab="transactions">See your transactions →</button></p>` : '');
  },
  gmail: f => act('/api/gmail/save', { ...f, gmail_enabled: !!f.gmail_enabled }, f.gmail_enabled ? 'Saved. Gmail will be checked automatically.' : 'Saved'),
  async testParse(f) {
    try { const r = await api('/api/gmail/test', { text: f.text });
      $('#parseResult').innerHTML = r.parsed ? `<div class="alert good">Would log <b>${money(r.parsed.amount)}</b> ${r.parsed.is_credit ? '(refund) ' : ''}at <b>${esc(r.parsed.merchant)}</b> (${esc(r.parsed.account)}) in <b>${esc(r.parsed.category)}</b>.</div>`
        : `<div class="alert warn">Would skip this email: ${esc(r.reason)}</div>`; } catch (e) { toast(e.message, true); }
  },
  saveCat: f => act('/api/category/save', f, 'Category saved'),
  addIncome: f => act('/api/income/add', f, 'Pay saved'),
  savingsGoal: f => act('/api/settings', f, 'Savings goal saved'),
  logSaving: f => act('/api/transaction/add', { date: f.date, amount: f.amount, is_credit: f.dir === 'out' ? 1 : 0, category: 'Savings',
    description: f.dir === 'out' ? 'Withdrawal from savings' : 'Put into savings', note: f.note }, 'Logged'),
  settings: f => act('/api/settings', f, 'Saved'),
};
document.addEventListener('submit', e => {
  const form = e.target, name = form.dataset.form;
  e.preventDefault();
  if (!FORMS[name]) return;
  const data = {};
  for (const el of form.elements) {
    if (!el.name || el.type === 'file') continue;
    data[el.name] = el.type === 'checkbox' ? el.checked : el.value;
  }
  if (form.dataset.sending) return; // a double-click or double-tap sends it only once
  form.dataset.sending = '1';
  Promise.resolve(FORMS[name](data, form)).catch(() => {}).finally(() => { delete form.dataset.sending; });
});

async function start() {
  if (LOCAL) {
    if (!window.crypto || !crypto.subtle || !window.Worker) {
      $('#main').innerHTML = `<div class="alert bad">This browser is too old to keep your budget safely. Please update it, or use a recent Safari or Chrome.</div>`;
      return;
    }
    if (!Local.hasData()) return showLogin(true);
    if (await Local.resume()) return load();
    return showLogin();
  }
  if (!getToken()) {
    busy(true);
    try { const st = await api('/api/status'); showLogin(!st.password_set); }
    finally { busy(false); }
    return;
  }
  await load();
}
start().catch(e => { if (!/log in/i.test(e.message)) $('#main').innerHTML = `<div class="alert bad">${esc(e.message)}</div>`; });
