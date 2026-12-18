'use strict';
/* Customer-facing online shop. Reads the shop's items from the owner's Google Sheet script
   (link: shop.html#<script id>) and sends orders back to it. */
const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const num = v => Number(v) || 0;
const rs = n => '₹' + (Math.round(num(n) * 100) / 100).toLocaleString('en-IN');
const photoUrl = id => `https://drive.google.com/thumbnail?id=${encodeURIComponent(id)}&sz=w800`;
const store = { get(k, d) { try { return JSON.parse(localStorage.getItem('shop_' + k)) ?? d; } catch { return d; } }, set(k, v) { try { localStorage.setItem('shop_' + k, JSON.stringify(v)); } catch {} } };
function toast(m, ms = 2600) { const t = $('toast'); t.textContent = tr(m); t.style.display = 'block'; clearTimeout(t._h); t._h = setTimeout(() => t.style.display = 'none', ms); }

const sid = (location.hash.slice(1) || new URLSearchParams(location.search).get('s') || '').replace(/[^\w-]/g, '');
const API = sid ? `https://script.google.com/macros/s/${sid}/exec` : '';
let shop = {}, products = [], groups = [], cat = '', cart = store.get('cart_' + sid, []);
const chosen = {}; // group key -> chosen product id

function groupItems() {
  const m = new Map();
  for (const p of products) {
    const k = [p.name, p.color, p.cat].join('|');
    if (!m.has(k)) m.set(k, { key: k, name: p.name, color: p.color, cat: p.cat, items: [] });
    m.get(k).items.push(p);
  }
  groups = [...m.values()];
  for (const g of groups) {
    g.photo = (g.items.find(p => p.photo) || {}).photo || '';
    g.desc = (g.items.find(p => p.desc) || {}).desc || '';
    g.min = Math.min(...g.items.map(p => num(p.price))); g.max = Math.max(...g.items.map(p => num(p.price)));
    g.inStock = g.items.some(p => p.stock > 0);
  }
  groups.sort((a, b) => (b.inStock - a.inStock) || (!!b.photo - !!a.photo) || a.name.localeCompare(b.name));
}
const byId = id => products.find(p => p.id === id);

