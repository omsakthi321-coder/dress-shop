'use strict';
/* Customer-facing online shop. Reads items from the shop's own server (api.php next to this page)
   or, on the free GitHub link, from the owner's Google Sheet script (shop.html#<script id>). */
const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const num = v => Number(v) || 0;
const rs = n => '₹' + (Math.round(num(n) * 100) / 100).toLocaleString('en-IN');
const store = { get(k, d) { try { return JSON.parse(localStorage.getItem('shop_' + k)) ?? d; } catch { return d; } }, set(k, v) { try { localStorage.setItem('shop_' + k, JSON.stringify(v)); } catch {} } };
function toast(m, ms = 2600) { const t = $('toast'); t.textContent = tr(m); t.style.display = 'block'; clearTimeout(t._h); t._h = setTimeout(() => t.style.display = 'none', ms); }
const safeUrl = u => /^https:\/\//.test(String(u || '')) ? String(u) : '';

const sid = (location.hash.slice(1) || new URLSearchParams(location.search).get('s') || '').replace(/[^\w-]/g, '');
const API = sid ? `https://script.google.com/macros/s/${sid}/exec` : 'api.php';
const photoUrl = id => !id ? '' : /^uploads\/[\w.-]+$/.test(id) ? id : `https://drive.google.com/thumbnail?id=${encodeURIComponent(id)}&sz=w800`;
let shop = {}, promo = {}, products = [], groups = [], cat = '', cart = store.get('cart_' + sid, []), coupon = null;
const chosen = {}; // group key -> chosen product id
const DAY = 86400000;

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
    g.mrp = Math.max(...g.items.map(p => num(p.mrp)));
    g.off = g.mrp > g.min ? Math.round((1 - g.min / g.mrp) * 100) : 0;
    g.inStock = g.items.some(p => p.stock > 0);
    g.created = Math.max(...g.items.map(p => num(p.created)));
    g.isNew = g.created && Date.now() - g.created < 30 * DAY;
    g.feat = g.items.some(p => p.feat);
    g.codes = g.items.map(p => p.code);
  }
  groups.sort((a, b) => (b.inStock - a.inStock) || (!!b.photo - !!a.photo) || a.name.localeCompare(b.name));
}
const byId = id => products.find(p => p.id === id);

