'use strict';
/* Dress Shop billing – works fully offline; data is kept in this browser (IndexedDB)
   and copied to a Google Sheet whenever internet is available. */

// ---------------- helpers ----------------
const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const r2 = n => Math.round((Number(n) || 0) * 100) / 100;
const rs = n => '₹' + r2(n).toLocaleString('en-IN');
const num = v => Number(v) || 0;
const pad = (n, l = 2) => String(n).padStart(l, '0');
const ymd = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const today = () => ymd(new Date());
const hm = d => `${pad(d.getHours())}:${pad(d.getMinutes())}`;
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
const fmtDate = s => s ? s.split('-').reverse().join('/') : '';
function toast(msg, ms = 2600) { const t = $('toast'); t.textContent = tr(msg); t.style.display = 'block'; clearTimeout(t._h); t._h = setTimeout(() => t.style.display = 'none', ms); }
const MODE = { cash: 'ரொக்கம்', upi: 'UPI', card: 'கார்டு', credit: 'கடன்', split: 'பிரித்து', bank: 'வங்கி' };

// ---------------- storage ----------------
const TYPES = ['products', 'bills', 'customers', 'payments', 'purchases', 'suppliers', 'expenses', 'returns', 'orders', 'shop', 'promo'];
const SITE = 'https://omsakthi321-coder.github.io/dress-shop/';
const photoUrl = id => !id ? '' : /^uploads\/[\w.-]+$/.test(id) ? (S.url && S.server ? new URL(id, S.url).href : id) : `https://drive.google.com/thumbnail?id=${encodeURIComponent(id)}&sz=w800`;
const D = Object.fromEntries(TYPES.map(t => [t, []]));
let outbox = new Map();          // key "type|id" -> {id, type, data, ts}
let S = {};                      // settings
let meta = {};                   // counters etc.
let idb = null;

function openDB() {
  return new Promise((res, rej) => {
    const r = indexedDB.open('dressshop', 3);
    r.onupgradeneeded = () => { const d = r.result; [...TYPES, 'outbox', 'meta'].forEach(s => { if (!d.objectStoreNames.contains(s)) d.createObjectStore(s, { keyPath: 'id' }); }); };
    r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
  });
}
function idbAll(store) { return new Promise((res, rej) => { const q = idb.transaction(store).objectStore(store).getAll(); q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error); }); }
function idbWrite(store, puts = [], dels = []) {
  return new Promise((res, rej) => {
    const t = idb.transaction(store, 'readwrite'), s = t.objectStore(store);
    puts.forEach(o => s.put(o)); dels.forEach(k => s.delete(k));
    t.oncomplete = res; t.onerror = () => rej(t.error);
  });
}
async function setMeta(k, v) { meta[k] = v; await idbWrite('meta', [{ id: k, v }]); }

const live = t => D[t].filter(x => !x.deleted);
const byId = (t, id) => D[t].find(x => x.id === id);

// Save a record locally and queue it for the online copy.
async function save(type, obj) {
  obj.updated = Date.now();
  const i = D[type].findIndex(x => x.id === obj.id);
  if (i >= 0) D[type][i] = obj; else D[type].push(obj);
  const ob = { id: type + '|' + obj.id, type, data: obj, ts: obj.updated };
  outbox.set(ob.id, ob);
  await idbWrite(type, [obj]); await idbWrite('outbox', [ob]);
  scheduleSync();
}
async function remove(type, obj) { obj.deleted = true; await save(type, obj); }

const DEFAULTS = {
  name: 'Dress Shop', addr: '', phone: '', wa: '', gstin: '', upi: '', footer: 'நன்றி! மீண்டும் வருக 🙏', logo: '',
  gstMode: 'none', gst: 5, printer: '80', device: 'A', staff: ['உரிமையாளர்'], pin: '', url: '', key: '',
  expCats: ['வாடகை', 'சம்பளம்', 'மின்சாரம்', 'டீ / சாப்பாடு', 'போக்குவரத்து', 'பராமரிப்பு', 'மற்றவை']
};
async function saveSettings() { await idbWrite('meta', [{ id: 'settings', v: S }]); await pushShopInfo(); render(); }
// Shop details the public online shop page shows.
async function pushShopInfo() {
  const info = { id: 'shop', name: S.name, addr: S.addr, phone: S.phone, wa: S.wa || S.phone, upi: S.upi, logo: S.logo, footer: S.footer };
  const cur = byId('shop', 'shop');
  if (cur && ['name', 'addr', 'phone', 'wa', 'upi', 'logo', 'footer'].every(k => cur[k] === info[k])) return;
  await save('shop', info);
}

// ---------------- tabs ----------------
let tab = 'bill';
document.querySelectorAll('#nav button').forEach(b => b.onclick = () => showTab(b.dataset.tab));
function showTab(t) {
  tab = t;
  document.querySelectorAll('#nav button').forEach(x => x.classList.toggle('active', x.dataset.tab === t));
  document.querySelectorAll('main > section').forEach(s => s.classList.toggle('hidden', s.id !== 'tab-' + t));
  $('mbar').classList.toggle('hidden', t !== 'bill');
  render();
  if (t === 'bill') $('bItem').focus();
  if (t === 'orders' && Date.now() - lastOrderPull > 30000) pullOrders(false);
}

// ---------------- modal ----------------
function modal(html) { $('mBody').innerHTML = html; $('modal').classList.remove('hidden'); }
function closeModal() { $('modal').classList.add('hidden'); $('mBody').innerHTML = ''; }
$('mClose').onclick = closeModal;
$('modal').onclick = e => { if (e.target.id === 'modal') closeModal(); };
document.addEventListener('keydown', e => { if (e.key === 'Escape') closeModal(); });

// ---------------- products lookup ----------------
const prodLabel = p => `${p.code} - ${p.name}${p.size ? ' (' + p.size + ')' : ''}${p.color ? ' ' + p.color : ''}`;
function findProduct(text) {
  const t = String(text).trim().toLowerCase(); if (!t) return null;
  const ps = live('products');
  return ps.find(p => p.code.toLowerCase() === t) || ps.find(p => prodLabel(p).toLowerCase() === t)
    || ps.find(p => p.name.toLowerCase() === t) || ps.find(p => t.startsWith(p.code.toLowerCase() + ' -'));
}
function nextCode() { let n = num(meta.pcode) + 1; while (live('products').some(p => p.code === 'P' + n)) n++; setMeta('pcode', n); return 'P' + n; }

// ---------------- customers ----------------
function custByPhone(ph) { ph = String(ph || '').trim(); return ph ? live('customers').find(c => c.phone === ph) : null; }
function custStats(c) {
  const bs = live('bills').filter(b => !b.cancelled && b.customerId === c.id);
  const pays = live('payments').filter(p => p.kind === 'customer' && p.partyId === c.id);
  const rets = live('returns').filter(r => r.customerId === c.id && r.mode === 'credit');
  const due = bs.reduce((s, b) => s + num(b.due), 0) - pays.reduce((s, p) => s + num(p.amount), 0) - rets.reduce((s, r) => s + num(r.amount), 0);
  return { bills: bs, count: bs.length, spent: bs.reduce((s, b) => s + num(b.total), 0), due: r2(due), last: bs.reduce((m, b) => b.date > m ? b.date : m, '') };
}
async function ensureCustomer(phone, name) {
  phone = phone.trim(); name = name.trim();
  if (!phone && !name) return null;
  let c = phone ? custByPhone(phone) : live('customers').find(c => !c.phone && c.name === name);
  if (!c) { c = { id: uid(), name, phone, addr: '', created: today() }; await save('customers', c); }
  else if (name && c.name !== name) { c.name = name; await save('customers', c); }
  return c;
}

// ================= BILLING =================
let cart = [], payMode = 'cash';
function addToCart(p, qty = 1) {
  const line = cart.find(c => c.pid === p.id);
  if (line) line.qty += qty;
  else cart.push({ pid: p.id, code: p.code, name: p.name, size: p.size || '', color: p.color || '', cat: p.cat || '', rate: num(p.price), cost: num(p.cost), qty });
  const inCart = cart.find(c => c.pid === p.id).qty;
  if (num(p.stock) - inCart < 0) toast(`கவனிக்க: ${p.name} இருப்பு ${p.stock} மட்டுமே`);
  renderCart();
}
function addTyped() {
  const p = findProduct($('bItem').value);
  if (!p) { toast('பொருள் கிடைக்கவில்லை. "சரக்கு" பக்கத்தில் சேர்க்கவும்.'); return; }
  addToCart(p, Math.max(1, parseInt($('bQty').value) || 1));
  $('bItem').value = ''; $('bQty').value = 1; $('bItem').focus();
}
$('bAdd').onclick = addTyped;
$('bItem').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); addTyped(); } });
$('bItem').addEventListener('input', () => { if ($('bItem').value.includes(' - ') && findProduct($('bItem').value)) addTyped(); });

function billTotals(items, disc, discType) {
  const sub = items.reduce((s, i) => s + i.rate * i.qty, 0);
  const d = Math.min(sub, discType === 'pc' ? sub * num(disc) / 100 : num(disc));
  const after = sub - d, g = num(S.gst);
  let gst = 0, raw = after;
  if (S.gstMode === 'incl' && g) gst = after - after / (1 + g / 100);
  if (S.gstMode === 'excl' && g) { gst = after * g / 100; raw = after + gst; }
  const total = Math.round(raw);
  return { sub: r2(sub), disc: r2(d), gst: r2(gst), gstPct: S.gstMode === 'none' ? 0 : g, round: r2(total - raw), total };
}
function payFor(total) {
  if (payMode === 'split') return { cash: num($('pCash').value), upi: num($('pUpi').value), card: num($('pCard').value) };
  if (payMode === 'credit') return { cash: 0, upi: 0, card: 0 };
  return { cash: payMode === 'cash' ? total : 0, upi: payMode === 'upi' ? total : 0, card: payMode === 'card' ? total : 0 };
}
function renderCart() {
  $('cartBody').innerHTML = cart.map((c, i) => `<tr>
    <td>${esc(c.name)} <span class="muted">${esc(c.size)} ${esc(c.color)}</span></td>
    <td class="num"><input type="number" min="0" value="${c.rate}" data-i="${i}" data-f="rate" style="width:90px;text-align:right"></td>
    <td class="num"><input type="number" min="1" value="${c.qty}" data-i="${i}" data-f="qty" style="width:66px;text-align:right"></td>
    <td class="num">${rs(c.rate * c.qty)}</td>
    <td><button class="x" data-del="${i}" title="நீக்கு">✕</button></td></tr>`).join('')
    || '<tr><td colspan="5" class="muted" style="text-align:center;padding:24px">பொருள் இன்னும் சேர்க்கவில்லை. மேலே தேடி "சேர்" அழுத்தவும்.</td></tr>';
  const t = billTotals(cart, $('bDisc').value, $('bDiscType').value);
  const lines = [['பொருட்கள் (' + cart.reduce((s, c) => s + c.qty, 0) + ')', rs(t.sub)]];
  if (t.disc) lines.push(['தள்ளுபடி', '- ' + rs(t.disc)]);
  if (t.gst) lines.push([S.gstMode === 'incl' ? `GST ${t.gstPct}% (சேர்ந்துள்ளது)` : `GST ${t.gstPct}%`, rs(t.gst)]);
  if (t.round) lines.push(['ரவுண்ட் ஆஃப்', rs(t.round)]);
  $('sumLines').innerHTML = lines.map(l => `<div><span>${l[0]}</span><span>${l[1]}</span></div>`).join('');
  $('bTotal').textContent = rs(t.total); $('mbTotal').textContent = rs(t.total); $('mbar').classList.toggle('hidden', tab !== 'bill');
  // payment
  $('splitBox').classList.toggle('hidden', payMode !== 'split');
  $('cashBox').classList.toggle('hidden', !(payMode === 'cash' || (payMode === 'split' && num($('pCash').value) > 0)));
  const pay = payFor(t.total), paid = pay.cash + pay.upi + pay.card, due = r2(t.total - paid);
  const given = num($('pGiven').value), cashPart = pay.cash;
  $('pChange').textContent = given > cashPart ? rs(given - cashPart) : '₹0';
  $('dueLine').classList.toggle('hidden', !(due > 0 && cart.length));
  $('dueLine').textContent = `கடன் பாக்கி: ${rs(due)} (வாடிக்கையாளர் பெயர், போன் அவசியம்)`;
  if (due < 0 && cart.length) { $('dueLine').classList.remove('hidden'); $('dueLine').textContent = `கொடுத்தது மொத்தத்தை விட ${rs(-due)} அதிகம்`; }
}
$('cartBody').addEventListener('change', e => {
  const i = e.target.dataset.i; if (i == null) return;
  const f = e.target.dataset.f;
  cart[i][f] = f === 'qty' ? Math.max(1, parseInt(e.target.value) || 1) : Math.max(0, num(e.target.value));
  renderCart();
});
$('cartBody').addEventListener('click', e => { const i = e.target.dataset.del; if (i != null) { cart.splice(i, 1); renderCart(); } });
['bDisc', 'bDiscType', 'pCash', 'pUpi', 'pCard', 'pGiven'].forEach(id => $(id).addEventListener('input', renderCart));
$('payModes').onclick = e => {
  const m = e.target.closest('button')?.dataset.m; if (!m) return;
  payMode = m;
  document.querySelectorAll('#payModes button').forEach(b => b.classList.toggle('active', b.dataset.m === m));
  if (m === 'split') { const t = billTotals(cart, $('bDisc').value, $('bDiscType').value); $('pCash').value = t.total; $('pUpi').value = 0; $('pCard').value = 0; }
  renderCart();
};
$('bClear').onclick = () => { if (!cart.length || confirm('இந்த பில்லை அழிக்கவா?')) resetBill(); };
function resetBill() {
  cart = []; ['bPhone', 'bName', 'bNote', 'pGiven'].forEach(i => $(i).value = ''); $('bDisc').value = 0;
  payMode = 'cash'; document.querySelectorAll('#payModes button').forEach(b => b.classList.toggle('active', b.dataset.m === 'cash'));
  $('bCustInfo').textContent = ''; renderCart();
}
$('bPhone').addEventListener('input', () => {
  const c = custByPhone($('bPhone').value);
  if (c) { $('bName').value = c.name; const st = custStats(c); $('bCustInfo').textContent = `${st.count} பில்கள், மொத்தம் ${rs(st.spent)}` + (st.due > 0 ? ` · பழைய கடன் ${rs(st.due)}` : ''); }
  else $('bCustInfo').textContent = '';
});
$('bQr').onclick = () => {
  const t = billTotals(cart, $('bDisc').value, $('bDiscType').value);
  showUpiQr(payMode === 'split' ? num($('pUpi').value) : t.total);
};
function showUpiQr(amount) {
  if (!S.upi) { toast('முதலில் "அமைப்பு" பக்கத்தில் UPI ID போடவும்'); return; }
  const url = `upi://pay?pa=${encodeURIComponent(S.upi)}&pn=${encodeURIComponent(S.name)}&am=${r2(amount)}&cu=INR`;
  const q = qrcode(0, 'M'); q.addData(url); q.make();
  modal(`<div style="text-align:center"><h2>${esc(S.name)}</h2><div style="max-width:300px;margin:auto">${q.createSvgTag({ scalable: true, margin: 2 })}</div>
    <div class="tot">${rs(amount)}</div><p class="muted">${esc(S.upi)}<br>GPay / PhonePe / Paytm-ல் scan செய்யவும்</p></div>`);
}

