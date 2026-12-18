/**
 * Dress Shop – online copy of all shop data in this Google Sheet.
 * Setup: Extensions > Apps Script, paste this, Save, then
 * Deploy > New deployment > Web app (Execute as: Me, Who has access: Anyone) and copy the URL into the app.
 * The first device that connects sets the secret key; other devices must use the same full link.
 */
const SHEETS = {
  bills:     ['Bill No', 'Date', 'Time', 'Customer', 'Phone', 'Staff', 'Items', 'Sub Total', 'Discount', 'GST', 'Total', 'Cash', 'UPI', 'Card', 'Credit Due', 'Cancelled'],
  products:  ['Code', 'Name', 'Category', 'Size', 'Colour', 'Cost', 'Price', 'Stock', 'Min Stock'],
  customers: ['Name', 'Phone', 'Address'],
  payments:  ['Type', 'Date', 'Name', 'Phone', 'Amount', 'Mode', 'Note'],
  returns:   ['Return No', 'Date', 'Bill No', 'Customer', 'Items', 'Amount', 'Mode', 'Reason'],
  purchases: ['Date', 'Supplier', 'Invoice', 'Items', 'Total', 'Paid', 'Mode'],
  suppliers: ['Name', 'Phone'],
  expenses:  ['Date', 'Category', 'Amount', 'Mode', 'Note'],
  orders:    ['Order No', 'Date', 'Time', 'Name', 'Phone', 'Address', 'Delivery', 'Items', 'Total', 'Status'],
  shop:      ['Name', 'Phone', 'WhatsApp', 'UPI']
};
const TZ = 'Asia/Kolkata';
const items_ = a => (a || []).map(i => `${i.name} ${i.size || ''} x${i.qty}`).join(', ');
function row_(type, d) {
  switch (type) {
    case 'bills': return [d.no, d.date, d.time, d.customer, "'" + (d.phone || ''), d.staff, items_(d.items), d.sub, d.disc, d.gst, d.total, d.pay && d.pay.cash, d.pay && d.pay.upi, d.pay && d.pay.card, d.due, d.cancelled ? 'YES' : ''];
    case 'products': return [d.code, d.name, d.cat, d.size, d.color, d.cost, d.price, d.stock, d.min];
    case 'customers': return [d.name, "'" + (d.phone || ''), d.addr];
    case 'payments': return [d.kind, d.date, d.name, "'" + (d.phone || ''), d.amount, d.mode, d.note];
    case 'returns': return [d.no, d.date, d.billNo, d.customer, items_(d.items), d.amount, d.mode, d.why];
    case 'purchases': return [d.date, d.supplier, d.invoice, items_(d.items), d.total, d.paid, d.mode];
    case 'suppliers': return [d.name, "'" + (d.phone || '')];
    case 'expenses': return [d.date, d.cat, d.amount, d.mode, d.note];
    case 'orders': return [d.no, d.date, d.time, d.name, "'" + (d.phone || ''), d.addr, d.delivery === 'home' ? 'Home delivery' : 'Shop pickup', items_(d.items), d.total, d.status];
    case 'shop': return [d.name, "'" + (d.phone || ''), "'" + (d.wa || ''), d.upi];
  }
}
function sheet_(ss, type) {
  let sh = ss.getSheetByName(type);
  if (!sh) {
    sh = ss.insertSheet(type);
    sh.appendRow(['ID', 'Updated', 'Deleted'].concat(SHEETS[type]).concat(['DATA (do not edit)']));
    sh.setFrozenRows(1); sh.getRange(1, 1, 1, sh.getLastColumn()).setFontWeight('bold');
  }
  return sh;
}
function checkKey_(key) {
  const props = PropertiesService.getScriptProperties();
  const saved = props.getProperty('KEY');
  if (!saved) { if (!key) throw new Error('no key'); props.setProperty('KEY', key); return; }
  if (saved !== key) throw new Error('தவறான இணைப்பு (wrong key). முதல் கணினியில் உள்ள முழு இணைப்பை பயன்படுத்தவும்.');
}
// All live records of one type, from the DATA column.
function records_(ss, type) {
  const sh = ss.getSheetByName(type); const out = [];
  if (!sh || sh.getLastRow() < 2) return out;
  const col = 3 + SHEETS[type].length + 1;
  sh.getRange(2, col, sh.getLastRow() - 1, 1).getValues().forEach(r => { try { if (r[0]) out.push(JSON.parse(r[0])); } catch (err) {} });
  return out;
}
function upsert_(ss, type, list) {
  const sh = sheet_(ss, type);
  const width = 3 + SHEETS[type].length + 1;
  const last = sh.getLastRow();
  const ids = last > 1 ? sh.getRange(2, 1, last - 1, 1).getValues().map(r => String(r[0])) : [];
  const index = {}; ids.forEach((id, i) => index[id] = i + 2);
  const appends = [];
  list.forEach(d => {
    const row = [d.id, new Date(d.updated || Date.now()), d.deleted ? 'YES' : ''].concat(row_(type, d)).concat([JSON.stringify(d)]);
    while (row.length < width) row.push('');
    if (index[d.id]) sh.getRange(index[d.id], 1, 1, width).setValues([row]);
    else { appends.push(row); index[d.id] = -1; }
  });
  if (appends.length) sh.getRange(sh.getLastRow() + 1, 1, appends.length, width).setValues(appends);
}
// What the public online shop page may see: no cost prices, only items marked for online.
function catalog_(ss) {
  const shop = records_(ss, 'shop')[0] || {};
  const products = records_(ss, 'products').filter(p => !p.deleted && p.online !== false).map(p => ({
    id: p.id, code: p.code, name: p.name, cat: p.cat, size: p.size, color: p.color, price: p.price, stock: Math.max(0, Number(p.stock) || 0), photo: p.photo || '', desc: p.desc || ''
  }));
  return { ok: true, shop: { name: shop.name, addr: shop.addr, phone: shop.phone, wa: shop.wa, upi: shop.upi, logo: shop.logo }, products: products };
}
// A customer's order from the online shop. Prices are taken from the stock sheet, not from the customer.
function newOrder_(ss, req) {
  const o = req.order || {};
  const name = String(o.name || '').slice(0, 80), phone = String(o.phone || '').replace(/[^0-9+]/g, '').slice(0, 15);
  if (!name || phone.length < 10) throw new Error('name/phone');
  const byId = {}; records_(ss, 'products').forEach(p => byId[p.id] = p);
  const items = [];
  (o.items || []).slice(0, 50).forEach(i => {
    const p = byId[i.pid]; const qty = Math.max(1, Math.min(20, parseInt(i.qty) || 1));
    if (!p || p.deleted || p.online === false) return;
    items.push({ pid: p.id, code: p.code, name: p.name, size: p.size || '', color: p.color || '', price: Number(p.price) || 0, qty: qty });
  });
  if (!items.length) throw new Error('no items');
  const props = PropertiesService.getScriptProperties();
  const seq = (parseInt(props.getProperty('ORDER_SEQ')) || 0) + 1; props.setProperty('ORDER_SEQ', String(seq));
  const now = new Date();
  const order = {
    id: Utilities.getUuid(), no: 'W-' + ('000' + seq).slice(-4), date: Utilities.formatDate(now, TZ, 'yyyy-MM-dd'), time: Utilities.formatDate(now, TZ, 'HH:mm'),
    name: name, phone: phone, addr: String(o.addr || '').slice(0, 300), delivery: o.delivery === 'home' ? 'home' : 'shop', note: String(o.note || '').slice(0, 300),
    items: items, total: items.reduce((s, i) => s + i.price * i.qty, 0), status: 'new', created: now.getTime(), updated: now.getTime()
  };
  upsert_(ss, 'orders', [order]);
  return { ok: true, no: order.no, total: order.total };
}
function savePhoto_(req) {
  const it = DriveApp.getFoldersByName('Dress Shop Photos');
  const folder = it.hasNext() ? it.next() : DriveApp.createFolder('Dress Shop Photos');
  const blob = Utilities.newBlob(Utilities.base64Decode(req.data), 'image/jpeg', String(req.name || 'photo').slice(0, 60) + '.jpg');
  const file = folder.createFile(blob);
  file.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
  return { ok: true, id: file.getId() };
}
function doPost(e) {
  const lock = LockService.getScriptLock();
  lock.waitLock(25000);
  try {
    const req = JSON.parse(e.postData.contents);
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    if (req.action === 'order') return json_(newOrder_(ss, req));   // public: from the online shop
    checkKey_(req.key);
    if (req.action === 'photo') return json_(savePhoto_(req));
    if (req.action === 'push') {
      const byType = {};
      (req.records || []).forEach(r => { if (SHEETS[r.type]) (byType[r.type] = byType[r.type] || []).push(r.data); });
      Object.keys(byType).forEach(type => upsert_(ss, type, byType[type]));
      return json_({ ok: true });
    }
    if (req.action === 'pull') {
      const data = {};
      (req.types || Object.keys(SHEETS)).forEach(type => { if (SHEETS[type]) data[type] = records_(ss, type); });
      return json_({ ok: true, data: data });
    }
    return json_({ ok: false, error: 'unknown action' });
  } catch (err) {
    return json_({ ok: false, error: String(err.message || err) });
  } finally {
    lock.releaseLock();
  }
}
function doGet(e) {
  if (e && e.parameter && e.parameter.action === 'catalog') return json_(catalog_(SpreadsheetApp.getActiveSpreadsheet()));
  return json_({ ok: true, msg: 'Dress Shop online backup is running' });
}
function json_(o) { return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON); }