function renderHead() {
  $('shopName').textContent = shop.name || 'Dress Shop';
  document.title = (shop.name || 'Dress Shop') + ' - Online கடை';
  $('shopAddr').textContent = [shop.addr, shop.phone].filter(Boolean).join(' · ');
  $('logo').classList.toggle('hidden', !shop.logo || !/^data:image\//.test(shop.logo)); if (shop.logo && /^data:image\//.test(shop.logo)) $('logo').src = shop.logo;
  $('foot').innerHTML = `${esc(shop.name || '')}${shop.addr ? ' · ' + esc(shop.addr) : ''}${shop.phone ? '<br>போன்: ' + esc(shop.phone) : ''}`;
}
function renderCats() {
  const cats = [...new Set(groups.map(g => g.cat).filter(Boolean))].sort();
  $('cats').innerHTML = [['', 'எல்லாம்'], ...cats.map(c => [c, c])].map(([v, l]) => `<button type="button" data-c="${esc(v)}" class="${v === cat ? 'on' : ''}">${esc(l)}</button>`).join('');
}
$('cats').onclick = e => { const b = e.target.closest('button'); if (!b) return; cat = b.dataset.c; renderCats(); renderGrid(); };
$('q').oninput = () => renderGrid();
function renderGrid() {
  const q = $('q').value.trim().toLowerCase();
  const list = groups.filter(g => (!cat || g.cat === cat) && (!q || [g.name, g.color, g.cat, g.desc, ...g.items.map(p => p.size + ' ' + p.code)].join(' ').toLowerCase().includes(q)));
  $('status').classList.toggle('hidden', !!list.length);
  if (!list.length && products.length) $('status').textContent = tr('பொருள் கிடைக்கவில்லை');
  $('grid').innerHTML = list.map(g => {
    const sel = chosen[g.key] || (g.items.length === 1 ? g.items[0].id : '');
    const p = sel && byId(sel);
    const sizes = g.items.length > 1 || g.items[0].size
      ? `<div class="sizes">${g.items.map(i => `<button type="button" data-g="${esc(g.key)}" data-p="${esc(i.id)}" class="${i.id === sel ? 'on' : ''}" ${i.stock > 0 ? '' : 'disabled'}>${esc(i.size || '-')}</button>`).join('')}</div>` : '';
    const price = p ? rs(p.price) : (g.min === g.max ? rs(g.min) : `${rs(g.min)} – ${rs(g.max)}`);
    return `<div class="card">
      <div class="ph" data-zoom="${esc(g.key)}">${g.photo ? `<img src="${esc(photoUrl(g.photo))}" alt="${esc(g.name)}" loading="lazy">` : '👗'}</div>
      <div class="info"><b>${esc(g.name)}</b><span class="muted">${esc([g.color, g.cat].filter(Boolean).join(' · '))}</span>
        <span class="price">${price}</span>${sizes}
        ${g.inStock ? `<button class="btn" type="button" data-add="${esc(g.key)}">🛒 Cart-ல் சேர்</button>` : '<span class="muted">இருப்பு இல்லை</span>'}
      </div></div>`;
  }).join('');
}
$('grid').onclick = e => {
  const sb = e.target.closest('[data-p]');
  if (sb) { chosen[sb.dataset.g] = sb.dataset.p; renderGrid(); return; }
  const ab = e.target.closest('[data-add]');
  if (ab) {
    const g = groups.find(g => g.key === ab.dataset.add);
    const pid = chosen[g.key] || (g.items.filter(p => p.stock > 0).length === 1 ? g.items.find(p => p.stock > 0).id : '');
    if (!pid) { toast('முதலில் சைஸ் தேர்வு செய்யவும்'); return; }
    addCart(pid); return;
  }
  const z = e.target.closest('[data-zoom]');
  if (z) {
    const g = groups.find(g => g.key === z.dataset.zoom);
    modal(`<div class="zoom">${g.photo ? `<img src="${esc(photoUrl(g.photo))}" alt="">` : ''}<h2>${esc(g.name)}</h2>
      <p class="muted">${esc([g.color, g.cat].filter(Boolean).join(' · '))}</p>${g.desc ? `<p>${esc(g.desc)}</p>` : ''}
      <p>${g.items.map(i => `${esc(i.size || '')} ${rs(i.price)} ${i.stock > 0 ? '' : '(இருப்பு இல்லை)'}`).join('<br>')}</p></div>`);
  }
};
function addCart(pid) {
  const p = byId(pid); if (!p) return;
  const line = cart.find(c => c.pid === pid);
  const have = line ? line.qty : 0;
  if (have + 1 > p.stock) { toast(`இருப்பு ${p.stock} மட்டுமே`); return; }
  if (line) line.qty++; else cart.push({ pid, qty: 1 });
  saveCart(); toast('Cart-ல் சேர்க்கப்பட்டது ✓');
}
function cartLines() { return cart.map(c => ({ ...c, p: byId(c.pid) })).filter(c => c.p); }
function cartTotal() { return cartLines().reduce((s, c) => s + c.qty * num(c.p.price), 0); }
function saveCart() {
  cart = cartLines().map(({ pid, qty }) => ({ pid, qty }));
  store.set('cart_' + sid, cart);
  const n = cart.reduce((s, c) => s + c.qty, 0);
  $('cartbar').classList.toggle('hidden', !n);
  $('cartCount').textContent = `${n} பொருள்`; $('cartTotal').textContent = rs(cartTotal());
}

// ---------- modal ----------
function modal(html) { $('mBody').innerHTML = html; $('modal').classList.remove('hidden'); }
function closeModal() { $('modal').classList.add('hidden'); }
$('mClose').onclick = closeModal;
$('modal').onclick = e => { if (e.target.id === 'modal') closeModal(); };
document.addEventListener('keydown', e => { if (e.key === 'Escape') closeModal(); });

// ---------- cart & order ----------
const form = store.get('form', { name: '', phone: '', addr: '', delivery: 'shop' });
$('openCart').onclick = showCart;
function showCart() {
  const lines = cartLines();
  if (!lines.length) { closeModal(); return; }
  modal(`<h2>🛒 உங்கள் Cart</h2>
    ${lines.map(c => `<div class="line">${c.p.photo ? `<img src="${esc(photoUrl(c.p.photo))}" alt="">` : '<div class="ph">👗</div>'}
      <div><b>${esc(c.p.name)}</b><div class="muted">${esc([c.p.size, c.p.color].filter(Boolean).join(' · '))} · ${rs(c.p.price)}</div></div>
      <div class="qty"><button type="button" data-dq="${esc(c.pid)}" data-d="-1">−</button><b>${c.qty}</b><button type="button" data-dq="${esc(c.pid)}" data-d="1">+</button></div></div>`).join('')}
    <p style="text-align:right">மொத்தம்: <span class="big">${rs(cartTotal())}</span></p>
    <form id="ordForm">
      <label>உங்கள் பெயர் *<input id="fName" required maxlength="80" value="${esc(form.name)}"></label>
      <label>போன் எண் (WhatsApp) *<input id="fPhone" required inputmode="tel" maxlength="15" value="${esc(form.phone)}"></label>
      <div class="radio"><label><input type="radio" name="dl" value="shop" ${form.delivery !== 'home' ? 'checked' : ''}> 🏬 கடையில் வாங்குவேன்</label>
        <label><input type="radio" name="dl" value="home" ${form.delivery === 'home' ? 'checked' : ''}> 🚚 வீட்டுக்கு அனுப்பவும்</label></div>
      <label id="addrBox">முகவரி<textarea id="fAddr" rows="2" maxlength="300">${esc(form.addr)}</textarea></label>
      <label>குறிப்பு (தேவைப்பட்டால்)<input id="fNote" maxlength="300"></label>
      <button class="btn" id="sendBtn" style="width:100%;margin-top:14px;font-size:18px" type="submit">✅ ஆர்டர் அனுப்பு</button>
      <p class="muted">ஆர்டர் அனுப்பியதும் கடையிலிருந்து உங்களை தொடர்பு கொள்வார்கள்.</p>
    </form>`);
  const syncAddr = () => $('addrBox').classList.toggle('hidden', document.querySelector('input[name=dl]:checked').value !== 'home');
  document.querySelectorAll('input[name=dl]').forEach(r => r.onchange = syncAddr); syncAddr();
  $('ordForm').onsubmit = submitOrder;
}
$('mBody').addEventListener('click', e => {
  const b = e.target.closest('[data-dq]'); if (!b) return;
  const c = cart.find(c => c.pid === b.dataset.dq), p = byId(b.dataset.dq); if (!c || !p) return;
  const q = c.qty + num(b.dataset.d);
  if (q > p.stock) { toast(`இருப்பு ${p.stock} மட்டுமே`); return; }
  if (q <= 0) cart = cart.filter(x => x !== c); else c.qty = q;
  saveCart(); showCart();
});
function waLink(phone, text) {
  let ph = String(phone || '').replace(/\D/g, ''); if (ph.length === 10) ph = '91' + ph;
  return `https://wa.me/${ph}?text=${encodeURIComponent(text)}`;
}
async function submitOrder(e) {
  e.preventDefault();
  const delivery = document.querySelector('input[name=dl]:checked').value;
  Object.assign(form, { name: $('fName').value.trim(), phone: $('fPhone').value.trim(), addr: $('fAddr').value.trim(), delivery });
  if (form.phone.replace(/\D/g, '').length < 10) { toast('சரியான போன் எண் போடவும்'); return; }
  if (delivery === 'home' && !form.addr) { toast('முகவரி போடவும்'); return; }
  store.set('form', form);
  const lines = cartLines(), note = $('fNote').value.trim();
  const text = `🛍️ *${shop.name || 'Dress Shop'}* – புதிய ஆர்டர்\n` + lines.map(c => `${c.p.name} ${c.p.size || ''} ${c.p.color || ''} x${c.qty} = ₹${c.qty * num(c.p.price)}`).join('\n')
    + `\n*மொத்தம்: ₹${cartTotal()}*\n${form.name}, ${form.phone}\n${delivery === 'home' ? 'வீட்டுக்கு: ' + form.addr : 'கடையில் வாங்குவேன்'}${note ? '\n' + note : ''}`;
  $('sendBtn').disabled = true; $('sendBtn').textContent = tr('அனுப்புகிறது...');
  let res = null;
  try {
    const r = await fetch(API, { method: 'POST', body: JSON.stringify({ action: 'order', order: { ...form, note, items: lines.map(c => ({ pid: c.pid, qty: c.qty })) } }) });
    res = await r.json(); if (!res.ok) throw new Error(res.error);
  } catch (err) { res = null; }
  const total = res ? res.total : cartTotal();
  const no = res ? res.no : '';
  let qr = '';
  if (shop.upi) {
    const url = `upi://pay?pa=${encodeURIComponent(shop.upi)}&pn=${encodeURIComponent(shop.name || '')}&am=${total}&cu=INR${no ? '&tn=' + encodeURIComponent('Order ' + no) : ''}`;
    const q = qrcode(0, 'M'); q.addData(url); q.make();
    qr = `<h3>UPI-ல் இப்போதே பணம் செலுத்த</h3><div class="qr">${q.createSvgTag({ scalable: true, margin: 2 })}</div>
      <p class="muted">${esc(shop.upi)} · GPay / PhonePe / Paytm-ல் scan செய்யவும்</p>
      <a class="btn sec" href="${esc(url)}">📱 UPI app-ல் திற (மொபைலில்)</a>`;
  }
  if (res) { cart = []; saveCart(); }
  modal(`<div class="done">${res ? `<h2>✅ ஆர்டர் அனுப்பப்பட்டது!</h2><p>ஆர்டர் எண்: <b>${esc(no)}</b></p>` : '<h2>⚠️ இணைய பிரச்சனை</h2><p>WhatsApp-ல் ஆர்டர் அனுப்பவும்:</p>'}
    <p>மொத்தம்: <span class="big">${rs(total)}</span></p>${qr}
    ${shop.wa || shop.phone ? `<p><a class="btn wa" target="_blank" rel="noopener" href="${esc(waLink(shop.wa || shop.phone, (no ? 'ஆர்டர் ' + no + '\n' : '') + text))}">💬 WhatsApp-ல் கடைக்கு அனுப்பு</a></p>` : ''}
    <p class="muted">நன்றி! 🙏</p></div>`);
}

// ---------- load ----------
async function load() {
  if (!API) { $('status').textContent = tr('இந்த கடை link முழுமையாக இல்லை. கடையிடம் சரியான link கேளுங்கள்.'); return; }
  const cached = store.get('cat_' + sid, null);
  if (cached) apply(cached);
  try {
    const r = await fetch(API + '?action=catalog');
    const d = await r.json(); if (!d.ok) throw 0;
    store.set('cat_' + sid, d); apply(d);
  } catch { if (!cached) $('status').textContent = tr('ஏற்ற முடியவில்லை. இணையத்தை சரிபார்த்து மீண்டும் திறக்கவும்.'); }
}
function apply(d) {
  shop = d.shop || {}; products = (d.products || []).map(p => ({ ...p, stock: num(p.stock) }));
  groupItems(); renderHead(); renderCats(); renderGrid(); saveCart();
  if (!products.length) { $('status').classList.remove('hidden'); $('status').textContent = tr('விரைவில் புதிய dress-கள் வரும்!'); }
}
$('langBtn').onclick = () => setLang(LANG === 'en' ? 'ta' : 'en'); setLang(LANG);
load();