$('bSave').onclick = saveBill;
$('mbSave').onclick = saveBill;
let saving = false;
async function saveBill() {
  if (saving) return;
  if (!cart.length) { toast('பில்லில் பொருள் இல்லை'); return; }
  const t = billTotals(cart, $('bDisc').value, $('bDiscType').value);
  const pay = payFor(t.total), paid = r2(pay.cash + pay.upi + pay.card), due = r2(t.total - paid);
  const phone = $('bPhone').value.trim(), name = $('bName').value.trim();
  if (due > 0 && (!phone || !name)) { toast('கடன் பில்லுக்கு வாடிக்கையாளர் பெயர், போன் அவசியம்'); $('bPhone').focus(); return; }
  if (due < 0) { toast('கொடுத்த தொகை மொத்தத்தை விட அதிகம். சரி செய்யவும்.'); return; }
  saving = true;
  try {
    const cust = await ensureCustomer(phone, name);
    const seq = num(meta.billSeq) + 1; await setMeta('billSeq', seq);
    const now = new Date();
    const bill = {
      id: uid(), no: `${S.device || 'A'}-${pad(seq, 4)}`, date: ymd(now), time: hm(now),
      customerId: cust?.id || '', customer: name, phone, staff: $('bStaff').value, note: $('bNote').value.trim(),
      items: cart.map(c => ({ ...c })), sub: t.sub, disc: t.disc, gstMode: S.gstMode, gstPct: t.gstPct, gst: t.gst, round: t.round, total: t.total,
      mode: payMode, pay, paid, due, given: num($('pGiven').value)
    };
    for (const it of bill.items) { const p = byId('products', it.pid); if (p) { p.stock = num(p.stock) - it.qty; await save('products', p); } }
    await save('bills', bill);
    if (!$('bNoPrint').checked) printBill(bill);
    toast(`பில் ${bill.no} சேமிக்கப்பட்டது ✓`);
    resetBill(); render();
  } finally { saving = false; }
}

// ---------------- printing ----------------
function printHtml(html, cls) {
  const p = $('print'); p.className = cls; p.innerHTML = html;
  setTimeout(() => { window.print(); }, 50);
}
function shopHead() {
  return `<div style="text-align:center">${S.logo ? `<img src="${S.logo}" style="max-height:50px"><br>` : ''}<b style="font-size:1.4em">${esc(S.name)}</b>
    ${S.addr ? '<br>' + esc(S.addr) : ''}${S.phone ? '<br>போன்: ' + esc(S.phone) : ''}${S.gstin ? '<br>GSTIN: ' + esc(S.gstin) : ''}</div>`;
}
function printBill(b) {
  const payTxt = b.mode === 'split' ? ['cash', 'upi', 'card'].filter(k => b.pay[k]).map(k => `${MODE[k]} ${r2(b.pay[k])}`).join(', ') : MODE[b.mode];
  const html = `${shopHead()}<hr>
    <div>பில்: <b>${esc(b.no)}</b> &nbsp; ${fmtDate(b.date)} ${b.time}</div>
    ${b.customer ? `<div>வாடிக்கையாளர்: ${esc(b.customer)} ${esc(b.phone)}</div>` : ''}${b.staff ? `<div>விற்றவர்: ${esc(b.staff)}</div>` : ''}
    <hr><table style="width:100%"><tr><th>பொருள்</th><th style="text-align:right">எண்</th><th style="text-align:right">விலை</th><th style="text-align:right">தொகை</th></tr>
    ${b.items.map(i => `<tr><td>${esc(i.name)} ${esc(i.size)}</td><td style="text-align:right">${i.qty}</td><td style="text-align:right">${r2(i.rate)}</td><td style="text-align:right">${r2(i.rate * i.qty)}</td></tr>`).join('')}</table><hr>
    <table style="width:100%"><tr><td>மொத்தம்</td><td style="text-align:right">${r2(b.sub)}</td></tr>
    ${b.disc ? `<tr><td>தள்ளுபடி</td><td style="text-align:right">-${r2(b.disc)}</td></tr>` : ''}
    ${b.gst ? `<tr><td>GST ${b.gstPct}%${b.gstMode === 'incl' ? ' (சேர்ந்துள்ளது)' : ''}</td><td style="text-align:right">${r2(b.gst)}</td></tr>` : ''}
    ${b.round ? `<tr><td>ரவுண்ட் ஆஃப்</td><td style="text-align:right">${r2(b.round)}</td></tr>` : ''}
    <tr><td><b style="font-size:1.3em">செலுத்த வேண்டியது</b></td><td style="text-align:right"><b style="font-size:1.3em">₹${r2(b.total)}</b></td></tr>
    <tr><td>பணம்</td><td style="text-align:right">${esc(payTxt)}</td></tr>
    ${b.due > 0 ? `<tr><td><b>கடன் பாக்கி</b></td><td style="text-align:right"><b>₹${r2(b.due)}</b></td></tr>` : ''}
    ${b.given > b.pay.cash && b.pay.cash ? `<tr><td>கொடுத்தது / மீதி</td><td style="text-align:right">${r2(b.given)} / ${r2(b.given - b.pay.cash)}</td></tr>` : ''}</table>
    ${b.note ? `<div>குறிப்பு: ${esc(b.note)}</div>` : ''}${b.cancelled ? '<h2 style="text-align:center">ரத்து செய்யப்பட்டது</h2>' : ''}
    <hr><div style="text-align:center">${esc(S.footer)}</div>`;
  printHtml(html, 'r' + S.printer);
}
function waLink(phone, text) {
  let ph = String(phone || '').replace(/\D/g, ''); if (ph.length === 10) ph = '91' + ph;
  return `https://wa.me/${ph}?text=${encodeURIComponent(text)}`;
}
function billText(b) {
  return `*${S.name}*\nபில் ${b.no} | ${fmtDate(b.date)}\n` + b.items.map(i => `${i.name} ${i.size} x${i.qty} = ₹${r2(i.rate * i.qty)}`).join('\n')
    + (b.disc ? `\nதள்ளுபடி: -₹${b.disc}` : '') + `\n*மொத்தம்: ₹${b.total}*` + (b.due > 0 ? `\nகடன் பாக்கி: ₹${b.due}` : '') + `\n${S.footer}`;
}

// ================= BILLS LIST =================
$('hDate').oninput = $('hFind').oninput = () => renderBills();
function renderBills() {
  const d = $('hDate').value, f = $('hFind').value.trim().toLowerCase();
  const list = live('bills').filter(b => (!d || b.date === d) && (!f || (b.no + ' ' + b.customer + ' ' + b.phone).toLowerCase().includes(f)))
    .sort((a, b) => (b.date + b.time + b.no).localeCompare(a.date + a.time + a.no)).slice(0, 300);
  $('hBody').innerHTML = list.map(b => `<tr>
    <td><b>${esc(b.no)}</b>${b.cancelled ? ' <span class="tag bad">ரத்து</span>' : ''}</td><td>${fmtDate(b.date)} ${b.time}</td>
    <td>${esc(b.customer)} <span class="muted">${esc(b.phone)}</span></td><td>${MODE[b.mode] || ''}${b.due > 0 ? ' <span class="tag wait">கடன் ' + rs(b.due) + '</span>' : ''}</td>
    <td class="num"><b>${rs(b.total)}</b></td><td>${outbox.has('bills|' + b.id) ? '<span class="tag wait">காத்திருக்கு</span>' : '<span class="tag ok">✓</span>'}</td>
    <td><button class="btn sec sm" data-act="view" data-id="${b.id}">பார்</button> <button class="btn sec sm" data-act="print" data-id="${b.id}">அச்சு</button>
      <a class="btn sec sm" target="_blank" rel="noopener" href="${esc(waLink(b.phone, billText(b)))}">WhatsApp</a></td></tr>`).join('')
    || '<tr><td colspan="7" class="muted">பில் இல்லை</td></tr>';
}
$('hBody').onclick = e => {
  const b = byId('bills', e.target.dataset.id); if (!b) return;
  if (e.target.dataset.act === 'print') printBill(b);
  if (e.target.dataset.act === 'view') viewBill(b);
};
function viewBill(b) {
  modal(`<h2>பில் ${esc(b.no)} ${b.cancelled ? '<span class="tag bad">ரத்து</span>' : ''}</h2>
    <p>${fmtDate(b.date)} ${b.time} · ${esc(b.customer)} ${esc(b.phone)} · விற்றவர்: ${esc(b.staff)}</p>
    <table>${b.items.map(i => `<tr><td>${esc(i.name)} ${esc(i.size)}</td><td class="num">${i.qty} × ${rs(i.rate)}</td><td class="num">${rs(i.qty * i.rate)}</td></tr>`).join('')}</table>
    <p>தள்ளுபடி ${rs(b.disc)} · GST ${rs(b.gst)} · <b>மொத்தம் ${rs(b.total)}</b> · ${MODE[b.mode]}${b.due > 0 ? ' · கடன் ' + rs(b.due) : ''}</p>
    <div class="row"><button class="btn sec" onclick="printBill(byId('bills','${b.id}'))">அச்சிடு</button>
    <button class="btn sec" onclick="closeModal();startReturn('${esc(b.no)}')">↩️ திருப்பம்</button>
    ${b.cancelled ? '' : `<button class="btn bad" onclick="cancelBill('${b.id}')">பில் ரத்து</button>`}</div>`);
}
async function cancelBill(id) {
  const b = byId('bills', id); if (!b || b.cancelled) return;
  if (live('returns').some(r => r.billId === id)) { toast('இந்த பில்லுக்கு திருப்பம் உள்ளது. ரத்து செய்ய முடியாது.'); return; }
  if (!confirm(`பில் ${b.no} ரத்து செய்யவா? பொருட்கள் இருப்பில் திரும்ப சேரும்.`)) return;
  for (const it of b.items) { const p = byId('products', it.pid); if (p) { p.stock = num(p.stock) + it.qty; await save('products', p); } }
  b.cancelled = true; await save('bills', b); closeModal(); render(); toast('பில் ரத்து செய்யப்பட்டது');
}

