<?php
/*
 * Dress Shop – server for the billing app and the online shop.
 * Upload with the other files; the database (SQLite) is created by itself in ./data/.
 * Works on normal PHP hosting (PHP 7.4 or newer with PDO SQLite, which cPanel hosting has).
 */
declare(strict_types=1);
error_reporting(E_ALL & ~E_DEPRECATED & ~E_NOTICE);
ini_set('display_errors', '0');
date_default_timezone_set('Asia/Kolkata');

header('Content-Type: application/json; charset=utf-8');
header('Cache-Control: no-store');
header('X-Content-Type-Options: nosniff');

const TYPES = ['products', 'bills', 'customers', 'payments', 'purchases', 'suppliers', 'expenses', 'returns', 'orders', 'shop', 'promo'];
const DATA_DIR = __DIR__ . '/data';
const UPLOAD_DIR = __DIR__ . '/uploads';

function out(array $a, int $code = 200): void { http_response_code($code); echo json_encode($a, JSON_UNESCAPED_UNICODE); exit; }
function fail(string $msg, int $code = 200): void { out(['ok' => false, 'error' => $msg], $code); }

function db(): PDO {
  static $pdo = null;
  if ($pdo) return $pdo;
  if (!class_exists('PDO') || !in_array('sqlite', PDO::getAvailableDrivers(), true)) fail('Server-ல் PDO SQLite இல்லை (PHP SQLite extension needed)');
  if (!is_dir(DATA_DIR) && !@mkdir(DATA_DIR, 0755, true)) fail('data folder உருவாக்க முடியவில்லை (permission)');
  $ht = DATA_DIR . '/.htaccess';
  if (!file_exists($ht)) @file_put_contents($ht, "<IfModule mod_authz_core.c>\nRequire all denied\n</IfModule>\n<IfModule !mod_authz_core.c>\nDeny from all\n</IfModule>\n");
  if (!file_exists(DATA_DIR . '/index.html')) @file_put_contents(DATA_DIR . '/index.html', '');
  $pdo = new PDO('sqlite:' . DATA_DIR . '/shop.sqlite', null, null, [PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION]);
  $pdo->exec('PRAGMA journal_mode=WAL; PRAGMA busy_timeout=8000;');
  $pdo->exec('CREATE TABLE IF NOT EXISTS records (type TEXT NOT NULL, id TEXT NOT NULL, updated INTEGER NOT NULL DEFAULT 0, deleted INTEGER NOT NULL DEFAULT 0, data TEXT NOT NULL, PRIMARY KEY (type, id))');
  $pdo->exec('CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, v TEXT)');
  $pdo->exec('CREATE TABLE IF NOT EXISTS tokens (token TEXT PRIMARY KEY, created INTEGER, device TEXT)');
  $pdo->exec('CREATE TABLE IF NOT EXISTS hits (ip TEXT, slot INTEGER, n INTEGER, PRIMARY KEY (ip, slot))');
  return $pdo;
}
function meta_get(string $k): ?string { $s = db()->prepare('SELECT v FROM meta WHERE k=?'); $s->execute([$k]); $v = $s->fetchColumn(); return $v === false ? null : (string)$v; }
function meta_set(string $k, string $v): void { db()->prepare('INSERT INTO meta (k,v) VALUES (?,?) ON CONFLICT(k) DO UPDATE SET v=excluded.v')->execute([$k, $v]); }