// ---------- page parts ----------
function renderHead() {
  const name = shop.name || 'Dress Shop';
  $('shopName').textContent = name;
  document.title = name + ' - Online கடை';
  $('shopAddr').textContent = [shop.addr, shop.phone].filter(Boolean).join(' · ');
  const logo = /^data:image\//.test(shop.logo || '') ? shop.logo : '';
  $('logo').classList.toggle('hidden', !logo); if (logo) $('logo').src = logo;
  const strip = [promo.strip, promo.showCoupon ? `Coupon: ${promo.showCoupon}` : '', num(promo.freeMin) && num(promo.delCharge) ? `₹${num(promo.freeMin)}-க்கு மேல் இலவச டெலிவரி` : ''].filter(Boolean);
  $('strip').classList.toggle('hidden', !strip.length); $('strip').innerHTML = `<span>${strip.map(esc).join(' &nbsp;✦&nbsp; ')}</span>`;
  const img = photoUrl(promo.bannerImg);
  $('hero').innerHTML = `<div class="htext"><h2>${esc(promo.banner || 'புதிய collection வந்துவிட்டது!')}</h2>
    <p>${esc(promo.bannerSub || 'புடவை, சுடிதார், குழந்தைகள் & ஆண்கள் ஆடைகள் – சிறந்த விலையில்')}</p>
    <a class="btn light" href="#shopNow">இப்போதே வாங்குங்கள் →</a></div>
    ${img ? `<div class="himg"><img src="${esc(img)}" alt=""></div>` : '<div class="himg deco">👗</div>'}`;
  const links = [
    safeUrl(promo.maps) && `<a href="${esc(promo.maps)}" target="_blank" rel="noopener">📍 வழி (Google Maps)</a>`,
    safeUrl(promo.insta) && `<a href="${esc(promo.insta)}" target="_blank" rel="noopener">📸 Instagram</a>`,
    safeUrl(promo.fb) && `<a href="${esc(promo.fb)}" target="_blank" rel="noopener">👍 Facebook</a>`].filter(Boolean).join(' · ');
  $('foot').innerHTML = `<b>${esc(name)}</b>${shop.addr ? '<br>' + esc(shop.addr) : ''}${shop.phone ? '<br>📞 ' + esc(shop.phone) : ''}
    ${promo.hours ? '<br>🕘 ' + esc(promo.hours) : ''}${links ? '<p>' + links + '</p>' : ''}
    <p><button class="btn sec" type="button" id="shareShop">📤 நண்பர்களுக்கு பகிருங்கள்</button></p>`;
  $('shareShop').onclick = () => share(`${name} – புதிய dress-கள் online-ல் பாருங்கள்`, location.href.split('?')[0]);
  const wa = shop.wa || shop.phone, ph = String(shop.phone || '').replace(/[^\d+]/g, '');
  $('fab').innerHTML = (wa ? `<a class="fabw" target="_blank" rel="noopener" href="${esc(waLink(wa, 'வணக்கம், ' + name + ' – ஒரு dress பற்றி கேட்க வேண்டும்'))}" title="WhatsApp">💬</a>` : '')
    + (ph ? `<a class="fabc" href="tel:${esc(ph)}" title="${esc(shop.phone)}">📞</a>` : '');
}
function share(text, url) {
  if (navigator.share) navigator.share({ title: shop.name, text, url }).catch(() => {});
  else window.open(waLink('', text + ' ' + url), '_blank');
}
function card(g) {
  const sel = chosen[g.key] || (g.items.length === 1 ? g.items[0].id : '');
  const p = sel && byId(sel);
  const sizes = g.items.length > 1 || g.items[0].size
    ? `<div class="sizes">${g.items.map(i => `<button type="button" data-g="${esc(g.key)}" data-p="${esc(i.id)}" class="${i.id === sel ? 'on' : ''}" ${i.stock > 0 ? '' : 'disabled'}>${esc(i.size || '-')}</button>`).join('')}</div>` : '';
  const price = p ? num(p.price) : g.min, mrp = p ? num(p.mrp) : g.mrp;
  const priceTxt = p || g.min === g.max ? rs(price) : `${rs(g.min)} – ${rs(g.max)}`;
  const img = photoUrl(g.photo);
  const few = p && p.stock > 0 && p.stock <= 3;
  return `<div class="card">
    <div class="ph" data-zoom="${esc(g.key)}">${img ? `<img src="${esc(img)}" alt="${esc(g.name)}" loading="lazy">` : '👗'}
      <div class="badges">${g.off ? `<span class="b off">${g.off}% OFF</span>` : ''}${g.isNew ? '<span class="b new">புதியது</span>' : ''}</div></div>
    <div class="info"><b>${esc(g.name)}</b><span class="muted">${esc([g.color, g.cat].filter(Boolean).join(' · '))}</span>
      <span><span class="price">${priceTxt}</span>${mrp > price ? ` <s class="muted">${rs(mrp)}</s>` : ''}</span>${sizes}
      ${few ? `<span class="few">சீக்கிரம்! ${p.stock} மட்டுமே உள்ளது</span>` : ''}
      ${g.inStock ? `<button class="btn" type="button" data-add="${esc(g.key)}">🛒 Cart-ல் சேர்</button>` : '<span class="muted">இருப்பு இல்லை</span>'}
    </div></div>`;
}
function renderShelves() {
  const shelves = [
    ['🔥 இன்றைய சலுகைகள்', groups.filter(g => g.off && g.inStock).sort((a, b) => b.off - a.off)],
    ['⭐ சிறப்பு தேர்வுகள்', groups.filter(g => g.feat && g.inStock)],
    ['✨ புதிய வரவு', groups.filter(g => g.isNew && g.inStock).sort((a, b) => b.created - a.created)]
  ].filter(s => s[1].length);
  $('shelves').innerHTML = shelves.map(([t, list]) => `<section class="shelf"><h3>${t}</h3><div class="rowscroll">${list.slice(0, 12).map(card).join('')}</div></section>`).join('');
}
function renderCats() {
  const cats = [...new Set(groups.map(g => g.cat).filter(Boolean))].sort();
  $('cats').innerHTML = [['', 'எல்லாம்'], ...cats.map(c => [c, c])].map(([v, l]) => `<button type="button" data-c="${esc(v)}" class="${v === cat ? 'on' : ''}">${esc(l)}</button>`).join('');
}
$('cats').onclick = e => { const b = e.target.closest('button'); if (!b) return; cat = b.dataset.c; renderCats(); renderGrid(); };
$('q').oninput = () => { renderGrid(); };
function renderGrid() {
  const q = $('q').value.trim().toLowerCase();
  const list = groups.filter(g => (!cat || g.cat === cat) && (!q || [g.name, g.color, g.cat, g.desc, ...g.items.map(p => p.size + ' ' + p.code)].join(' ').toLowerCase().includes(q)));
  $('status').classList.toggle('hidden', !!list.length);
  if (!list.length && products.length) $('status').textContent = tr('பொருள் கிடைக்கவில்லை');
  $('grid').innerHTML = list.map(card).join('');
}
function renderAll() { renderShelves(); renderGrid(); if ($('modal').classList.contains('hidden') === false && window._zoomKey) showItem(window._zoomKey); }
document.addEventListener('click', e => {
  const sb = e.target.closest('[data-p]');
  if (sb && sb.closest('.card')) { chosen[sb.dataset.g] = sb.dataset.p; renderAll(); return; }
  const ab = e.target.closest('[data-add]');
  if (ab) {
    const g = groups.find(g => g.key === ab.dataset.add);
    const avail = g.items.filter(p => p.stock > 0);
    const pid = chosen[g.key] || (avail.length === 1 ? avail[0].id : '');
    if (!pid) { toast('முதலில் சைஸ் தேர்வு செய்யவும்'); return; }
    addCart(pid); return;
  }
  const z = e.target.closest('[data-zoom]');
  if (z) showItem(z.dataset.zoom);
});
function showItem(key) {
  const g = groups.find(g => g.key === key); if (!g) return;
  window._zoomKey = key;
  const link = location.href.split('?')[0].split('#')[0] + '?p=' + encodeURIComponent(g.codes[0]) + (sid ? '#' + sid : '');
  modal(`<div class="zoom">${g.photo ? `<img src="${esc(photoUrl(g.photo))}" alt="">` : ''}<h2>${esc(g.name)}</h2>
    <p class="muted">${esc([g.color, g.cat].filter(Boolean).join(' · '))}</p>${g.desc ? `<p>${esc(g.desc)}</p>` : ''}
    <div class="zcard">${card(g).replace(/data-zoom="[^"]*"/, '')}</div>
    <button class="btn sec" type="button" id="shareItem" style="margin-top:10px">📤 இந்த dress-ஐ பகிர்</button></div>`);
  $('shareItem').onclick = () => share(`${g.name} – ${rs(g.min)} @ ${shop.name}`, link);
}
function addCart(pid) {
  const p = byId(pid); if (!p) return;
  const line = cart.find(c => c.pid === pid);
  if ((line ? line.qty : 0) + 1 > p.stock) { toast(`இருப்பு ${p.stock} மட்டுமே`); return; }
  if (line) line.qty++; else cart.push({ pid, qty: 1 });
  saveCart(); toast('Cart-ல் சேர்க்கப்பட்டது ✓');
  $('cartbar').classList.add('bump'); setTimeout(() => $('cartbar').classList.remove('bump'), 400);
}
function cartLines() { return cart.map(c => ({ ...c, p: byId(c.pid) })).filter(c => c.p); }
function cartSub() { return cartLines().reduce((s, c) => s + c.qty * num(c.p.price), 0); }
function delCharge(delivery, afterOff) { return delivery === 'home' && num(promo.delCharge) && afterOff < (num(promo.freeMin) || Infinity) ? num(promo.delCharge) : 0; }
function saveCart() {
  cart = cartLines().map(({ pid, qty }) => ({ pid, qty }));
  store.set('cart_' + sid, cart);
  const n = cart.reduce((s, c) => s + c.qty, 0);
  $('cartbar').classList.toggle('hidden', !n); document.body.classList.toggle('hascart', !!n);
  $('cartCount').textContent = `${n} பொருள்`; $('cartTotal').textContent = rs(cartSub());
}