// ================= STOCK =================
let editingPid = null;
function resetProdForm() {
  editingPid = null; $('sFormTitle').textContent = 'புதிய பொருள் சேர்';
  ['sCode', 'sName', 'sCat', 'sSize', 'sColor', 'sCost', 'sPrice', 'sMrp', 'sStock', 'sDesc', 'sPhoto'].forEach(i => $(i).value = ''); $('sMin').value = 3;
  $('sOnline').checked = true; $('sFeat').checked = false; pendingPhoto = null; $('sPhotoPrev').classList.add('hidden');
}
let pendingPhoto = null;
async function shrinkImage(file, max = 900) {
  const img = new Image(); img.src = URL.createObjectURL(file); await img.decode();
  const k = Math.min(1, max / Math.max(img.width, img.height)), c = document.createElement('canvas');
  c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
  const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.drawImage(img, 0, 0, c.width, c.height);
  return c.toDataURL('image/jpeg', 0.78);
}
$('sPhoto').onchange = async e => {
  const f = e.target.files[0]; if (!f) return;
  pendingPhoto = await shrinkImage(f); $('sPhotoPrev').src = pendingPhoto; $('sPhotoPrev').classList.remove('hidden');
};
// Photos go to the owner's Google Drive (through the Sheet script); until then they wait on the item.
async function uploadPhoto(dataUrl, name) {
  const out = await callSheet({ action: 'photo', data: dataUrl.split(',')[1], name });
  return out.id;
}
$('sReset').onclick = resetProdForm;
$('sSave').onclick = async () => {
  const name = $('sName').value.trim(), price = num($('sPrice').value);
  if (!name || !price) { toast('பெயர், விற்கும் விலை அவசியம்'); return; }
  const base = { name, cat: $('sCat').value.trim(), color: $('sColor').value.trim(), cost: num($('sCost').value), price, stock: num($('sStock').value), min: num($('sMin').value), desc: $('sDesc').value.trim(), online: $('sOnline').checked, mrp: num($('sMrp').value), feat: $('sFeat').checked };
  if (pendingPhoto) { base.photoPending = pendingPhoto; base.photo = ''; }
  const sizes = $('sSize').value.split(',').map(s => s.trim()).filter(Boolean);
  let code = $('sCode').value.trim();
  if (editingPid) {
    const p = byId('products', editingPid);
    if (code && live('products').some(x => x.code.toLowerCase() === code.toLowerCase() && x.id !== p.id)) { toast('இந்த குறியீடு வேறு பொருளுக்கு உள்ளது'); return; }
    Object.assign(p, base, { code: code || p.code, size: $('sSize').value.trim() }); await save('products', p);
  } else {
    const list = sizes.length > 1 ? sizes : [sizes[0] || ''];
    if (!code) code = nextCode();
    for (const sz of list) {
      const c = list.length > 1 ? `${code}-${sz}` : code;
      if (live('products').some(x => x.code.toLowerCase() === c.toLowerCase())) { toast(`குறியீடு ${c} ஏற்கனவே உள்ளது`); return; }
      await save('products', { id: uid(), code: c, size: sz, created: Date.now(), ...base });
    }
  }
  toast('சேமிக்கப்பட்டது ✓'); resetProdForm(); render();
  if (base.photoPending) { if (S.url && navigator.onLine) scheduleSync(); else toast('படம் இணையம் வந்ததும் online-க்கு போகும்'); }
};
['sFind', 'sCatF', 'sLow'].forEach(i => $(i).addEventListener('input', () => renderStock()));
function renderStock() {
  const cats = [...new Set(live('products').map(p => p.cat).filter(Boolean))].sort();
  $('catList').innerHTML = cats.map(c => `<option value="${esc(c)}">`).join('');
  const cur = $('sCatF').value;
  $('sCatF').innerHTML = '<option value="">எல்லா வகையும்</option>' + cats.map(c => `<option value="${esc(c)}" ${c === cur ? 'selected' : ''}>${esc(c)}</option>`).join('');
  const f = $('sFind').value.trim().toLowerCase(), cf = $('sCatF').value, low = $('sLow').checked;
  const ps = live('products');
  const list = ps.filter(p => (!f || prodLabel(p).toLowerCase().includes(f) || (p.cat || '').toLowerCase().includes(f)) && (!cf || p.cat === cf) && (!low || num(p.stock) <= num(p.min)))
    .sort((a, b) => a.name.localeCompare(b.name) || a.code.localeCompare(b.code));
  $('sBody').innerHTML = list.map(p => `<tr>
    <td>${p.photoPending || p.photo ? `<img class="thumb" src="${p.photoPending || photoUrl(p.photo)}" alt="" loading="lazy">` : ''}${esc(p.code)}${p.online === false ? ' <span class="tag bad">online இல்லை</span>' : ''}</td><td>${esc(p.name)}</td><td>${esc(p.cat)}</td><td>${esc(p.size)}</td><td>${esc(p.color)}</td>
    <td class="num">${rs(p.cost)}</td><td class="num">${rs(p.price)}</td>
    <td class="num"><b style="color:${num(p.stock) <= num(p.min) ? 'var(--bad)' : 'inherit'}">${num(p.stock)}</b></td>
    <td><button class="btn sec sm" data-act="edit" data-id="${p.id}">மாற்று</button> <button class="btn sec sm" data-act="adj" data-id="${p.id}">இருப்பு ±</button>
      <button class="btn sec sm" data-act="label" data-id="${p.id}">🏷️</button> <button class="x" data-act="del" data-id="${p.id}">✕</button></td></tr>`).join('')
    || '<tr><td colspan="9" class="muted">பொருள் இல்லை. மேலே சேர்க்கவும்.</td></tr>';
  const val = ps.reduce((s, p) => s + Math.max(0, num(p.stock)) * num(p.cost), 0), sval = ps.reduce((s, p) => s + Math.max(0, num(p.stock)) * num(p.price), 0);
  $('sStats').innerHTML = `<div class="stat">மொத்த பொருட்கள்<b>${ps.length}</b></div><div class="stat">மொத்த இருப்பு<b>${ps.reduce((s, p) => s + Math.max(0, num(p.stock)), 0)}</b></div>
    <div class="stat">இருப்பு மதிப்பு (வாங்கிய விலை)<b>${rs(val)}</b></div><div class="stat">விற்பனை மதிப்பு<b>${rs(sval)}</b></div>
    <div class="stat">குறைந்த இருப்பு<b style="color:var(--bad)">${ps.filter(p => num(p.stock) <= num(p.min)).length}</b></div>`;
}
$('sBody').onclick = async e => {
  const p = byId('products', e.target.dataset.id); if (!p) return;
  const act = e.target.dataset.act;
  if (act === 'edit') {
    editingPid = p.id; $('sFormTitle').textContent = 'பொருள் மாற்று: ' + p.code;
    $('sCode').value = p.code; $('sName').value = p.name; $('sCat').value = p.cat || ''; $('sSize').value = p.size || ''; $('sColor').value = p.color || '';
    $('sCost').value = p.cost || ''; $('sPrice').value = p.price; $('sStock').value = p.stock; $('sMin').value = p.min ?? 3;
    $('sDesc').value = p.desc || ''; $('sOnline').checked = p.online !== false; $('sMrp').value = p.mrp || ''; $('sFeat').checked = !!p.feat; pendingPhoto = null; $('sPhoto').value = '';
    const src = p.photoPending || (p.photo ? photoUrl(p.photo) : ''); $('sPhotoPrev').classList.toggle('hidden', !src); if (src) $('sPhotoPrev').src = src;
    window.scrollTo(0, 0);
  }
  if (act === 'del' && confirm(`${p.name} (${p.code}) நீக்கவா?`)) { await remove('products', p); render(); }
  if (act === 'label') askLabels([p]);
  if (act === 'adj') modal(`<h3>${esc(p.name)} – இருப்பு மாற்று</h3><p>இப்போது: <b>${num(p.stock)}</b></p>
    <label>கூட்ட (+) / குறைக்க (-)<input id="adjN" type="number" placeholder="உதா: 5 அல்லது -2"></label>
    <label>காரணம்<input id="adjWhy" placeholder="உதா: சேதம், கணக்கு சரிபார்ப்பு"></label>
    <button class="btn" style="margin-top:10px" onclick="adjustStock('${p.id}')">சேமி</button>`);
};
async function adjustStock(id) {
  const p = byId('products', id), n = parseInt($('adjN').value) || 0; if (!p || !n) return;
  p.stock = num(p.stock) + n; (p.adj = p.adj || []).push({ date: today(), n, why: $('adjWhy').value.trim() }); await save('products', p);
  closeModal(); render(); toast('இருப்பு மாற்றப்பட்டது');
}
// barcode labels
$('sLabelsAll').onclick = () => askLabels(live('products').filter(p => num(p.stock) > 0));
function askLabels(ps) {
  if (!ps.length) { toast('பொருள் இல்லை'); return; }
  window._labelPs = ps;
  modal(`<h3>🏷️ Barcode லேபிள் அச்சு</h3><p>${ps.length} பொருள்</p>
    <label>ஒவ்வொன்றுக்கும் எத்தனை லேபிள்?<select id="lblMode"><option value="stock">இருப்பு அளவு</option><option value="1">1</option><option value="2">2</option><option value="5">5</option></select></label>
    <button class="btn" style="margin-top:10px" onclick="printLabels()">அச்சிடு</button>`);
}
function printLabels() {
  const mode = $('lblMode').value, parts = [];
  for (const p of window._labelPs) {
    const n = Math.min(200, mode === 'stock' ? Math.max(1, num(p.stock)) : num(mode));
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    try { JsBarcode(svg, p.code, { format: 'CODE128', width: 2, height: 40, fontSize: 14, margin: 0 }); } catch { continue; }
    const one = `<div class="label"><b>${esc(S.name)}</b><br>${esc(p.name)} ${esc(p.size)}<br>${svg.outerHTML}<br><b style="font-size:13px">₹${r2(p.price)}</b></div>`;
    for (let i = 0; i < n; i++) parts.push(one);
  }
  closeModal(); printHtml(`<div class="labels">${parts.join('')}</div>`, 'ra4');
}
// CSV
function csvCell(v) { v = String(v ?? ''); return /[",\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; }
function download(name, text, type = 'text/csv') {
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob(['\ufeff' + text], { type: type + ';charset=utf-8' })); a.download = name;
  document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
}
const toCsv = rows => rows.map(r => r.map(csvCell).join(',')).join('\n');
$('sExport').onclick = () => download(`stock-${today()}.csv`, toCsv([['குறியீடு', 'பெயர்', 'வகை', 'சைஸ்', 'நிறம்', 'வாங்கிய விலை', 'விற்கும் விலை', 'இருப்பு'],
  ...live('products').map(p => [p.code, p.name, p.cat, p.size, p.color, p.cost, p.price, p.stock])]));
function parseCsv(text) {
  const rows = []; let row = [], cell = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; } else if (c === '"') q = false; else cell += c; }
    else if (c === '"') q = true; else if (c === ',') { row.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; row.push(cell); rows.push(row); row = []; cell = ''; }
    else cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows.filter(r => r.some(c => c.trim()));
}
$('sImport').onchange = async e => {
  const f = e.target.files[0]; if (!f) return; e.target.value = '';
  const rows = parseCsv((await f.text()).replace(/^\ufeff/, ''));
  if (rows.length && isNaN(num(rows[0][6])) || (rows[0] && rows[0][0] === 'குறியீடு')) rows.shift();
  let added = 0, updated = 0;
  for (const r of rows) {
    const [code0, name, cat, size, color, cost, price, stock] = r.map(x => (x || '').trim());
    if (!name) continue;
    const code = code0 || nextCode();
    const ex = live('products').find(p => p.code.toLowerCase() === code.toLowerCase());
    const data = { code, name, cat, size, color, cost: num(cost), price: num(price), stock: num(stock) };
    if (ex) { Object.assign(ex, data); await save('products', ex); updated++; } else { await save('products', { id: uid(), min: 3, ...data }); added++; }
  }
  toast(`${added} புதியது, ${updated} மாற்றப்பட்டது`); render();
};