function records(string $type): array {
  $s = db()->prepare('SELECT data FROM records WHERE type=?'); $s->execute([$type]);
  $outp = [];
  foreach ($s->fetchAll(PDO::FETCH_COLUMN) as $j) { $d = json_decode($j, true); if (is_array($d)) $outp[] = $d; }
  return $outp;
}
function upsert(string $type, array $d): void {
  $id = (string)($d['id'] ?? ''); if ($id === '' || strlen($id) > 80) return;
  $upd = (int)($d['updated'] ?? 0);
  $s = db()->prepare('SELECT updated FROM records WHERE type=? AND id=?'); $s->execute([$type, $id]);
  $cur = $s->fetchColumn();
  if ($cur !== false && (int)$cur > $upd) return; // keep the newer copy
  db()->prepare('INSERT INTO records (type,id,updated,deleted,data) VALUES (?,?,?,?,?) ON CONFLICT(type,id) DO UPDATE SET updated=excluded.updated, deleted=excluded.deleted, data=excluded.data')
    ->execute([$type, $id, $upd, empty($d['deleted']) ? 0 : 1, json_encode($d, JSON_UNESCAPED_UNICODE)]);
}
function need_token(array $req): void {
  $t = (string)($req['key'] ?? '');
  if ($t === '') fail('login');
  $s = db()->prepare('SELECT 1 FROM tokens WHERE token=?'); $s->execute([hash('sha256', $t)]);
  if (!$s->fetchColumn()) fail('login');
}
function new_token(string $device): string {
  $t = bin2hex(random_bytes(24));
  db()->prepare('INSERT INTO tokens (token, created, device) VALUES (?,?,?)')->execute([hash('sha256', $t), time(), substr($device, 0, 40)]);
  return $t;
}
function limit_hits(int $max): void { // simple per-IP limit for public actions
  $ip = $_SERVER['REMOTE_ADDR'] ?? '?'; $slot = intdiv(time(), 3600);
  db()->prepare('INSERT INTO hits (ip,slot,n) VALUES (?,?,1) ON CONFLICT(ip,slot) DO UPDATE SET n=n+1')->execute([$ip, $slot]);
  $s = db()->prepare('SELECT n FROM hits WHERE ip=? AND slot=?'); $s->execute([$ip, $slot]);
  if ((int)$s->fetchColumn() > $max) fail('அதிக முயற்சி. சிறிது நேரம் கழித்து முயற்சிக்கவும்.');
  if (random_int(1, 50) === 1) db()->prepare('DELETE FROM hits WHERE slot < ?')->execute([$slot - 2]);
}
function promo(): array { foreach (records('promo') as $p) return $p; return []; }
function shop(): array { foreach (records('shop') as $p) return $p; return []; }

// What the public shop page may see: no cost prices, only items marked for online.
function catalog(): array {
  $products = [];
  foreach (records('products') as $p) {
    if (!empty($p['deleted']) || (isset($p['online']) && $p['online'] === false)) continue;
    $products[] = ['id' => $p['id'], 'code' => $p['code'] ?? '', 'name' => $p['name'] ?? '', 'cat' => $p['cat'] ?? '', 'size' => $p['size'] ?? '', 'color' => $p['color'] ?? '',
      'price' => (float)($p['price'] ?? 0), 'mrp' => (float)($p['mrp'] ?? 0), 'stock' => max(0, (int)($p['stock'] ?? 0)), 'photo' => $p['photo'] ?? '', 'desc' => $p['desc'] ?? '',
      'feat' => !empty($p['feat']), 'created' => (int)($p['created'] ?? 0)];
  }
  $sh = shop(); $pr = promo();
  $publicPromo = [];
  foreach (['banner', 'bannerSub', 'bannerImg', 'strip', 'freeMin', 'delCharge', 'insta', 'fb', 'maps', 'hours', 'showCoupon'] as $k) if (isset($pr[$k])) $publicPromo[$k] = $pr[$k];
  return ['ok' => true, 'shop' => ['name' => $sh['name'] ?? 'Dress Shop', 'addr' => $sh['addr'] ?? '', 'phone' => $sh['phone'] ?? '', 'wa' => $sh['wa'] ?? '', 'upi' => $sh['upi'] ?? '', 'logo' => $sh['logo'] ?? ''],
    'promo' => $publicPromo, 'products' => $products];
}
function find_coupon(string $code, float $subtotal): array {
  $code = strtoupper(trim($code)); if ($code === '') return ['ok' => false, 'error' => 'empty'];
  foreach ((promo()['coupons'] ?? []) as $c) {
    if (strtoupper((string)($c['code'] ?? '')) !== $code || empty($c['active'])) continue;
    if (!empty($c['until']) && date('Y-m-d') > $c['until']) return ['ok' => false, 'error' => 'காலாவதியான coupon'];
    if ($subtotal < (float)($c['min'] ?? 0)) return ['ok' => false, 'error' => 'குறைந்தபட்சம் ₹' . (float)$c['min'] . ' வாங்க வேண்டும்'];
    $off = ($c['type'] ?? 'pc') === 'pc' ? $subtotal * (float)$c['value'] / 100 : (float)$c['value'];
    if (!empty($c['max'])) $off = min($off, (float)$c['max']);
    return ['ok' => true, 'code' => $code, 'off' => round(min($off, $subtotal))];
  }
  return ['ok' => false, 'error' => 'தவறான coupon'];
}
// Prices come from the stock records, never from the customer.
function price_order(array $o): array {
  $byId = []; foreach (records('products') as $p) $byId[$p['id']] = $p;
  $items = [];
  foreach (array_slice((array)($o['items'] ?? []), 0, 50) as $i) {
    $p = $byId[(string)($i['pid'] ?? '')] ?? null; $q = max(1, min(20, (int)($i['qty'] ?? 1)));
    if (!$p || !empty($p['deleted']) || (isset($p['online']) && $p['online'] === false)) continue;
    $items[] = ['pid' => $p['id'], 'code' => $p['code'] ?? '', 'name' => $p['name'] ?? '', 'size' => $p['size'] ?? '', 'color' => $p['color'] ?? '', 'price' => (float)($p['price'] ?? 0), 'qty' => $q];
  }
  $sub = 0.0; foreach ($items as $i) $sub += $i['price'] * $i['qty'];
  $cp = !empty($o['coupon']) ? find_coupon((string)$o['coupon'], $sub) : null;
  $off = ($cp && $cp['ok']) ? (float)$cp['off'] : 0.0;
  $pr = promo(); $del = 0.0;
  if (($o['delivery'] ?? '') === 'home' && (float)($pr['delCharge'] ?? 0) > 0 && ($sub - $off) < (float)($pr['freeMin'] ?? PHP_INT_MAX)) $del = (float)$pr['delCharge'];
  return ['items' => $items, 'sub' => $sub, 'off' => $off, 'coupon' => ($cp && $cp['ok']) ? $cp['code'] : '', 'del' => $del, 'total' => round($sub - $off + $del)];
}