// ---------- modal ----------
function modal(html) { $('mBody').innerHTML = html; $('modal').classList.remove('hidden'); }
function closeModal() { $('modal').classList.add('hidden'); window._zoomKey = null; }
$('mClose').onclick = closeModal;
$('modal').onclick = e => { if (e.target.id === 'modal') closeModal(); };
document.addEventListener('keydown', e => { if (e.key === 'Escape') closeModal(); });

// ---------- cart & order ----------
const form = store.get('form', { name: '', phone: '', addr: '', delivery: 'shop' });
$('openCart').onclick = showCart;
function showCart() {
  window._zoomKey = null;
  const lines = cartLines();
  if (!lines.length) { closeModal(); return; }
  modal(`<h2>🛒 உங்கள் Cart</h2>
    ${lines.map(c => `<div class="line">${c.p.photo ? `<img src="${esc(photoUrl(c.p.photo))}" alt="">` : '<div class="ph">👗</div>'}
      <div><b>${esc(c.p.name)}</b><div class="muted">${esc([c.p.size, c.p.color].filter(Boolean).join(' · '))} · ${rs(c.p.price)}</div></div>
      <div class="qty"><button type="button" data-dq="${esc(c.pid)}" data-d="-1">−</button><b>${c.qty}</b><button type="button" data-dq="${esc(c.pid)}" data-d="1">+</button></div></div>`).join('')}
    ${sid ? '' : `<div class="couponrow"><input id="cCode" placeholder="Coupon code" value="${esc(coupon?.code || '')}" autocomplete="off"><button class="btn sec" type="button" id="cApply">பயன்படுத்து</button></div><div id="cMsg" class="muted"></div>`}
    <form id="ordForm">
      <label>உங்கள் பெயர் *<input id="fName" required maxlength="80" value="${esc(form.name)}"></label>
      <label>போன் எண் (WhatsApp) *<input id="fPhone" required inputmode="tel" maxlength="15" value="${esc(form.phone)}"></label>
      <div class="radio"><label><input type="radio" name="dl" value="shop" ${form.delivery !== 'home' ? 'checked' : ''}> 🏬 கடையில் வாங்குவேன்</label>
        <label><input type="radio" name="dl" value="home" ${form.delivery === 'home' ? 'checked' : ''}> 🚚 வீட்டுக்கு அனுப்பவும்</label></div>
      <label id="addrBox">முகவரி<textarea id="fAddr" rows="2" maxlength="300">${esc(form.addr)}</textarea></label>
      <label>குறிப்பு (தேவைப்பட்டால்)<input id="fNote" maxlength="300"></label>
      <div id="sumBox" class="sum"></div>
      <button class="btn" id="sendBtn" style="width:100%;margin-top:14px;font-size:18px" type="submit">✅ ஆர்டர் அனுப்பு</button>
      <p class="muted">ஆர்டர் அனுப்பியதும் கடையிலிருந்து உங்களை தொடர்பு கொள்வார்கள்.</p>
    </form>`);
  const dl = () => document.querySelector('input[name=dl]:checked').value;
  const sum = () => {
    $('addrBox').classList.toggle('hidden', dl() !== 'home');
    const sub = cartSub(), off = coupon ? Math.min(coupon.off, sub) : 0, d = delCharge(dl(), sub - off);
    $('sumBox').innerHTML = `<div><span>பொருட்கள்</span><span>${rs(sub)}</span></div>${off ? `<div class="good"><span>Coupon ${esc(coupon.code)}</span><span>− ${rs(off)}</span></div>` : ''}
      ${dl() === 'home' ? `<div><span>டெலிவரி</span><span>${d ? rs(d) : 'இலவசம்'}</span></div>` : ''}<div class="gt"><span>மொத்தம்</span><span>${rs(Math.round(sub - off + d))}</span></div>
      ${dl() === 'home' && d && num(promo.freeMin) ? `<div class="muted">₹${num(promo.freeMin)}-க்கு மேல் வாங்கினால் டெலிவரி இலவசம்</div>` : ''}`;
  };
  document.querySelectorAll('input[name=dl]').forEach(r => r.onchange = sum); sum();
  if ($('cApply')) $('cApply').onclick = async () => {
    const code = $('cCode').value.trim(); if (!code) return;
    try {
      const r = await (await fetch(API, { method: 'POST', body: JSON.stringify({ action: 'coupon', code, sub: cartSub() }) })).json();
      if (r.ok) { coupon = { code: r.code, off: r.off }; $('cMsg').textContent = tr('Coupon சேர்க்கப்பட்டது ✓') + ' −' + rs(r.off); }
      else { coupon = null; $('cMsg').textContent = tr(r.error || 'தவறான coupon'); }
    } catch { $('cMsg').textContent = tr('இணைய பிரச்சனை'); }
    sum();
  };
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
  $('sendBtn').disabled = true; $('sendBtn').textContent = tr('அனுப்புகிறது...');
  let res = null;
  try {
    const r = await fetch(API, { method: 'POST', body: JSON.stringify({ action: 'order', order: { ...form, note, coupon: coupon?.code || '', items: lines.map(c => ({ pid: c.pid, qty: c.qty })) } }) });
    res = await r.json(); if (!res.ok) throw new Error(res.error);
  } catch (err) { res = null; }
  const sub = cartSub(), off = res ? num(res.off) : 0, del = res ? num(res.del) : delCharge(delivery, sub);
  const total = res ? res.total : Math.round(sub + del), no = res ? res.no : '';
  const text = `🛍️ *${shop.name || 'Dress Shop'}* – ${no ? 'ஆர்டர் ' + no : 'புதிய ஆர்டர்'}\n` + lines.map(c => `${c.p.name} ${c.p.size || ''} ${c.p.color || ''} x${c.qty} = ₹${c.qty * num(c.p.price)}`).join('\n')
    + (off ? `\nCoupon: -₹${off}` : '') + (del ? `\nடெலிவரி: ₹${del}` : '') + `\n*மொத்தம்: ₹${total}*\n${form.name}, ${form.phone}\n${delivery === 'home' ? 'வீட்டுக்கு: ' + form.addr : 'கடையில் வாங்குவேன்'}${note ? '\n' + note : ''}`;
  let qr = '';
  if (shop.upi) {
    const url = `upi://pay?pa=${encodeURIComponent(shop.upi)}&pn=${encodeURIComponent(shop.name || '')}&am=${total}&cu=INR${no ? '&tn=' + encodeURIComponent('Order ' + no) : ''}`;
    const q = qrcode(0, 'M'); q.addData(url); q.make();
    qr = `<h3>UPI-ல் இப்போதே பணம் செலுத்த</h3><div class="qr">${q.createSvgTag({ scalable: true, margin: 2 })}</div>
      <p class="muted">${esc(shop.upi)} · GPay / PhonePe / Paytm-ல் scan செய்யவும்</p>
      <a class="btn sec" href="${esc(url)}">📱 UPI app-ல் திற (மொபைலில்)</a>`;
  }
  if (res) { cart = []; coupon = null; saveCart(); }
  modal(`<div class="done">${res ? `<h2>✅ ஆர்டர் அனுப்பப்பட்டது!</h2><p>ஆர்டர் எண்: <b>${esc(no)}</b></p>` : '<h2>⚠️ இணைய பிரச்சனை</h2><p>WhatsApp-ல் ஆர்டர் அனுப்பவும்:</p>'}
    <p>மொத்தம்: <span class="big">${rs(total)}</span></p>${qr}
    ${shop.wa || shop.phone ? `<p><a class="btn wa" target="_blank" rel="noopener" href="${esc(waLink(shop.wa || shop.phone, text))}">💬 WhatsApp-ல் கடைக்கு அனுப்பு</a></p>` : ''}
    <p class="muted">நன்றி! 🙏</p></div>`);
}