// ================= CUSTOMERS =================
['cFind', 'cDueOnly'].forEach(i => $(i).addEventListener('input', () => renderCustomers()));
function renderCustomers() {
  const f = $('cFind').value.trim().toLowerCase(), dueOnly = $('cDueOnly').checked;
  const all = live('customers').map(c => ({ c, st: custStats(c) }));
  const list = all.filter(x => (!f || (x.c.name + ' ' + x.c.phone).toLowerCase().includes(f)) && (!dueOnly || x.st.due > 0))
    .sort((a, b) => b.st.due - a.st.due || b.st.spent - a.st.spent);
  const totDue = all.reduce((s, x) => s + Math.max(0, x.st.due), 0);
  $('cStats').innerHTML = `<div class="stat">வாடிக்கையாளர்கள்<b>${all.length}</b></div><div class="stat hl">மொத்த கடன் பாக்கி<b>${rs(totDue)}</b><span class="muted">${all.filter(x => x.st.due > 0).length} பேர்</span></div>`;
  $('cBody').innerHTML = list.map(({ c, st }) => `<tr><td><b>${esc(c.name)}</b></td><td>${esc(c.phone)}</td><td class="num">${st.count}</td><td class="num">${rs(st.spent)}</td>
    <td class="num">${st.due > 0 ? `<b style="color:var(--bad)">${rs(st.due)}</b>` : st.due < 0 ? `<span class="tag ok">முன்பணம் ${rs(-st.due)}</span>` : '-'}</td><td>${fmtDate(st.last)}</td>
    <td><button class="btn sec sm" data-act="hist" data-id="${c.id}">விவரம்</button>
    ${st.due > 0 ? `<button class="btn sm" data-act="pay" data-id="${c.id}">பணம் வரவு</button>
      <a class="btn sec sm" target="_blank" rel="noopener" href="${esc(waLink(c.phone, `வணக்கம் ${c.name}, ${S.name}-ல் உங்கள் கடன் பாக்கி ₹${st.due}. நன்றி 🙏`))}">நினைவூட்டு</a>` : ''}</td></tr>`).join('')
    || '<tr><td colspan="7" class="muted">வாடிக்கையாளர் இல்லை. பில்லில் போன் எண் போட்டால் தானாக சேரும்.</td></tr>';
}
$('cBody').onclick = e => {
  const c = byId('customers', e.target.dataset.id); if (!c) return;
  if (e.target.dataset.act === 'pay') payModal('customer', c);
  if (e.target.dataset.act === 'hist') custHistory(c);
};
$('cAdd').onclick = () => modal(`<h3>புதிய வாடிக்கையாளர்</h3><label>பெயர்<input id="ncName"></label><label>போன்<input id="ncPhone" inputmode="tel"></label><label>முகவரி<input id="ncAddr"></label>
  <label>பழைய கடன் இருந்தால் ₹<input id="ncDue" type="number" min="0" value="0"></label><button class="btn" style="margin-top:10px" onclick="addCustomer()">சேமி</button>`);
async function addCustomer() {
  const name = $('ncName').value.trim(), phone = $('ncPhone').value.trim();
  if (!name) { toast('பெயர் அவசியம்'); return; }
  if (phone && custByPhone(phone)) { toast('இந்த போன் எண் ஏற்கனவே உள்ளது'); return; }
  const c = { id: uid(), name, phone, addr: $('ncAddr').value.trim(), created: today() }; await save('customers', c);
  const due = num($('ncDue').value);
  if (due > 0) await save('bills', { id: uid(), no: 'பழைய கடன்', date: today(), time: hm(new Date()), customerId: c.id, customer: name, phone, staff: '', note: 'பழைய கடன்', items: [], sub: 0, disc: 0, gst: 0, round: 0, total: 0, mode: 'credit', pay: { cash: 0, upi: 0, card: 0 }, paid: 0, due, opening: true });
  closeModal(); render(); toast('சேர்க்கப்பட்டது');
}
function custHistory(c) {
  const st = custStats(c);
  const pays = live('payments').filter(p => p.kind === 'customer' && p.partyId === c.id);
  const ev = [...st.bills.map(b => ({ d: b.date + b.time, html: `<tr><td>${fmtDate(b.date)}</td><td>பில் ${esc(b.no)}</td><td class="num">${rs(b.total)}</td><td class="num">${b.due > 0 ? rs(b.due) : ''}</td></tr>` })),
  ...pays.map(p => ({ d: p.date + (p.time || ''), html: `<tr><td>${fmtDate(p.date)}</td><td>பணம் வரவு (${MODE[p.mode]})</td><td></td><td class="num" style="color:var(--ok)">- ${rs(p.amount)}</td></tr>` }))]
    .sort((a, b) => b.d.localeCompare(a.d));
  modal(`<h2>${esc(c.name)}</h2><p>${esc(c.phone)} ${esc(c.addr)}</p>
    <div class="stats"><div class="stat">வாங்கியது<b>${rs(st.spent)}</b></div><div class="stat">கடன் பாக்கி<b>${rs(st.due)}</b></div></div>
    <table><thead><tr><th>தேதி</th><th>விவரம்</th><th class="num">பில்</th><th class="num">கடன்</th></tr></thead>${ev.map(x => x.html).join('')}</table>`);
}
function payModal(kind, party) {
  const due = kind === 'customer' ? custStats(party).due : supStats(party).due;
  modal(`<h3>${kind === 'customer' ? 'பணம் வரவு' : 'பணம் கொடு'}: ${esc(party.name)}</h3><p>பாக்கி: <b>${rs(due)}</b></p>
    <label>தொகை ₹<input id="payAmt" type="number" min="0" value="${Math.max(0, due)}"></label>
    <label>எப்படி<select id="payMode"><option value="cash">ரொக்கம்</option><option value="upi">UPI</option><option value="card">கார்டு</option><option value="bank">வங்கி</option></select></label>
    <label>குறிப்பு<input id="payNote"></label>
    <button class="btn" style="margin-top:10px" onclick="savePayment('${kind}','${party.id}')">சேமி</button>`);
}
async function savePayment(kind, partyId) {
  const amt = num($('payAmt').value); if (amt <= 0) { toast('தொகை போடவும்'); return; }
  const party = byId(kind === 'customer' ? 'customers' : 'suppliers', partyId), now = new Date();
  await save('payments', { id: uid(), kind, partyId, name: party.name, phone: party.phone, date: ymd(now), time: hm(now), amount: amt, mode: $('payMode').value, note: $('payNote').value.trim() });
  closeModal(); render(); toast('சேமிக்கப்பட்டது ✓');
}

// ================= RETURNS =================
$('rLoad').onclick = () => startReturn($('rBillNo').value);
$('rBillNo').addEventListener('keydown', e => { if (e.key === 'Enter') startReturn($('rBillNo').value); });
let retBill = null;
function returnedQty(billId, pid) { return live('returns').filter(r => r.billId === billId).reduce((s, r) => s + r.items.filter(i => i.pid === pid).reduce((a, i) => a + i.qty, 0), 0); }
function startReturn(no) {
  showTab('returns');
  no = String(no || '').trim(); $('rBillNo').value = no;
  const b = live('bills').find(b => b.no.toLowerCase() === no.toLowerCase() && !b.opening);
  if (!b) { $('rBox').innerHTML = no ? '<p class="muted">பில் கிடைக்கவில்லை</p>' : ''; return; }
  if (b.cancelled) { $('rBox').innerHTML = '<p class="muted">இந்த பில் ரத்து செய்யப்பட்டது</p>'; return; }
  retBill = b;
  const factor = b.sub ? (b.total - b.round) / b.sub : 1; // share of discount/GST per rupee of item price
  $('rBox').innerHTML = `<p>${fmtDate(b.date)} · ${esc(b.customer)} ${esc(b.phone)} · மொத்தம் ${rs(b.total)}</p>
    <table><thead><tr><th>பொருள்</th><th class="num">வாங்கியது</th><th class="num">திருப்ப</th><th class="num">விலை (தள்ளுபடி பின்)</th></tr></thead>
    ${b.items.map((i, k) => { const left = i.qty - returnedQty(b.id, i.pid); return `<tr><td>${esc(i.name)} ${esc(i.size)}</td><td class="num">${i.qty}${left < i.qty ? ` (${i.qty - left} ஏற்கனவே)` : ''}</td>
      <td class="num"><input type="number" min="0" max="${left}" value="0" data-k="${k}" class="rq" style="width:70px" ${left ? '' : 'disabled'}></td><td class="num">${rs(i.rate * factor)}</td></tr>`; }).join('')}</table>
    <div class="row" style="margin-top:8px"><div class="tot" id="rAmt">₹0</div>
    <label>பணம் எப்படி திருப்பி தருவது<select id="rMode"><option value="cash">ரொக்கமாக கொடு</option><option value="upi">UPI-ல் கொடு</option>
      ${b.customerId ? '<option value="credit">கடனில் கழி / அடுத்த முறைக்கு வைப்பு</option>' : ''}<option value="exchange">மாற்று பொருள் (புதிய பில் போடவும்)</option></select></label>
    <label>காரணம்<input id="rWhy" placeholder="உதா: சைஸ் சரியில்லை"></label></div>
    <button class="btn" id="rSave" style="margin-top:8px">✅ திருப்பம் சேமி</button>`;
  const calc = () => { let a = 0; document.querySelectorAll('.rq').forEach(x => { const i = b.items[x.dataset.k]; a += Math.min(num(x.value), num(x.max)) * i.rate * factor; }); $('rAmt').textContent = rs(Math.round(a)); return Math.round(a); };
  document.querySelectorAll('.rq').forEach(x => x.oninput = calc);
  $('rSave').onclick = async () => {
    const items = []; document.querySelectorAll('.rq').forEach(x => { const q = Math.min(num(x.value), num(x.max)); if (q > 0) { const i = b.items[x.dataset.k]; items.push({ pid: i.pid, code: i.code, name: i.name, size: i.size, rate: i.rate, cost: i.cost, qty: q }); } });
    if (!items.length) { toast('திருப்ப எண்ணிக்கை போடவும்'); return; }
    const amount = calc(), seq = num(meta.retSeq) + 1; await setMeta('retSeq', seq);
    const mode = $('rMode').value;
    for (const it of items) { const p = byId('products', it.pid); if (p) { p.stock = num(p.stock) + it.qty; await save('products', p); } }
    // "exchange" is settled like cash: the refund value is taken off the new bill by the cashier.
    await save('returns', { id: uid(), no: `R${S.device || 'A'}-${pad(seq, 3)}`, date: today(), time: hm(new Date()), billId: b.id, billNo: b.no, customerId: b.customerId, customer: b.customer, phone: b.phone, items, amount, mode, why: $('rWhy').value.trim() });
    toast(`திருப்பம் சேமிக்கப்பட்டது: ${rs(amount)}`); $('rBox').innerHTML = ''; $('rBillNo').value = '';
    if (mode === 'exchange') { showTab('bill'); $('bPhone').value = b.phone || ''; $('bName').value = b.customer || ''; $('bDisc').value = amount; $('bDiscType').value = 'rs'; $('bNote').value = `மாற்று: பில் ${b.no} திருப்பம் ${rs(amount)}`; renderCart(); toast('புதிய பொருள் சேர்க்கவும். திருப்பிய தொகை தள்ளுபடியாக போடப்பட்டுள்ளது.', 4000); }
    render();
  };
}
function renderReturns() {
  $('billNoList').innerHTML = live('bills').filter(b => !b.cancelled && !b.opening).slice(-200).map(b => `<option value="${esc(b.no)}">${esc(b.customer)} ${rs(b.total)}</option>`).join('');
  const RM = { cash: 'ரொக்கம்', upi: 'UPI', credit: 'கடனில் கழித்தது', exchange: 'மாற்று' };
  $('rBody').innerHTML = live('returns').slice().reverse().slice(0, 200).map(r => `<tr><td>${esc(r.no)}</td><td>${fmtDate(r.date)}</td><td>${esc(r.billNo)}</td><td>${esc(r.customer)}</td>
    <td>${r.items.map(i => esc(i.name) + ' ×' + i.qty).join(', ')}</td><td class="num">${rs(r.amount)}</td><td>${RM[r.mode] || ''}</td></tr>`).join('') || '<tr><td colspan="7" class="muted">இல்லை</td></tr>';
}