// ---------------- routes ----------------
$method = $_SERVER['REQUEST_METHOD'] ?? 'GET';
if ($method === 'GET') {
  $a = $_GET['action'] ?? 'ping';
  if ($a === 'ping') out(['ok' => true, 'app' => 'dressshop', 'setup' => meta_get('pass') !== null]);
  if ($a === 'catalog') out(catalog());
  fail('unknown action');
}
$raw = file_get_contents('php://input') ?: '';
if (strlen($raw) > 12 * 1024 * 1024) fail('too large');
$req = json_decode($raw, true);
if (!is_array($req)) fail('bad request');
$a = (string)($req['action'] ?? '');

try {
  switch ($a) {
    case 'setup': // first time only: choose the owner password
      if (meta_get('pass') !== null) fail('ஏற்கனவே password உள்ளது. Login செய்யவும்.');
      $pw = (string)($req['password'] ?? '');
      if (mb_strlen($pw) < 4) fail('Password குறைந்தது 4 எழுத்து');
      meta_set('pass', password_hash($pw, PASSWORD_DEFAULT));
      out(['ok' => true, 'token' => new_token((string)($req['device'] ?? ''))]);
    case 'login':
      $h = meta_get('pass'); if ($h === null) fail('setup');
      limit_hits(30);
      if (!password_verify((string)($req['password'] ?? ''), $h)) fail('தவறான password');
      out(['ok' => true, 'token' => new_token((string)($req['device'] ?? ''))]);
    case 'order': // public, from the online shop
      limit_hits(20);
      $o = (array)($req['order'] ?? []);
      $name = mb_substr(trim((string)($o['name'] ?? '')), 0, 80);
      $phone = substr(preg_replace('/[^0-9+]/', '', (string)($o['phone'] ?? '')), 0, 15);
      if ($name === '' || strlen(preg_replace('/\D/', '', $phone)) < 10) fail('பெயர் / போன் சரியில்லை');
      $pc = price_order($o);
      if (!$pc['items']) fail('பொருள் இல்லை');
      $seq = (int)(meta_get('order_seq') ?? 0) + 1; meta_set('order_seq', (string)$seq);
      $now = (int)round(microtime(true) * 1000);
      $order = ['id' => bin2hex(random_bytes(10)), 'no' => 'W-' . str_pad((string)$seq, 4, '0', STR_PAD_LEFT), 'date' => date('Y-m-d'), 'time' => date('H:i'),
        'name' => $name, 'phone' => $phone, 'addr' => mb_substr((string)($o['addr'] ?? ''), 0, 300), 'delivery' => ($o['delivery'] ?? '') === 'home' ? 'home' : 'shop',
        'note' => mb_substr((string)($o['note'] ?? ''), 0, 300), 'items' => $pc['items'], 'sub' => $pc['sub'], 'off' => $pc['off'], 'coupon' => $pc['coupon'], 'del' => $pc['del'],
        'total' => $pc['total'], 'status' => 'new', 'created' => $now, 'updated' => $now];
      upsert('orders', $order);
      out(['ok' => true, 'no' => $order['no'], 'total' => $order['total'], 'off' => $pc['off'], 'del' => $pc['del']]);
    case 'coupon': // public: check a coupon in the cart
      limit_hits(60);
      out(find_coupon((string)($req['code'] ?? ''), (float)($req['sub'] ?? 0)));
  }

  // everything below needs the owner's login
  need_token($req);
  switch ($a) {
    case 'push':
      $pdo = db(); $pdo->beginTransaction();
      foreach ((array)($req['records'] ?? []) as $r) { $t = (string)($r['type'] ?? ''); if (in_array($t, TYPES, true) && is_array($r['data'] ?? null)) upsert($t, $r['data']); }
      $pdo->commit();
      out(['ok' => true]);
    case 'pull':
      $types = array_values(array_intersect((array)($req['types'] ?? TYPES), TYPES));
      $data = []; foreach ($types as $t) $data[$t] = records($t);
      out(['ok' => true, 'data' => $data]);
    case 'photo':
      $bin = base64_decode((string)($req['data'] ?? ''), true);
      if ($bin === false || strlen($bin) < 100 || strlen($bin) > 8 * 1024 * 1024) fail('bad photo');
      $info = @getimagesizefromstring($bin);
      if (!$info || !in_array($info[2], [IMAGETYPE_JPEG, IMAGETYPE_PNG, IMAGETYPE_WEBP], true)) fail('photo format');
      if (!is_dir(UPLOAD_DIR)) @mkdir(UPLOAD_DIR, 0755, true);
      $ht = UPLOAD_DIR . '/.htaccess';
      if (!file_exists($ht)) @file_put_contents(UPLOAD_DIR . '/index.html', ''); @file_put_contents($ht, "<FilesMatch \"\\.(php|phtml|phar|pl|py|cgi|sh)$\">\n" . "<IfModule mod_authz_core.c>\nRequire all denied\n</IfModule>\n<IfModule !mod_authz_core.c>\nDeny from all\n</IfModule>\n" . "</FilesMatch>\n");
      $ext = [IMAGETYPE_JPEG => 'jpg', IMAGETYPE_PNG => 'png', IMAGETYPE_WEBP => 'webp'][$info[2]];
      $name = date('Ymd') . '-' . bin2hex(random_bytes(6)) . '.' . $ext;
      if (file_put_contents(UPLOAD_DIR . '/' . $name, $bin) === false) fail('photo save');
      out(['ok' => true, 'id' => 'uploads/' . $name]);
    case 'logout':
      db()->prepare('DELETE FROM tokens WHERE token=?')->execute([hash('sha256', (string)$req['key'])]);
      out(['ok' => true]);
    case 'password':
      $pw = (string)($req['password'] ?? '');
      if (mb_strlen($pw) < 4) fail('Password குறைந்தது 4 எழுத்து');
      meta_set('pass', password_hash($pw, PASSWORD_DEFAULT));
      db()->exec('DELETE FROM tokens');
      out(['ok' => true, 'token' => new_token('')]);
  }
  fail('unknown action');
} catch (Throwable $e) {
  error_log('dressshop: ' . $e->getMessage());
  fail('server error');
}