// ---------- load ----------
async function load() {
  const cached = store.get('cat_' + sid, null);
  if (cached) apply(cached);
  try {
    const r = await fetch(API + '?action=catalog');
    const d = await r.json(); if (!d.ok) throw 0;
    store.set('cat_' + sid, d); apply(d);
  } catch {
    if (!cached) $('status').textContent = tr(sid || location.protocol.startsWith('http') ? 'ஏற்ற முடியவில்லை. இணையத்தை சரிபார்த்து மீண்டும் திறக்கவும்.' : 'இந்த கடை link முழுமையாக இல்லை. கடையிடம் சரியான link கேளுங்கள்.');
  }
}
let opened = false;
function apply(d) {
  shop = d.shop || {}; promo = d.promo || {}; products = (d.products || []).map(p => ({ ...p, stock: num(p.stock) }));
  groupItems(); renderHead(); renderCats(); renderAll(); saveCart();
  if (!products.length) { $('status').classList.remove('hidden'); $('status').textContent = tr('விரைவில் புதிய dress-கள் வரும்!'); }
  const want = new URLSearchParams(location.search).get('p');
  if (want && !opened) { const g = groups.find(g => g.codes.includes(want)); if (g) { opened = true; showItem(g.key); } }
}
$('langBtn').onclick = () => setLang(LANG === 'en' ? 'ta' : 'en'); setLang(LANG);
load();