// ================= PURCHASE / SUPPLIERS =================
let puCart = [];
function supStats(s) {
  const pus = live('purchases').filter(p => p.supplierId === s.id), pays = live('payments').filter(p => p.kind === 'supplier' && p.partyId === s.id);
  return { due: r2(pus.reduce((a, p) => a + num(p.total) - num(p.paid), 0) - pays.reduce((a, p) => a + num(p.amount), 0)), total: pus.reduce((a, p) => a + num(p.total), 0) };
}
$('supAdd').onclick = async () => {
  const name = $('supName').value.trim(); if (!name) { toast('பெயர் போடவும்'); return; }
  await save('suppliers', { id: uid(), name, phone: $('supPhone').value.trim() }); $('supName').value = $('supPhone').value = ''; render();
};
$('supBody').onclick = async e => {
  const s = byId('suppliers', e.target.dataset.id); if (!s) return;
  if (e.target.dataset.act === 'pay') payModal('supplier', s);
  if (e.target.dataset.act === 'del' && confirm(s.name + ' நீக்கவா?')) { await remove('suppliers', s); render(); }
};
$('puItem').addEventListener('change', () => { const p = findProduct($('puItem').value); if (p && p.cost) $('puCost').value = p.cost; });
$('puAdd').onclick = () => {
  const p = findProduct($('puItem').value); if (!p) { toast('பொருள் கிடைக்கவில்லை'); return; }
  puCart.push({ pid: p.id, code: p.code, name: p.name, size: p.size, qty: Math.max(1, parseInt($('puQty').value) || 1), cost: num($('puCost').value) || num(p.cost) });
  $('puItem').value = ''; $('puQty').value = 1; $('puCost').value = ''; renderPurchase();
};
$('puCart').onclick = e => { const i = e.target.dataset.del; if (i != null) { puCart.splice(i, 1); renderPurchase(); } };
$('puSave').onclick = async () => {
  if (!puCart.length) { toast('பொருள் சேர்க்கவும்'); return; }
  const sid = $('puSup').value, sup = byId('suppliers', sid);
  const total = r2(puCart.reduce((s, i) => s + i.qty * i.cost, 0)), paid = Math.min(total, num($('puPaid').value));
  for (const it of puCart) { const p = byId('products', it.pid); if (p) { p.stock = num(p.stock) + it.qty; if (it.cost) p.cost = it.cost; await save('products', p); } }
  await save('purchases', { id: uid(), date: $('puDate').value || today(), supplierId: sid || '', supplier: sup?.name || '', invoice: $('puInv').value.trim(), items: puCart, total, paid, mode: $('puMode').value });
  puCart = []; $('puPaid').value = 0; $('puInv').value = ''; toast('கொள்முதல் சேமிக்கப்பட்டது. இருப்பு கூடியது ✓'); render();
};
function renderPurchase() {
  const sups = live('suppliers'), cur = $('puSup').value;
  $('puSup').innerHTML = '<option value="">-- தேர்வு --</option>' + sups.map(s => `<option value="${s.id}" ${s.id === cur ? 'selected' : ''}>${esc(s.name)}</option>`).join('');
  if (!$('puDate').value) $('puDate').value = today();
  $('puCart').innerHTML = puCart.map((i, k) => `<tr><td>${esc(i.name)} ${esc(i.size)}</td><td class="num">${i.qty}</td><td class="num">${rs(i.cost)}</td><td class="num">${rs(i.qty * i.cost)}</td><td><button class="x" data-del="${k}">✕</button></td></tr>`).join('');
  $('puTotal').textContent = rs(puCart.reduce((s, i) => s + i.qty * i.cost, 0));
  $('supBody').innerHTML = sups.map(s => { const st = supStats(s); return `<tr><td>${esc(s.name)}</td><td>${esc(s.phone)}</td><td class="num">${st.due > 0 ? `<b style="color:var(--bad)">${rs(st.due)}</b>` : '-'}</td>
    <td>${st.due > 0 ? `<button class="btn sm" data-act="pay" data-id="${s.id}">பணம் கொடு</button>` : ''} <button class="x" data-act="del" data-id="${s.id}">✕</button></td></tr>`; }).join('') || '<tr><td colspan="4" class="muted">இல்லை</td></tr>';
  $('puBody').innerHTML = live('purchases').slice().reverse().slice(0, 100).map(p => `<tr><td>${fmtDate(p.date)}</td><td>${esc(p.supplier)}</td><td>${p.items.map(i => esc(i.name) + ' ×' + i.qty).join(', ')}</td><td class="num">${rs(p.total)}</td><td class="num">${rs(p.paid)}</td></tr>`).join('') || '<tr><td colspan="5" class="muted">இல்லை</td></tr>';
}

// ================= EXPENSES =================
$('eSave').onclick = async () => {
  const amt = num($('eAmt').value); if (amt <= 0) { toast('தொகை போடவும்'); return; }
  await save('expenses', { id: uid(), date: $('eDate').value || today(), cat: $('eCat').value, amount: amt, mode: $('eMode').value, note: $('eNote').value.trim() });
  $('eAmt').value = ''; $('eNote').value = ''; toast('செலவு சேமிக்கப்பட்டது'); render();
};
$('eMonth').oninput = () => renderExpenses();
$('eBody').onclick = async e => { const x = byId('expenses', e.target.dataset.id); if (x && confirm('நீக்கவா?')) { await remove('expenses', x); render(); } };
function renderExpenses() {
  const cur = $('eCat').value;
  $('eCat').innerHTML = S.expCats.map(c => `<option value="${esc(c)}" ${c === cur ? 'selected' : ''}>${esc(c)}</option>`).join('');
  if (!$('eDate').value) $('eDate').value = today();
  if (!$('eMonth').value) $('eMonth').value = today().slice(0, 7);
  const m = $('eMonth').value, list = live('expenses').filter(x => x.date.startsWith(m)).sort((a, b) => b.date.localeCompare(a.date));
  $('eTotal').textContent = 'மொத்தம் ' + rs(list.reduce((s, x) => s + num(x.amount), 0));
  $('eBody').innerHTML = list.map(x => `<tr><td>${fmtDate(x.date)}</td><td>${esc(x.cat)}</td><td>${esc(x.note)}</td><td>${MODE[x.mode]}</td><td class="num">${rs(x.amount)}</td><td><button class="x" data-id="${x.id}">✕</button></td></tr>`).join('') || '<tr><td colspan="6" class="muted">இல்லை</td></tr>';
}

