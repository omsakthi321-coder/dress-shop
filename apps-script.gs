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
  expenses:  ['Date', 'Category', 'Amount', 'Mode', 'Note']
};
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
function doPost(e) {
  const lock = LockService.getScriptLock();
  lock.waitLock(25000);
  try {
    const req = JSON.parse(e.postData.contents);
    checkKey_(req.key);
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    if (req.action === 'push') {
      const byType = {};
      (req.records || []).forEach(r => { if (SHEETS[r.type]) (byType[r.type] = byType[r.type] || []).push(r.data); });
      Object.keys(byType).forEach(type => {
        const sh = sheet_(ss, type);
        const width = 3 + SHEETS[type].length + 1;
        const last = sh.getLastRow();
        const ids = last > 1 ? sh.getRange(2, 1, last - 1, 1).getValues().map(r => String(r[0])) : [];
        const index = {}; ids.forEach((id, i) => index[id] = i + 2);
        const appends = [];
        byType[type].forEach(d => {
          const row = [d.id, new Date(d.updated || Date.now()), d.deleted ? 'YES' : ''].concat(row_(type, d)).concat([JSON.stringify(d)]);
          while (row.length < width) row.push('');
          if (index[d.id]) sh.getRange(index[d.id], 1, 1, width).setValues([row]);
          else { appends.push(row); index[d.id] = -1; }
        });
        if (appends.length) sh.getRange(sh.getLastRow() + 1, 1, appends.length, width).setValues(appends);
      });
      return json_({ ok: true });
    }
    if (req.action === 'pull') {
      const data = {};
      Object.keys(SHEETS).forEach(type => {
        const sh = ss.getSheetByName(type); data[type] = [];
        if (!sh || sh.getLastRow() < 2) return;
        const col = 3 + SHEETS[type].length + 1;
        sh.getRange(2, col, sh.getLastRow() - 1, 1).getValues().forEach(r => { try { if (r[0]) data[type].push(JSON.parse(r[0])); } catch (err) {} });
      });
      return json_({ ok: true, data: data });
    }
    return json_({ ok: false, error: 'unknown action' });
  } catch (err) {
    return json_({ ok: false, error: String(err.message || err) });
  } finally {
    lock.releaseLock();
  }
}
function doGet() { return json_({ ok: true, msg: 'Dress Shop online backup is running' }); }
function json_(o) { return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON); }