// ================= ONLINE ORDERS =================
const OST = { new: '🆕 புதியது', confirmed: '✅ உறுதி', shipped: '🚚 அனுப்பியாச்சு', done: '✔️ முடிந்தது', cancelled: '❌ ரத்து' };
function shopLink() {
  if (S.server && S.url) return new URL('./', S.url).href;
  const m = /\/macros\/s\/([^/]+)\//.exec(S.url || '');
  if (!m) return '';
  const base = location.protocol === 'https:' ? location.href.replace(/[^/]*([?#].*)?$/, '') : SITE;
  return base + 'shop.html#' + m[1];
}
$('oFilter').onchange = () => renderOrders();
$('oRefresh').onclick = () => pullOrders(true);
function renderOrders() {
  const link = shopLink();
  $('shopLinkBox').innerHTML = link
    ? `Customer-கள் இந்த link-ல் உங்கள் dress-களை பார்த்து ஆர்டர் செய்யலாம்:<br><a href="${esc(link)}" target="_blank" rel="noopener"><b>${esc(link)}</b></a>
       <div class="row" style="margin-top:8px"><button class="btn sec" id="copyShop">📋 Link copy</button>
       <a class="btn" target="_blank" rel="noopener" href="${esc(waLink('', `${S.name} – எங்கள் கடையின் dress-களை online-ல் பாருங்கள், ஆர்டர் செய்யுங்கள்: ${link}`))}">WhatsApp-ல் பகிர்</a></div>`
    : 'Online கடை link வர முதலில் Google Sheet இணைக்கவும் (❓ உதவி பார்க்கவும்).';
  const cb = $('copyShop'); if (cb) cb.onclick = () => navigator.clipboard?.writeText(link).then(() => toast('Copy ஆச்சு ✓'), () => toast(link, 6000));
  const all = $('oFilter').value === 'all';
  const list = live('orders').filter(o => all || ['new', 'confirmed', 'shipped'].includes(o.status)).sort((a, b) => num(b.created) - num(a.created));
  $('oList').innerHTML = list.map(o => `<div class="order ${o.status === 'new' ? 'isnew' : ''}">
    <div class="row" style="justify-content:space-between"><b>ஆர்டர் ${esc(o.no)}</b><span class="muted">${fmtDate(o.date)} ${esc(o.time)}</span></div>
    <div><b>${esc(o.name)}</b> · ${esc(o.phone)} · ${o.delivery === 'home' ? '🚚 வீட்டுக்கு அனுப்பவும்' : '🏬 கடையில் வாங்குவார்'}</div>
    ${o.addr ? `<div class="muted">முகவரி: ${esc(o.addr)}</div>` : ''}${o.note ? `<div class="muted">குறிப்பு: ${esc(o.note)}</div>` : ''}
    <table style="margin-top:6px">${(o.items || []).map(i => `<tr><td>${esc(i.name)} ${esc(i.size)} ${esc(i.color)}</td><td class="num">${num(i.qty)} × ${rs(i.price)}</td><td class="num">${rs(num(i.qty) * num(i.price))}</td></tr>`).join('')}
    ${num(o.off) ? `<tr><td>Coupon ${esc(o.coupon)}</td><td></td><td class="num">− ${rs(o.off)}</td></tr>` : ''}${num(o.del) ? `<tr><td>டெலிவரி</td><td></td><td class="num">${rs(o.del)}</td></tr>` : ''}
    <tr><td><b>மொத்தம்</b></td><td></td><td class="num"><b>${rs(o.total)}</b></td></tr></table>
    <div class="row" style="margin-top:8px">
      <select data-st="${esc(o.id)}">${Object.entries(OST).map(([k, v]) => `<option value="${k}" ${k === o.status ? 'selected' : ''}>${v}</option>`).join('')}</select>
      <a class="btn sec" target="_blank" rel="noopener" href="${esc(waLink(o.phone, `வணக்கம் ${o.name}, ${S.name}-ல் உங்கள் ஆர்டர் ${o.no} (₹${o.total}) கிடைத்தது. நன்றி 🙏`))}">WhatsApp</a>
      <button class="btn" data-bill="${esc(o.id)}">🧾 பில்லாக மாற்று</button>
    </div></div>`).join('') || '<p class="muted">ஆர்டர் இல்லை.</p>';
}
$('oList').addEventListener('change', async e => {
  const o = byId('orders', e.target.dataset.st); if (!o) return;
  o.status = e.target.value; await save('orders', o); render(); toast('மாற்றப்பட்டது');
});
$('oList').addEventListener('click', async e => {
  const o = byId('orders', e.target.dataset.bill); if (!o) return;
  if (cart.length && !confirm('இப்போது உள்ள பில் அழிக்கப்படும். தொடரவா?')) return;
  resetBill();
  for (const i of o.items || []) { const p = byId('products', i.pid) || live('products').find(p => p.code === i.code); if (p) addToCart(p, num(i.qty)); }
  $('bPhone').value = o.phone || ''; $('bName').value = o.name || ''; $('bNote').value = 'Online ஆர்டர் ' + o.no;
  if (num(o.off)) { $('bDisc').value = o.off; $('bDiscType').value = 'rs'; }
  if (o.status === 'new') { o.status = 'confirmed'; await save('orders', o); }
  showTab('bill'); renderCart();
});

// ================= PROMOTION =================
const promoRec = () => byId('promo', 'promo') || { id: 'promo', coupons: [] };
let bannerPending = null;
$('prImg').onchange = async e => {
  const f = e.target.files[0]; if (!f) return;
  bannerPending = await shrinkImage(f, 1200); $('prImgPrev').src = bannerPending; $('prImgPrev').classList.remove('hidden');
};
$('prSave').onclick = async () => {
  const pr = { ...promoRec() };
  Object.assign(pr, { banner: $('prBanner').value.trim(), bannerSub: $('prSub').value.trim(), strip: $('prStrip').value.trim(), showCoupon: $('prShowCoupon').value.trim(),
    hours: $('prHours').value.trim(), delCharge: num($('prDel').value), freeMin: num($('prFree').value), maps: $('prMaps').value.trim(), insta: $('prInsta').value.trim(), fb: $('prFb').value.trim() });
  for (const k of ['maps', 'insta', 'fb']) if (pr[k] && !/^https:\/\//.test(pr[k])) { toast('Link https:// என்று தொடங்க வேண்டும்'); return; }
  if (bannerPending) {
    if (!S.url || !navigator.onLine) { toast('Banner படம் போட இணையம் + server இணைப்பு தேவை'); return; }
    try { pr.bannerImg = await uploadPhoto(bannerPending, 'banner'); bannerPending = null; } catch (e) { toast('படம் போக முடியவில்லை: ' + e.message); return; }
  }
  await save('promo', pr); toast('சேமிக்கப்பட்டது ✓ (online கடையில் சில நிமிடங்களில் தெரியும்)'); render();
};
$('cpAdd').onclick = async () => {
  const code = $('cpCode').value.trim().toUpperCase().replace(/\s+/g, ''), value = num($('cpVal').value);
  if (!code || value <= 0) { toast('Code, அளவு போடவும்'); return; }
  const pr = { ...promoRec() }; pr.coupons = (pr.coupons || []).filter(c => c.code !== code);
  pr.coupons.push({ code, type: $('cpType').value, value, min: num($('cpMin').value), max: num($('cpMax').value), until: $('cpUntil').value, active: true });
  await save('promo', pr); ['cpCode', 'cpVal', 'cpMax', 'cpUntil'].forEach(i => $(i).value = ''); $('cpMin').value = 0; toast('Coupon சேர்க்கப்பட்டது ✓'); render();
};
$('cpBody').onclick = async e => {
  const code = e.target.dataset.cp; if (!code) return;
  const pr = { ...promoRec() }; pr.coupons = [...(pr.coupons || [])];
  const i = pr.coupons.findIndex(c => c.code === code); if (i < 0) return;
  if (e.target.dataset.act === 'del') { if (!confirm(code + ' நீக்கவா?')) return; pr.coupons.splice(i, 1); }
  else pr.coupons[i] = { ...pr.coupons[i], active: !pr.coupons[i].active };
  await save('promo', pr); render();
};
const sentKey = () => 'bcSent_' + today();
$('bcDue').onchange = () => renderPromo();
$('bcCopy').onclick = () => {
  const nums = bcList().map(x => x.c.phone).join(', ');
  navigator.clipboard?.writeText(nums).then(() => toast('Copy ஆச்சு ✓'), () => toast(nums, 8000));
};
function bcList() { return live('customers').filter(c => String(c.phone || '').replace(/\D/g, '').length >= 10).map(c => ({ c, st: custStats(c) })).filter(x => !$('bcDue').checked || x.st.due <= 0); }
$('bcBody').onclick = e => {
  const a = e.target.closest('a[data-ph]'); if (!a) return;
  const sent = new Set(meta[sentKey()] || []); sent.add(a.dataset.ph); setMeta(sentKey(), [...sent]);
  setTimeout(renderPromo, 300);
};
function renderPromo() {
  const pr = promoRec(), f = document.activeElement;
  const set = (id, v) => { if ($(id) !== f) $(id).value = v ?? ''; };
  set('prBanner', pr.banner); set('prSub', pr.bannerSub); set('prStrip', pr.strip); set('prShowCoupon', pr.showCoupon); set('prHours', pr.hours);
  set('prDel', pr.delCharge || ''); set('prFree', pr.freeMin || ''); set('prMaps', pr.maps); set('prInsta', pr.insta); set('prFb', pr.fb);
  if (!bannerPending) { $('prImgPrev').classList.toggle('hidden', !pr.bannerImg); if (pr.bannerImg) $('prImgPrev').src = photoUrl(pr.bannerImg); }
  $('cpBody').innerHTML = (pr.coupons || []).map(c => `<tr><td><b>${esc(c.code)}</b></td><td>${c.type === 'pc' ? c.value + '%' : rs(c.value)}${c.max ? ' (அதிகம் ' + rs(c.max) + ')' : ''}</td>
    <td>${c.min ? rs(c.min) : '-'}</td><td>${c.until ? fmtDate(c.until) : '-'}</td>
    <td><button class="btn sm ${c.active ? '' : 'sec'}" data-cp="${esc(c.code)}" data-act="toggle">${c.active ? 'செயலில்' : 'நிறுத்தம்'}</button></td>
    <td><button class="x" data-cp="${esc(c.code)}" data-act="del">✕</button></td></tr>`).join('') || '<tr><td colspan="6" class="muted">Coupon இல்லை</td></tr>';
  if ($('bcMsg') !== f && !$('bcMsg').dataset.touched) {
    const link = shopLink();
    $('bcMsg').value = `வணக்கம்! 🙏 ${S.name}-ல் ${pr.banner || 'புதிய collection வந்துவிட்டது'}${pr.bannerSub ? ' – ' + pr.bannerSub : ''}.${(pr.coupons || []).find(c => c.active) ? ` Coupon: ${(pr.coupons || []).find(c => c.active).code}` : ''}${link ? `\nOnline-ல் பாருங்கள்: ${link}` : ''}${S.addr ? '\n📍 ' + S.addr : ''}`;
  }
  const sent = new Set(meta[sentKey()] || []), msg = $('bcMsg').value;
  $('bcBody').innerHTML = bcList().slice(0, 500).map(({ c }) => `<tr><td>${esc(c.name)}</td><td>${esc(c.phone)}</td>
    <td>${sent.has(c.phone) ? '<span class="tag ok">அனுப்பியாச்சு ✓</span>' : ''}</td>
    <td><a class="btn sm" data-ph="${esc(c.phone)}" target="_blank" rel="noopener" href="${esc(waLink(c.phone, msg.replace('வணக்கம்!', 'வணக்கம் ' + c.name + '!')))}">அனுப்பு</a></td></tr>`).join('')
    || '<tr><td class="muted">போன் எண் உள்ள வாடிக்கையாளர் இல்லை</td></tr>';
}
$('bcMsg').addEventListener('input', () => { $('bcMsg').dataset.touched = 1; });
$('bcMsg').addEventListener('change', () => renderPromo());

// ================= REPORT =================
$('rpPresets').onclick = e => {
  const p = e.target.dataset.p; if (!p) return;
  const d = new Date(), Y = d.getFullYear(), M = d.getMonth();
  let f = today(), t = today();
  if (p === 'yday') { const y = new Date(Y, M, d.getDate() - 1); f = t = ymd(y); }
  if (p === 'week') { f = ymd(new Date(Y, M, d.getDate() - ((d.getDay() + 6) % 7))); }
  if (p === 'month') f = ymd(new Date(Y, M, 1));
  if (p === 'lmonth') { f = ymd(new Date(Y, M - 1, 1)); t = ymd(new Date(Y, M, 0)); }
  if (p === 'year') f = ymd(new Date(Y, 0, 1));
  $('rpFrom').value = f; $('rpTo').value = t; renderReport();
};
['rpFrom', 'rpTo'].forEach(i => $(i).addEventListener('input', () => renderReport()));
$('rpPrint').onclick = () => printHtml(`${shopHead()}<h3 style="text-align:center">அறிக்கை ${fmtDate($('rpFrom').value)} – ${fmtDate($('rpTo').value)}</h3><div class="rep">${$('rpOut').innerHTML}</div>`, 'ra4');
function renderReport() {
  if (!$('rpFrom').value) $('rpFrom').value = today();
  if (!$('rpTo').value) $('rpTo').value = today();
  const f = $('rpFrom').value, t = $('rpTo').value, inR = x => x.date >= f && x.date <= t;
  const bills = live('bills').filter(b => inR(b) && !b.cancelled && !b.opening);
  const rets = live('returns').filter(inR), exps = live('expenses').filter(inR);
  const cpays = live('payments').filter(p => inR(p) && p.kind === 'customer'), spays = live('payments').filter(p => inR(p) && p.kind === 'supplier');
  const purs = live('purchases').filter(inR);
  const sum = (a, fn) => a.reduce((s, x) => s + num(fn(x)), 0);
  const sales = sum(bills, b => b.total), gst = sum(bills, b => b.gst), retAmt = sum(rets, r => r.amount);
  const cost = sum(bills, b => b.items.reduce((s, i) => s + num(i.cost) * i.qty, 0)) - sum(rets, r => r.items.reduce((s, i) => s + num(i.cost) * i.qty, 0));
  const gross = sales - gst - retAmt - cost, expT = sum(exps, x => x.amount), net = gross - expT;
  const pc = k => sum(bills, b => b.pay?.[k]);
  const credit = sum(bills, b => b.due), recv = sum(cpays, p => p.amount);
  const cashIn = pc('cash') + sum(cpays.filter(p => p.mode === 'cash'), p => p.amount)
    - sum(rets.filter(r => r.mode === 'cash' || r.mode === 'exchange'), r => r.amount) - sum(exps.filter(x => x.mode === 'cash'), x => x.amount)
    - sum(purs.filter(p => p.mode === 'cash'), p => p.paid) - sum(spays.filter(p => p.mode === 'cash'), p => p.amount);
  const items = sum(bills, b => b.items.reduce((s, i) => s + i.qty, 0));
  // groups
  const grp = (keyFn) => { const m = {}; bills.forEach(b => b.items.forEach(i => { const k = keyFn(i, b) || 'மற்றவை'; m[k] = m[k] || { q: 0, s: 0 }; m[k].q += i.qty; m[k].s += i.qty * i.rate; })); return Object.entries(m).sort((a, b) => b[1].s - a[1].s); };
  const bars = (rows, lim = 10) => { const mx = Math.max(1, ...rows.map(r => r[1].s)); return rows.slice(0, lim).map(([k, v]) => `<tr><td>${esc(k)}</td><td style="width:40%"><div class="bar" style="width:${(v.s / mx * 100).toFixed(1)}%"></div></td><td class="num">${v.q}</td><td class="num">${rs(v.s)}</td></tr>`).join('') || '<tr><td class="muted">-</td></tr>'; };
  const staff = {}; bills.forEach(b => { const k = b.staff || '-'; staff[k] = staff[k] || { q: 0, s: 0 }; staff[k].q++; staff[k].s += b.total; });
  const days = {}; bills.forEach(b => { days[b.date] = (days[b.date] || 0) + b.total; });
  const dayRows = Object.entries(days).sort(); const dmx = Math.max(1, ...dayRows.map(d => d[1]));
  const expCat = {}; exps.forEach(x => { expCat[x.cat] = (expCat[x.cat] || 0) + num(x.amount); });
  const low = live('products').filter(p => num(p.stock) <= num(p.min));
  $('rpOut').innerHTML = `
  <div class="stats">
    <div class="stat hl">விற்பனை<b>${rs(sales)}</b><span class="muted">${bills.length} பில் · ${items} பொருள்</span></div>
    <div class="stat">நிகர லாபம்<b style="color:${net >= 0 ? 'var(--ok)' : 'var(--bad)'}">${rs(net)}</b><span class="muted">மொத்த லாபம் ${rs(gross)} − செலவு ${rs(expT)}</span></div>
    <div class="stat">கல்லாப்பெட்டியில் ரொக்கம்<b>${rs(cashIn)}</b><span class="muted">ரொக்க வரவு − ரொக்க செலவு</span></div>
    <div class="stat">சராசரி பில்<b>${rs(bills.length ? sales / bills.length : 0)}</b></div>
  </div>
  <div class="stats">
    <div class="stat">💵 ரொக்கம்<b>${rs(pc('cash'))}</b></div><div class="stat">📱 UPI<b>${rs(pc('upi'))}</b></div><div class="stat">💳 கார்டு<b>${rs(pc('card'))}</b></div>
    <div class="stat">📒 கடன் கொடுத்தது<b>${rs(credit)}</b></div><div class="stat">கடன் வசூல்<b>${rs(recv)}</b></div>
    <div class="stat">↩️ திருப்பம்<b>${rs(retAmt)}</b><span class="muted">${rets.length} முறை</span></div>
    <div class="stat">GST<b>${rs(gst)}</b></div><div class="stat">பொருள் வாங்கிய விலை<b>${rs(cost)}</b></div>
    <div class="stat">கொள்முதல்<b>${rs(sum(purs, p => p.total))}</b></div><div class="stat">செலவுகள்<b>${rs(expT)}</b></div>
  </div>
  <div class="grid2">
    <div class="card"><b>நாள் வாரியான விற்பனை</b><table>${dayRows.map(([d, v]) => `<tr><td>${fmtDate(d)}</td><td style="width:55%"><div class="bar" style="width:${(v / dmx * 100).toFixed(1)}%"></div></td><td class="num">${rs(v)}</td></tr>`).join('') || '<tr><td class="muted">-</td></tr>'}</table></div>
    <div class="card"><b>அதிகம் விற்ற பொருட்கள்</b><table>${bars(grp(i => i.name + (i.size ? ' (' + i.size + ')' : '')))}</table></div>
    <div class="card"><b>வகை வாரியாக</b><table>${bars(grp(i => i.cat))}</table></div>
    <div class="card"><b>ஊழியர் வாரியாக</b><table>${Object.entries(staff).map(([k, v]) => `<tr><td>${esc(k)}</td><td class="num">${v.q} பில்</td><td class="num">${rs(v.s)}</td></tr>`).join('') || '<tr><td class="muted">-</td></tr>'}</table></div>
    <div class="card"><b>செலவு வகை</b><table>${Object.entries(expCat).map(([k, v]) => `<tr><td>${esc(k)}</td><td class="num">${rs(v)}</td></tr>`).join('') || '<tr><td class="muted">-</td></tr>'}</table></div>
    <div class="card"><b>குறைந்த இருப்பு (${low.length})</b><table>${low.slice(0, 30).map(p => `<tr><td>${esc(p.name)} ${esc(p.size)}</td><td class="num" style="color:var(--bad)">${num(p.stock)}</td></tr>`).join('') || '<tr><td class="muted">எல்லாம் இருப்பில் உள்ளது 👍</td></tr>'}</table></div>
  </div>
  <div class="row"><button class="btn sec" onclick="exportBills()">⬇️ பில்கள் Excel (CSV)</button><button class="btn sec" onclick="exportItems()">⬇️ விற்ற பொருட்கள் Excel (CSV)</button></div>`;
}
function rangeBills() { const f = $('rpFrom').value, t = $('rpTo').value; return live('bills').filter(b => b.date >= f && b.date <= t && !b.opening); }
function exportBills() {
  download(`bills-${$('rpFrom').value}-${$('rpTo').value}.csv`, toCsv([['பில் எண்', 'தேதி', 'நேரம்', 'வாடிக்கையாளர்', 'போன்', 'விற்றவர்', 'மொத்தம்', 'தள்ளுபடி', 'GST', 'செலுத்தியது', 'ரொக்கம்', 'UPI', 'கார்டு', 'கடன்', 'நிலை'],
    ...rangeBills().map(b => [b.no, fmtDate(b.date), b.time, b.customer, b.phone, b.staff, b.total, b.disc, b.gst, b.paid, b.pay.cash, b.pay.upi, b.pay.card, b.due, b.cancelled ? 'ரத்து' : ''])]));
}
function exportItems() {
  const rows = [['பில் எண்', 'தேதி', 'குறியீடு', 'பொருள்', 'வகை', 'சைஸ்', 'எண்ணிக்கை', 'விலை', 'தொகை', 'வாங்கிய விலை']];
  rangeBills().filter(b => !b.cancelled).forEach(b => b.items.forEach(i => rows.push([b.no, fmtDate(b.date), i.code, i.name, i.cat, i.size, i.qty, i.rate, i.qty * i.rate, i.cost])));
  download(`items-${$('rpFrom').value}-${$('rpTo').value}.csv`, toCsv(rows));
}

// ================= SETTINGS =================
function fillSettings() {
  $('stName').value = S.name; $('stAddr').value = S.addr; $('stPhone').value = S.phone; $('stWa').value = S.wa; $('stGstin').value = S.gstin; $('stUpi').value = S.upi; $('stFooter').value = S.footer;
  $('stGstMode').value = S.gstMode; $('stGst').value = S.gst; $('stPrinter').value = S.printer; $('stDevice').value = S.device;
  $('stStaff').value = S.staff.join(', '); $('stPin').value = S.pin; $('stExpCats').value = S.expCats.join(', ');
  $('stUrl').value = S.url && !S.server ? S.url + (S.key ? '#' + S.key : '') : '';
  $('stServerBox').classList.toggle('hidden', !S.server); $('stSheetBox').classList.toggle('hidden', !!S.server);
  if (S.server) $('stServerInfo').textContent = (S.key ? '✅ இணைக்கப்பட்டது: ' : '⚠️ Login செய்யவில்லை: ') + new URL('./', S.url).href;
}
$('stPass').onclick = () => {
  modal(`<h3>🔑 புதிய Password</h3><label>Password<input id="npw" type="password" autocomplete="new-password"></label><label>மீண்டும்<input id="npw2" type="password" autocomplete="new-password"></label>
    <p class="muted">மற்ற எல்லா phone / கணினியிலும் புதிய password-ஆல் மீண்டும் login செய்ய வேண்டும்.</p><button class="btn" id="npwGo" style="margin-top:10px">மாற்று</button>`);
  $('npwGo').onclick = async () => {
    if ($('npw').value !== $('npw2').value) { toast('இரண்டு password-ம் ஒன்றாக இல்லை'); return; }
    try { const d = await callSheet({ action: 'password', password: $('npw').value }); S.key = d.token; await idbWrite('meta', [{ id: 'settings', v: S }]); closeModal(); toast('Password மாற்றப்பட்டது ✓'); }
    catch (e) { toast(e.message); }
  };
};
$('stLogout').onclick = async () => {
  if (!confirm('இந்த device-ல் இருந்து வெளியேறவா? (data இங்கேயே இருக்கும்)')) return;
  try { await callSheet({ action: 'logout' }); } catch {}
  S.key = ''; await idbWrite('meta', [{ id: 'settings', v: S }]); render(); loginModal(false);
};
const splitList = v => v.split(',').map(s => s.trim()).filter(Boolean);
$('stSave').onclick = async () => {
  Object.assign(S, {
    name: $('stName').value.trim() || 'Dress Shop', addr: $('stAddr').value.trim(), phone: $('stPhone').value.trim(), wa: $('stWa').value.trim(), gstin: $('stGstin').value.trim(),
    upi: $('stUpi').value.trim(), footer: $('stFooter').value.trim(), gstMode: $('stGstMode').value, gst: num($('stGst').value), printer: $('stPrinter').value,
    device: ($('stDevice').value.trim() || 'A').toUpperCase(), staff: splitList($('stStaff').value).length ? splitList($('stStaff').value) : ['உரிமையாளர்'],
    pin: $('stPin').value.trim(), expCats: splitList($('stExpCats').value).length ? splitList($('stExpCats').value) : DEFAULTS.expCats
  });
  await saveSettings(); renderCart(); toast('அமைப்புகள் சேமிக்கப்பட்டது ✓');
};
$('stLogo').onchange = async e => {
  const f = e.target.files[0]; if (!f) return;
  const img = new Image(); img.src = URL.createObjectURL(f); await img.decode();
  const k = Math.min(1, 200 / Math.max(img.width, img.height)), c = document.createElement('canvas');
  c.width = Math.round(img.width * k); c.height = Math.round(img.height * k); c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
  S.logo = c.toDataURL('image/png'); await saveSettings(); toast('லோகோ சேமிக்கப்பட்டது');
};
$('stLogoDel').onclick = async () => { S.logo = ''; await saveSettings(); };
$('stUrlSave').onclick = async () => {
  const v = $('stUrl').value.trim();
  if (!v) { S.url = ''; S.key = ''; await saveSettings(); return; }
  const [url, key] = v.split('#');
  if (!/^https:\/\/script\.google(usercontent)?\.com\//.test(url)) { toast('இது Google Script இணைப்பு போல் இல்லை. சரிபார்க்கவும்.'); return; }
  S.url = url; S.key = key || S.key || (uid() + uid()); await saveSettings(); fillSettings();
  toast('இணைப்பு சேமிக்கப்பட்டது. அனுப்புகிறது...'); syncNow(true);
};
$('stSyncNow').onclick = () => syncNow(true);
$('stPull').onclick = () => pullAll(true);
$('stBackup').onclick = () => download(`dressshop-backup-${today()}.json`, JSON.stringify({ app: 'dressshop', v: 2, S, meta, D }), 'application/json');
$('stRestore').onchange = async e => {
  const f = e.target.files[0]; if (!f) return; e.target.value = '';
  try {
    const d = JSON.parse((await f.text()).replace(/^\ufeff/, ''));
    if (d.app !== 'dressshop' || !d.D) throw 0;
    if (!confirm('இப்போது உள்ள data முழுவதும் backup-ல் உள்ளதாக மாறும். தொடரவா?')) return;
    for (const t of TYPES) { const old = await idbAll(t); await idbWrite(t, d.D[t] || [], old.map(o => o.id)); D[t] = d.D[t] || []; }
    S = { ...DEFAULTS, ...d.S }; meta = d.meta || {};
    await idbWrite('meta', [{ id: 'settings', v: S }, ...Object.entries(meta).map(([id, v]) => ({ id, v }))]);
    fillSettings(); render(); toast('மீட்டெடுக்கப்பட்டது ✓');
  } catch { toast('தவறான backup கோப்பு'); }
};
$('stDemoDel').onclick = async () => {
  const demo = live('products').filter(p => p.demo); if (!demo.length) { toast('மாதிரி பொருள் இல்லை'); return; }
  if (!confirm(demo.length + ' மாதிரி பொருட்களை நீக்கவா?')) return;
  for (const p of demo) await remove('products', p); render(); toast('நீக்கப்பட்டது');
};

// ================= ONLINE SYNC =================
let syncing = false, syncTimer = null, lastSync = null, lastErr = '';
function scheduleSync() { clearTimeout(syncTimer); syncTimer = setTimeout(() => syncNow(false), 3000); updatePills(); }
async function callSheet(payload) {
  // text/plain keeps this a "simple" request, which Google Apps Script accepts without a CORS preflight.
  const res = await fetch(S.url, { method: 'POST', body: JSON.stringify({ key: S.key, device: S.device, ...payload }), redirect: 'follow' });
  const out = await res.json();
  if (!out.ok) {
    if (S.server && (out.error === 'login' || out.error === 'setup')) { S.key = ''; await idbWrite('meta', [{ id: 'settings', v: S }]); loginModal(out.error === 'setup'); throw new Error('Login தேவை'); }
    throw new Error(out.error || 'பிழை');
  }
  return out;
}
// ---------- own server (api.php next to this page) ----------
async function detectServer() {
  if (!/^https?:$/.test(location.protocol)) return;
  try {
    const d = await (await fetch('api.php?action=ping', { cache: 'no-store' })).json();
    if (d.app !== 'dressshop') return;
    const url = new URL('api.php', location.href).href;
    if (!S.server || S.url !== url) { S.server = true; S.url = url; S.key = ''; await idbWrite('meta', [{ id: 'settings', v: S }]); }
    if (!S.key) loginModal(!d.setup);
  } catch {}
}
function loginModal(isSetup) {
  if (!$('modal').classList.contains('hidden') && $('lgPass')) return;
  modal(`<h2>${isSetup ? '🔐 புதிய Password உருவாக்கு' : '🔐 Login'}</h2>
    <p class="muted">${isSetup ? 'முதல் முறை: உங்கள் கடைக்கு ஒரு password வையுங்கள். மற்ற phone / கணினியில் இதே password போட்டால் எல்லா data-வும் வரும்.' : 'உங்கள் கடை password போடவும். பிறகு எல்லா data-வும் server-உடன் சேரும்.'}</p>
    <label>Password<input id="lgPass" type="password" autocomplete="${isSetup ? 'new-password' : 'current-password'}"></label>
    ${isSetup ? '<label>மீண்டும் Password<input id="lgPass2" type="password" autocomplete="new-password"></label>' : ''}
    <button class="btn big" id="lgGo" style="margin-top:12px;width:100%">${isSetup ? 'உருவாக்கு' : 'Login'}</button>
    <p class="muted">இப்போது வேண்டாம் என்றால் ✕ அழுத்தவும். பில் போடலாம், data இந்த device-ல் இருக்கும்.</p>`);
  $('lgPass').focus();
  $('lgPass').addEventListener('keydown', e => { if (e.key === 'Enter') $('lgGo').click(); });
  $('lgGo').onclick = async () => {
    const pw = $('lgPass').value;
    if (isSetup && pw !== $('lgPass2').value) { toast('இரண்டு password-ம் ஒன்றாக இல்லை'); return; }
    try {
      const d = await (await fetch(S.url, { method: 'POST', body: JSON.stringify({ action: isSetup ? 'setup' : 'login', password: pw, device: S.device }) })).json();
      if (!d.ok) { if (d.error === 'setup') { loginModal(true); return; } toast(d.error || 'பிழை'); return; }
      S.key = d.token; await idbWrite('meta', [{ id: 'settings', v: S }]); closeModal(); toast('இணைக்கப்பட்டது ✓');
      await pushShopInfo();
      if (!isSetup) await pullAll(false);
      syncNow(false); pullOrders(false); render();
    } catch { toast('Server-ஐ அடைய முடியவில்லை'); }
  };
}
async function syncNow(manual) {
  if (syncing) return;
  if (!S.url) { if (manual) toast('முதலில் Google Sheet இணைப்பை போடவும் ("உதவி" பார்க்கவும்)'); updatePills(); return; }
  if (!navigator.onLine) { if (manual) toast('இணையம் இல்லை. இணையம் வந்ததும் தானாக அனுப்பும்.'); updatePills(); return; }
  if (!outbox.size && !D.products.some(p => p.photoPending)) { if (manual) toast('எல்லாம் ஏற்கனவே ஆன்லைனில் உள்ளது ✓'); lastErr = ''; updatePills(); return; }
  syncing = true; updatePills();
  try {
    const upl = new Map(); // same photo on several sizes is uploaded once
    for (const p of D.products.filter(p => p.photoPending && !p.deleted)) {
      if (!upl.has(p.photoPending)) upl.set(p.photoPending, await uploadPhoto(p.photoPending, p.code + ' ' + p.name));
      p.photo = upl.get(p.photoPending); delete p.photoPending; await save('products', p);
    }
    while (outbox.size) {
      const batch = [...outbox.values()].sort((a, b) => a.ts - b.ts).slice(0, 150);
      await callSheet({ action: 'push', records: batch.map(b => { const { photoPending, ...data } = b.data; return { type: b.type, data }; }) });
      const done = batch.filter(b => outbox.get(b.id)?.ts === b.ts).map(b => b.id); // skip ones edited meanwhile
      done.forEach(k => outbox.delete(k)); await idbWrite('outbox', [], done);
    }
    lastSync = new Date(); lastErr = '';
    if (manual) toast('எல்லாம் ஆன்லைனில் சேமிக்கப்பட்டது ✓');
  } catch (e) {
    lastErr = String(e.message || e); console.warn('sync', e);
    if (manual) toast('அனுப்ப முடியவில்லை: ' + lastErr, 5000);
  } finally { syncing = false; updatePills(); if (tab === 'bills') renderBills(); }
}
async function pullAll(manual) {
  if (!S.url) { toast('முதலில் Google Sheet இணைப்பை போடவும்'); return; }
  if (!navigator.onLine) { toast('இணையம் இல்லை'); return; }
  if (manual && !confirm('ஆன்லைனில் உள்ள data இந்த கணினியில் சேரும் (புதியது மட்டும் மாறும்). தொடரவா?')) return;
  toast('ஆன்லைனில் இருந்து எடுக்கிறது...', 10000);
  try {
    const out = await callSheet({ action: 'pull' });
    const n = await mergeRemote(out.data);
    // keep bill numbers moving forward
    const mySeq = Math.max(0, ...live('bills').filter(b => b.no.startsWith((S.device || 'A') + '-')).map(b => parseInt(b.no.split('-')[1]) || 0));
    if (mySeq > num(meta.billSeq)) await setMeta('billSeq', mySeq);
    render(); toast(`${n} பதிவுகள் எடுக்கப்பட்டது ✓`);
  } catch (e) { toast('எடுக்க முடியவில்லை: ' + (e.message || e), 5000); }
}
async function mergeRemote(data) {
  let n = 0;
  // A fresh device has only the untouched sample items: drop them when the shop's real stock comes from online.
  const remoteP = new Set((data?.products || []).map(p => p.id));
  if (remoteP.size) {
    const drop = D.products.filter(p => p.demo && !remoteP.has(p.id));
    if (drop.length) { D.products = D.products.filter(p => !drop.includes(p)); await idbWrite('products', [], drop.map(p => p.id)); const ks = drop.map(p => 'products|' + p.id); ks.forEach(k => outbox.delete(k)); await idbWrite('outbox', [], ks); }
  }
  for (const t of TYPES) {
    const puts = [];
    for (const r of data?.[t] || []) {
      if (outbox.has(t + '|' + r.id)) continue; // our own unsent change is newer
      const cur = byId(t, r.id);
      if (!cur || num(r.updated) > num(cur.updated)) { if (cur) { Object.keys(cur).forEach(k => delete cur[k]); Object.assign(cur, r); } else D[t].push(r); puts.push(r); n++; }
    }
    if (puts.length) await idbWrite(t, puts);
  }
  return n;
}
// New online-shop orders, checked every few minutes while internet is on.
let lastOrderPull = 0;
async function pullOrders(manual) {
  if (!S.url || !navigator.onLine) { if (manual) toast(!S.url ? 'முதலில் Google Sheet இணைப்பை போடவும்' : 'இணையம் இல்லை'); return; }
  try {
    const before = live('orders').filter(o => o.status === 'new').length;
    const out = await callSheet({ action: 'pull', types: ['orders'] });
    await mergeRemote(out.data); lastOrderPull = Date.now();
    const after = live('orders').filter(o => o.status === 'new').length;
    if (after > before) toast(`🛒 ${after - before} புதிய online ஆர்டர்!`, 5000); else if (manual) toast('புதிய ஆர்டர் இல்லை');
    render();
  } catch (e) { if (manual) toast('எடுக்க முடியவில்லை: ' + (e.message || e), 5000); }
}
setInterval(() => pullOrders(false), 180000);
function updatePills() {
  const on = navigator.onLine;
  $('netPill').textContent = on ? '● இணையம் உள்ளது' : '● இணையம் இல்லை'; $('netPill').className = 'pill ' + (on ? 'on' : 'off');
  const n = outbox.size;
  $('syncPill').textContent = !S.url ? 'ஆன்லைன் இணைக்கவில்லை' : syncing ? 'அனுப்புகிறது...' : n ? `${n} அனுப்ப காத்திருக்கு` : 'ஆன்லைனில் சேமிப்பு ✓';
  $('syncPill').className = 'pill ' + (!S.url ? '' : n ? '' : 'on');
  const info = $('stSyncInfo');
  if (info) info.textContent = (S.url ? `இணைக்கப்பட்டது. ` : '') + (lastSync ? `கடைசியாக அனுப்பியது: ${hm(lastSync)}. ` : '') + (n ? `${n} பதிவுகள் காத்திருக்கு. ` : '') + (lastErr ? `பிழை: ${lastErr}` : '');
}
window.addEventListener('online', () => { updatePills(); syncNow(false); });
window.addEventListener('offline', updatePills);
setInterval(() => syncNow(false), 120000);

// ================= RENDER =================
function render() {
  $('shopTitle').textContent = S.name; $('lockTitle').textContent = S.name; document.title = S.name + ' - பில்லிங்';
  $('hdrLogo').classList.toggle('hidden', !S.logo); if (S.logo) $('hdrLogo').src = S.logo;
  const tb = live('bills').filter(b => b.date === today() && !b.cancelled && !b.opening);
  { const t = billTotals(cart, $('bDisc').value, $('bDiscType').value); $('mbTotal').textContent = rs(t.total); }
  { const n = live('orders').filter(o => o.status === 'new').length; $('ordBadge').textContent = n; $('ordBadge').classList.toggle('hidden', !n); }
  $('todayPill').textContent = `இன்று ${rs(tb.reduce((s, b) => s + b.total, 0))} · ${tb.length} பில்`;
  $('prodList').innerHTML = live('products').map(p => `<option value="${esc(prodLabel(p))}">${rs(p.price)} · இருப்பு ${num(p.stock)}</option>`).join('');
  $('custList').innerHTML = live('customers').filter(c => c.phone).map(c => `<option value="${esc(c.phone)}">${esc(c.name)}</option>`).join('');
  const st = $('bStaff').value;
  $('bStaff').innerHTML = S.staff.map(s => `<option value="${esc(s)}" ${s === st ? 'selected' : ''}>${esc(s)}</option>`).join('');
  // quick picks: most sold items
  const cnt = {}; live('bills').slice(-300).forEach(b => b.items.forEach(i => cnt[i.pid] = (cnt[i.pid] || 0) + i.qty));
  const quick = live('products').sort((a, b) => (cnt[b.id] || 0) - (cnt[a.id] || 0)).slice(0, 8);
  $('quickItems').innerHTML = quick.map(p => `<button data-pid="${p.id}">${esc(p.name)} ${esc(p.size)} · ${rs(p.price)}</button>`).join('');
  ({ bills: renderBills, stock: renderStock, customers: renderCustomers, returns: renderReturns, purchase: renderPurchase, expense: renderExpenses, orders: renderOrders, promo: renderPromo, report: renderReport, settings: fillSettings })[tab]?.();
  updatePills();
}
$('quickItems').onclick = e => { const p = byId('products', e.target.dataset.pid); if (p) addToCart(p, 1); };

// ================= START =================
function unlock() {
  if (!S.pin) return;
  $('lock').classList.remove('hidden'); $('lockPin').value = ''; $('lockPin').focus();
}
$('lockGo').onclick = () => { if ($('lockPin').value === S.pin) $('lock').classList.add('hidden'); else { toast('தவறான எண்'); $('lockPin').value = ''; } };
$('lockPin').addEventListener('keydown', e => { if (e.key === 'Enter') $('lockGo').click(); });

(async function start() {
  try { idb = await openDB(); }
  catch (e) { document.body.innerHTML = '<h2 style="padding:20px">இந்த browser-ல் data சேமிக்க முடியவில்லை. Google Chrome-ல் திறக்கவும்.</h2>'; return; }
  for (const t of TYPES) D[t] = await idbAll(t);
  (await idbAll('outbox')).forEach(o => outbox.set(o.id, o));
  (await idbAll('meta')).forEach(m => { if (m.id !== 'settings') meta[m.id] = m.v; else S = m.v; });
  S = { ...DEFAULTS, ...S };
  if (!meta.started) {
    await setMeta('started', 1);
    const demo = [['S101', 'காட்டன் புடவை', 'புடவை', 'Free', 'சிவப்பு', 600, 850, 20], ['S102', 'பட்டு புடவை', 'புடவை', 'Free', 'பச்சை', 2800, 3999, 6],
      ['C201', 'சுடிதார் செட்', 'சுடிதார்', 'M', 'நீலம்', 800, 1200, 12], ['C202', 'சுடிதார் செட்', 'சுடிதார்', 'L', 'நீலம்', 800, 1200, 10],
      ['K301', 'குழந்தை பிராக்', 'குழந்தைகள்', '4-5Y', 'மஞ்சள்', 280, 450, 15], ['M401', 'ஆண்கள் சட்டை', 'ஆண்கள்', 'L', 'வெள்ளை', 420, 699, 4],
      ['M402', 'வேட்டி', 'ஆண்கள்', 'Free', 'வெள்ளை', 250, 399, 25], ['N501', 'நைட்டி', 'நைட்டி', 'XL', 'பூ டிசைன்', 180, 299, 3]];
    for (const [code, name, cat, size, color, cost, price, stock] of demo) await save('products', { id: uid(), code, name, cat, size, color, cost, price, stock, min: 3, demo: true });
    await idbWrite('meta', [{ id: 'settings', v: S }]);
  }
  if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => {});
  $('langBtn').onclick = () => setLang(LANG === 'en' ? 'ta' : 'en'); setLang(LANG);
  render(); renderCart(); unlock();
  await detectServer();
  if (S.url && S.key !== undefined && navigator.onLine && (!S.server || S.key)) { await pushShopInfo(); syncNow(false); pullOrders(false); }
})();
