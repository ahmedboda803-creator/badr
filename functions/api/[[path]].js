// MR BADR — restaurant ordering API (Cloudflare Pages Functions + D1)
const COOKIE = 'badr_sess';
const ORDER_COLS_SQL = 'SELECT id,code,user_id,kind,status,subtotal,fee,discount,points_used,points_earned,total,pay_method,coupon,address_text,lat,lon,distance_km,scheduled_for,notes,customer_name,customer_phone,created_at,updated_at FROM orders';
const SESSION_DAYS = 45;
const ORDERS_PER_ACCOUNT_HOUR = 10;   // a customer, per hour
const ORDERS_PER_IP_HOUR = 20;        // one address, all customers on it
const ORDERS_PER_STAFF_HOUR = 120;    // a cashier taking phone/walk-in orders

/* ---------------- helpers ---------------- */
const enc = new TextEncoder();

function json(data, status = 200, extra = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...extra },
  });
}
const bad = (msg, status = 400) => json({ error: msg }, status);

function getCookie(header, name) {
  if (!header) return null;
  for (const part of header.split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k === name) return decodeURIComponent(v.join('='));
  }
  return null;
}

function hexToBytes(hex) {
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.substr(i * 2, 2), 16);
  return out;
}
function bytesToHex(buf) {
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
async function pbkdf2(password, saltHex, iterations) {
  const key = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt: hexToBytes(saltHex), iterations, hash: 'SHA-256' }, key, 256);
  return bytesToHex(bits);
}
async function hashPassword(password) {
  const salt = bytesToHex(crypto.getRandomValues(new Uint8Array(16)));
  const it = 100000;
  return `pbkdf2$${it}$${salt}$${await pbkdf2(password, salt, it)}`;
}
async function verifyPassword(password, stored) {
  try {
    const [algo, it, salt, hash] = String(stored).split('$');
    if (algo !== 'pbkdf2') return false;
    const got = await pbkdf2(password, salt, parseInt(it, 10));
    if (got.length !== hash.length) return false;
    let diff = 0;
    for (let i = 0; i < got.length; i++) diff |= got.charCodeAt(i) ^ hash.charCodeAt(i);
    return diff === 0;
  } catch { return false; }
}

/* ---- login rate limit: 7 failed tries per IP+phone inside 15 minutes ---- */
const LOGIN_MAX = 7;        // one phone from one address
const IP_MAX = 60;          // everything from one address (mobile networks share addresses, so keep it roomy)
const PHONE_MAX = 12;       // one account from anywhere
const LOGIN_WINDOW_MS = 15 * 60 * 1000;
const LOGIN_LOCKED = 'محاولات كتير، استنى ربع ساعة وحاول تاني';

async function loginTries(DB, key) {
  const row = await DB.prepare('SELECT n, reset_at FROM login_attempts WHERE k = ?').bind(key).first();
  if (!row) return 0;
  if (Date.parse(row.reset_at) <= Date.now()) {
    await DB.prepare('DELETE FROM login_attempts WHERE k = ?').bind(key).run();
    return 0;
  }
  return Number(row.n) || 0;
}

async function loginFail(DB, key) {
  const resetAt = new Date(Date.now() + LOGIN_WINDOW_MS).toISOString();
  await DB.prepare(
    'INSERT INTO login_attempts(k,n,reset_at) VALUES(?,1,?) ' +
    'ON CONFLICT(k) DO UPDATE SET n = login_attempts.n + 1'
  ).bind(key, resetAt).run();
  const row = await DB.prepare('SELECT n FROM login_attempts WHERE k = ?').bind(key).first();
  return row ? Number(row.n) : LOGIN_MAX;
}

async function loginClear(DB, key) {
  await DB.prepare('DELETE FROM login_attempts WHERE k = ?').bind(key).run();
}

function normPhone(p) {
  let s = String(p || '').replace(/[^\d+]/g, '');
  if (s.startsWith('+20')) s = '0' + s.slice(3);
  if (s.startsWith('0020')) s = '0' + s.slice(4);
  if (s.startsWith('20') && s.length === 12) s = '0' + s.slice(2);
  if (/^1[0-9]{9}$/.test(s)) s = '0' + s;
  return s;
}
const validPhone = (p) => /^01[0-9]{9}$/.test(normPhone(p));

async function getSettings(env) {
  const { results } = await env.DB.prepare('SELECT key,value FROM settings').all();
  const o = {};
  for (const r of (results || [])) o[r.key] = r.value;
  return o;
}

async function currentUser(env, request) {
  const token = getCookie(request.headers.get('cookie'), COOKIE);
  if (!token) return null;
  return await env.DB.prepare(
    `SELECT u.id,u.name,u.phone,u.role,u.points,u.active FROM sessions s
     JOIN users u ON u.id = s.user_id
     WHERE s.token = ? AND s.expires_at > datetime('now') AND u.active = 1`
  ).bind(token).first();
}

function cairoHour() {
  const s = new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Cairo', hour: '2-digit', hour12: false }).format(new Date());
  return parseInt(s, 10) % 24;
}
function isOpenNow(settings) {
  // fail closed: anything other than an explicit "1" (missing key, read glitch, bad value) counts as closed
  if (String(settings.accepting_orders) !== '1') return false;
  const o = parseInt(settings.open_hour || '11', 10);
  const c = parseInt(settings.close_hour || '2', 10);
  const h = cairoHour();
  return o <= c ? h >= o && h < c : h >= o || h < c;
}

function haversine(a, b, c, d) {
  const R = 6371, toRad = (x) => (x * Math.PI) / 180;
  const dLat = toRad(c - a), dLon = toRad(d - b);
  const s = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a)) * Math.cos(toRad(c)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(s));
}

function deliveryFee(km, s) {
  const base = Number(s.delivery_fee ?? 15);
  const baseKm = Number(s.base_km ?? 3);
  const per = Number(s.per_km ?? 4);
  if (!isFinite(km)) return base;
  if (km <= baseKm) return base;
  return Math.round(base + Math.ceil(km - baseKm) * per);
}

const ORDER_STATUSES = ['new', 'confirmed', 'preparing', 'ready', 'out', 'done', 'cancelled'];

/* ---------------- router ---------------- */
export async function onRequest(ctx) {
  const { request, env } = ctx;
  const url = new URL(request.url);
  let p = url.pathname.replace(/^\/api/, '');
  if (!p.startsWith('/')) p = '/' + p;
  const seg = p.split('/').filter(Boolean);
  try {
    return await route(request, env, seg, url);
  } catch (e) {
    // the customer sees a plain message; the detail goes to the error log for us only
    await logError(env, request, p, e);
    return json({ error: 'حصل خطأ غير متوقع، جرّب تاني' }, 500);
  }
}

async function logError(env, request, path, e) {
  try {
    const msg = String((e && e.message) || e).slice(0, 500);
    const stack = String((e && e.stack) || '').slice(0, 2000);
    const ip = request.headers.get('cf-connecting-ip') || '';
    const ua = String(request.headers.get('user-agent') || '').slice(0, 200);
    await env.DB.prepare('INSERT INTO error_logs(path,method,message,stack,ip,ua) VALUES(?,?,?,?,?,?)')
      .bind(String(path).slice(0, 200), request.method, msg, stack, ip, ua).run();
  } catch { /* logging must never break the response */ }
}

async function buildMenuBase(env) {
  const DB = env.DB;
  const settings = await getSettings(env);
  const { results: cats } = await DB.prepare('SELECT id,name,icon,sort FROM categories WHERE active=1 ORDER BY sort').all();
  const { results: items } = await DB.prepare('SELECT id,cat_id,name,desc,image,badge,sort FROM items WHERE active=1 ORDER BY sort,id').all();
  const { results: opts } = await DB.prepare('SELECT id,item_id,group_name,name,price,sort,is_default FROM item_options ORDER BY sort,id').all();
  const { results: offers } = await DB.prepare('SELECT id,title,subtitle,image,item_id FROM offers WHERE active=1 ORDER BY sort,id').all();
  const byItem = {};
  for (const o of opts) (byItem[o.item_id] = byItem[o.item_id] || []).push(o);
  const menu = cats.map((c) => ({
    ...c,
    items: items.filter((i) => i.cat_id === c.id).map((i) => ({ ...i, options: byItem[i.id] || [] })),
  })).filter((c) => c.items.length);
  return {
    settings: {
      restaurant_name: settings.restaurant_name,
      restaurant_name_en: settings.restaurant_name_en,
      tagline: settings.tagline,
      phone1: settings.phone1,
      phone2: settings.phone2,
      whatsapp: settings.whatsapp,
      address: settings.address,
      lat: Number(settings.lat),
      lon: Number(settings.lon),
      delivery_fee: Number(settings.delivery_fee),
      base_km: Number(settings.base_km),
      per_km: Number(settings.per_km),
      max_km: Number(settings.max_km),
      min_order: Number(settings.min_order),
      prep_min: Number(settings.prep_min),
      open_hour: Number(settings.open_hour),
      close_hour: Number(settings.close_hour),
      notice: settings.notice || '',
      accepting_orders: String(settings.accepting_orders ?? '0'),
      vodafone_cash: settings.vodafone_cash || '',
      coupons_enabled: String(settings.coupons_enabled) === '1',
      points_enabled: String(settings.points_enabled) === '1',
    },
    menu,
    offers,
  };
}

// open/closed and the payment number depend on the clock and on the live switch,
// so they are computed per request and never stored in the cached menu.
function menuResponse(base, version, hit) {
  const s = base.settings;
  const open = isOpenNow(s);
  return json({
    settings: { ...s, vodafone_cash: open ? s.vodafone_cash : '' },
    menu: base.menu,
    offers: base.offers,
    open,
    preview: String(s.accepting_orders) === '0',
    coupons_enabled: s.coupons_enabled,
    points_enabled: s.points_enabled,
    version,
  }, 200, { 'x-menu-cache': hit ? 'HIT' : 'MISS' });
}

async function bumpMenuVersion(DB) {
  await DB.prepare(
    "INSERT INTO settings(key,value) VALUES('menu_version','1') " +
    "ON CONFLICT(key) DO UPDATE SET value = CAST(CAST(settings.value AS INTEGER) + 1 AS TEXT)"
  ).run();
}

async function route(request, env, seg, url) {
  const m = request.method;
  const DB = env.DB;
  const head = seg[0] || '';
  let body = null;
  if (m === 'POST' || m === 'PATCH' || m === 'PUT') {
    try { body = await request.json(); } catch { body = {}; }
  }
  const user = await currentUser(env, request);

  /* ---------- public: menu ---------- */
  // The menu only changes when the owner edits it, so it is cached at the edge under
  // a key that carries menu_version. Every admin write bumps that version, so an edit
  // is visible on the next request with no TTL wait and no purge call.
  if (head === 'menu' && m === 'GET') {
    const vrow = await DB.prepare("SELECT value FROM settings WHERE key='menu_version'").first();
    const version = String((vrow && vrow.value) || '1');
    let cache = null;
    try { cache = caches.default; } catch { cache = null; }
    let base = null, hit = false;
    const cacheKey = cache ? new Request(new URL('/api/menu-data?v=' + version, url.origin).toString(), { method: 'GET' }) : null;
    if (cache) {
      try {
        const c = await cache.match(cacheKey);
        if (c) { base = await c.json(); hit = true; }
      } catch { base = null; }
    }
    if (!base) {
      base = await buildMenuBase(env);
      if (cache) {
        try {
          await cache.put(cacheKey, new Response(JSON.stringify(base), {
            headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'public, max-age=604800' },
          }));
        } catch { /* best effort: a cache write failure just means the next request rebuilds */ }
      }
    }
    return menuResponse(base, version, hit);
  }

  if (head === 'bootstrap' && m === 'GET') {
    const base = await buildMenuBase(env);
    const s = base.settings;
    return json({
      settings: { ...s, vodafone_cash: isOpenNow(s) ? s.vodafone_cash : '' },
      menu: base.menu,
      offers: base.offers,
      open: isOpenNow(s),
      preview: String(s.accepting_orders) === '0',
      coupons_enabled: s.coupons_enabled,
      points_enabled: s.points_enabled,
      user: user ? { id: user.id, name: user.name, phone: user.phone, role: user.role, points: user.points } : null,
    });
  }

  /* ---------- reverse geocode ---------- */
  if (head === 'geo' && m === 'GET') {
    const lat = Number(url.searchParams.get('lat'));
    const lon = Number(url.searchParams.get('lon'));
    if (!isFinite(lat) || !isFinite(lon)) return bad('إحداثيات غير صحيحة');
    try {
      const r = await fetch(
        `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${lat}&lon=${lon}&accept-language=ar&zoom=18`,
        { headers: { 'User-Agent': 'badr-food-app/1.0 (restaurant ordering app)', 'Accept-Language': 'ar' } }
      );
      const j = await r.json();
      const a = j.address || {};
      const parts = [a.road, a.neighbourhood, a.suburb, a.city || a.town || a.village, a.state].filter(Boolean);
      return json({ address: j.display_name || parts.join('، '), short: parts.slice(0, 3).join('، ') });
    } catch {
      return json({ address: '', short: '' });
    }
  }

  /* ---------- auth ---------- */
  if (head === 'auth') {
    const act = seg[1];
    if (act === 'register' && m === 'POST') {
      const name = String(body.name || '').trim().slice(0, 60);
      const phone = normPhone(body.phone);
      const password = String(body.password || '');
      if (name.length < 2) return bad('اكتب اسمك');
      if (!validPhone(phone)) return bad('رقم الموبايل مش صح (مثال: 01012345678)');
      if (password.length < 6) return bad('الباسورد لازم 6 حروف أو أرقام على الأقل');
      const exists = await DB.prepare('SELECT id FROM users WHERE phone = ?').bind(phone).first();
      if (exists) return bad('الرقم ده مسجل قبل كده، اعمل تسجيل دخول');
      const hash = await hashPassword(password);
      const ins = await DB.prepare("INSERT INTO users(name,phone,pass_hash,role,points) VALUES(?,?,?,'customer',0)")
        .bind(name, phone, hash).run();
      const uid = ins.meta.last_row_id;
      const token = await newSession(DB, uid);
      return json({ ok: true, user: { id: uid, name, phone, role: 'customer', points: 0 } },
        200, { 'set-cookie': cookieHeader(token) });
    }
    if (act === 'login' && m === 'POST') {
      const phone = normPhone(body.phone);
      const password = String(body.password || '');
      const ip = request.headers.get('cf-connecting-ip') || 'unknown';
      const rlKey = ip + '|' + phone;      // this phone from this address
      const rlIp = 'ip:' + ip;             // anything from this address
      const rlPhone = 'ph:' + phone;       // this account from anywhere
      const tries = await Promise.all([loginTries(DB, rlKey), loginTries(DB, rlIp), loginTries(DB, rlPhone)]);
      if (tries[0] >= LOGIN_MAX || tries[1] >= IP_MAX || tries[2] >= PHONE_MAX) return json({ error: LOGIN_LOCKED }, 429);
      const u = await DB.prepare('SELECT id,name,phone,role,points,pass_hash FROM users WHERE phone = ? AND active = 1').bind(phone).first();
      if (!u || !(await verifyPassword(password, u.pass_hash))) {
        const [n, nIp, nPhone] = await Promise.all([loginFail(DB, rlKey), loginFail(DB, rlIp), loginFail(DB, rlPhone)]);
        if (n >= LOGIN_MAX || nIp >= IP_MAX || nPhone >= PHONE_MAX) return json({ error: LOGIN_LOCKED }, 429);
        return bad('الرقم أو الباسورد غلط', 401);
      }
      await Promise.all([loginClear(DB, rlKey), loginClear(DB, rlPhone)]);
      const token = await newSession(DB, u.id);
      return json({ ok: true, user: { id: u.id, name: u.name, phone: u.phone, role: u.role, points: u.points } },
        200, { 'set-cookie': cookieHeader(token) });
    }
    if (act === 'logout' && m === 'POST') {
      const token = getCookie(request.headers.get('cookie'), COOKIE);
      if (token) await DB.prepare('DELETE FROM sessions WHERE token = ?').bind(token).run();
      return json({ ok: true }, 200, { 'set-cookie': `${COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0` });
    }
  }

  /* ---------- me / addresses / favorites ---------- */
  if (head === 'me' && m === 'GET') {
    if (!user) return json({ user: null });
    const { results: addresses } = await DB.prepare('SELECT id,label,line,lat,lon,is_default FROM addresses WHERE user_id=? ORDER BY is_default DESC,id DESC').bind(user.id).all();
    const { results: favs } = await DB.prepare('SELECT item_id FROM favorites WHERE user_id=?').bind(user.id).all();
    return json({ user, addresses, favorites: favs.map((f) => f.item_id) });
  }
  if (head === 'me' && m === 'POST') {
    if (!user) return bad('لازم تسجل دخول', 401);
    if (body.name) await DB.prepare('UPDATE users SET name=? WHERE id=?').bind(String(body.name).slice(0, 60), user.id).run();
    if (body.password) {
      if (String(body.password).length < 6) return bad('الباسورد لازم 6 حروف على الأقل');
      const hash = await hashPassword(String(body.password));
      await DB.prepare('UPDATE users SET pass_hash=? WHERE id=?').bind(hash, user.id).run();
      await DB.prepare('DELETE FROM sessions WHERE user_id=?').bind(user.id).run();
      const token = await newSession(DB, user.id);
      return json({ ok: true }, 200, { 'set-cookie': cookieHeader(token) });
    }
    return json({ ok: true });
  }

  if (head === 'addresses') {
    if (!user) return bad('لازم تسجل دخول', 401);
    if (m === 'POST' && !seg[1]) {
      const line = String(body.line || '').trim();
      if (line.length < 5) return bad('اكتب العنوان بالتفصيل');
      const cnt = await DB.prepare('SELECT COUNT(*) c FROM addresses WHERE user_id=?').bind(user.id).first();
      const isDef = cnt && cnt.c === 0 ? 1 : (body.is_default ? 1 : 0);
      if (isDef) await DB.prepare('UPDATE addresses SET is_default=0 WHERE user_id=?').bind(user.id).run();
      const r = await DB.prepare('INSERT INTO addresses(user_id,label,line,lat,lon,is_default) VALUES(?,?,?,?,?,?)')
        .bind(user.id, String(body.label || 'عنوان').slice(0, 40), line,
          body.lat ?? null, body.lon ?? null, isDef).run();
      return json({ ok: true, id: r.meta.last_row_id });
    }
    if (m === 'POST' && seg[2] === 'delete') {
      await DB.prepare('DELETE FROM addresses WHERE id=? AND user_id=?').bind(seg[1], user.id).run();
      return json({ ok: true });
    }
    if (m === 'POST' && seg[2] === 'default') {
      await DB.prepare('UPDATE addresses SET is_default=0 WHERE user_id=?').bind(user.id).run();
      await DB.prepare('UPDATE addresses SET is_default=1 WHERE id=? AND user_id=?').bind(seg[1], user.id).run();
      return json({ ok: true });
    }
  }

  if (head === 'favorites' && m === 'POST') {
    if (!user) return bad('لازم تسجل دخول', 401);
    const itemId = Number(body.item_id);
    const has = await DB.prepare('SELECT 1 x FROM favorites WHERE user_id=? AND item_id=?').bind(user.id, itemId).first();
    if (has) await DB.prepare('DELETE FROM favorites WHERE user_id=? AND item_id=?').bind(user.id, itemId).run();
    else await DB.prepare('INSERT INTO favorites(user_id,item_id) VALUES(?,?)').bind(user.id, itemId).run();
    return json({ ok: true, on: !has });
  }

  /* ---------- coupon + quote ---------- */
  if (head === 'coupon' && m === 'POST') {
    const cst = await getSettings(env);
    if (String(cst.coupons_enabled) !== '1') return json({ ok: false, msg: 'الكوبونات متوقفة حالياً' });
    const code = String(body.code || '').trim().toUpperCase();
    const subtotal = Number(body.subtotal || 0);
    const c = await DB.prepare('SELECT * FROM coupons WHERE code=? AND active=1').bind(code).first();
    if (!c) return json({ ok: false, msg: 'الكود مش موجود' });
    if (c.expires_at && new Date(c.expires_at) < new Date()) return json({ ok: false, msg: 'الكود انتهت صلاحيته' });
    if (c.max_uses && c.used >= c.max_uses) return json({ ok: false, msg: 'الكود خلص عدد مرات استخدامه' });
    if (subtotal < (c.min_order || 0)) return json({ ok: false, msg: `الكود لطلبات فوق ${c.min_order} ج.م` });
    const discount = c.kind === 'percent' ? Math.round(subtotal * c.value / 100) : Math.min(c.value, subtotal);
    return json({ ok: true, code, discount, kind: c.kind, value: c.value, msg: 'تم تطبيق الكود' });
  }

  if (head === 'quote' && m === 'POST') {
    const settings = await getSettings(env);
    const subtotal = Number(body.subtotal || 0);
    let fee = 0, km = null, note = '';
    if (body.kind === 'delivery') {
      if (body.lat != null && body.lon != null) {
        km = haversine(Number(settings.lat), Number(settings.lon), Number(body.lat), Number(body.lon));
        const maxKm = Number(settings.max_km || 15);
        if (km > maxKm) { fee = -1; note = `المسافة ${km.toFixed(1)} كم، بره نطاق التوصيل (${maxKm} كم)`; }
        else fee = deliveryFee(km, settings);
      } else fee = Number(settings.delivery_fee || 15);
    }
    let discount = 0, pointsUsed = 0;
    if (body.coupon && String(settings.coupons_enabled) === '1') {
      const code = String(body.coupon).toUpperCase();
      const c = await DB.prepare('SELECT * FROM coupons WHERE code=? AND active=1').bind(code).first();
      if (c && subtotal >= (c.min_order || 0) && (!c.max_uses || c.used < c.max_uses) &&
          (!c.expires_at || new Date(c.expires_at) >= new Date())) {
        discount = c.kind === 'percent' ? Math.round(subtotal * c.value / 100) : Math.min(c.value, subtotal);
      }
    }
    if (body.use_points && user && String(settings.points_enabled) === '1') {
      const pv = Number(settings.point_value || 1);
      const cap = Math.floor(subtotal * Number(settings.max_points_ratio || 0.5));
      pointsUsed = Math.min(user.points, Math.floor(cap / (pv || 1)));
      discount += pointsUsed * pv;
    }
    discount = Math.min(discount, subtotal);
    const total = Math.max(0, subtotal + Math.max(0, fee) - discount);
    const earn = String(settings.points_enabled) === '1' ? Math.floor(total / Number(settings.points_per_egp || 10)) : 0;
    return json({ subtotal, fee, km, discount, points_used: pointsUsed, total, earn, note });
  }

  /* ---------- orders ---------- */
  if (head === 'orders') {
    if (m === 'POST' && !seg[1]) return placeOrder(request, env, body, user);

    if (m === 'GET' && !seg[1]) {
      if (!user) return bad('لازم تسجل دخول', 401);
      const { results } = await DB.prepare(
        'SELECT id,code,kind,status,subtotal,fee,discount,total,pay_method,created_at,scheduled_for FROM orders WHERE user_id=? ORDER BY id DESC LIMIT 50'
      ).bind(user.id).all();
      return json({ orders: results || [] });
    }
    if (m === 'GET' && seg[1]) {
      if (!user) return bad('لازم تسجل دخول', 401);
      const oid = Number(seg[1]);
      if (!Number.isInteger(oid) || oid <= 0) return bad('الطلب مش موجود', 404);
      const o = user.role === 'owner'
        ? await DB.prepare(ORDER_COLS_SQL + ' WHERE id=?').bind(oid).first()
        : await DB.prepare(ORDER_COLS_SQL + ' WHERE id=? AND user_id=?').bind(oid, user.id).first();
      if (!o) return user.role === 'owner' ? bad('الطلب مش موجود', 404) : bad('مش مسموح', 403);
      const { results: items } = await DB.prepare('SELECT id,item_id,name,option_name,unit_price,qty,note,line_total FROM order_items WHERE order_id=? ORDER BY id').bind(o.id).all();
      const { results: events } = await DB.prepare('SELECT status,note,created_at FROM order_events WHERE order_id=? ORDER BY id').bind(o.id).all();
      return json({ order: o, items: items || [], events: events || [] });
    }
    if (m === 'POST' && seg[2] === 'cancel') {
      if (!user) return bad('لازم تسجل دخول', 401);
      const o = await DB.prepare('SELECT * FROM orders WHERE id=?').bind(Number(seg[1])).first();
      if (!o) return bad('الطلب مش موجود', 404);
      if (o.user_id !== user.id && user.role !== 'owner') return bad('مش مسموح', 403);
      if (!['new', 'confirmed'].includes(o.status)) return bad('الطلب بدأ يتجهز، كلم المطعم لإلغائه');
      await DB.prepare("UPDATE orders SET status='cancelled', updated_at=datetime('now') WHERE id=?").bind(o.id).run();
      await DB.prepare("INSERT INTO order_events(order_id,status,note) VALUES(?,'cancelled','إلغاء من العميل')").bind(o.id).run();
      if (o.points_used) await DB.prepare('UPDATE users SET points = points + ? WHERE id=?').bind(o.points_used, o.user_id).run();
      return json({ ok: true });
    }
  }

  /* ---------- complaints ---------- */
  if (head === 'complaints') {
    if (!user) return bad('لازم تسجل دخول', 401);
    if (m === 'POST') {
      const msg = String(body.message || '').trim();
      if (msg.length < 5) return bad('اكتب الشكوى بالتفصيل');
      await DB.prepare('INSERT INTO complaints(user_id,order_id,message) VALUES(?,?,?)')
        .bind(user.id, body.order_id ? Number(body.order_id) : null, msg.slice(0, 1500)).run();
      return json({ ok: true });
    }
    if (m === 'GET') {
      const { results } = await DB.prepare('SELECT id,order_id,message,reply,status,created_at FROM complaints WHERE user_id=? ORDER BY id DESC').bind(user.id).all();
      return json({ complaints: results || [] });
    }
  }

  /* ---------- cashier shift ---------- */
  if (head === 'shift') {
    if (!user) return bad('لازم تسجل دخول', 401);
    if (user.role !== 'cashier' && user.role !== 'owner') return bad('مش مسموح', 403);
    const open = await DB.prepare("SELECT * FROM shifts WHERE cashier_id=? AND closed_at IS NULL ORDER BY id DESC").bind(user.id).first();
    if (m === 'GET') {
      if (!open) return json({ shift: null, summary: null });
      return json({ shift: open, summary: await shiftSummary(DB, open) });
    }
    if (m === 'POST' && seg[1] === 'open') {
      if (open) return json({ ok: true, shift: open, summary: await shiftSummary(DB, open) });
      const r = await DB.prepare('INSERT INTO shifts(cashier_id) VALUES(?)').bind(user.id).run();
      const sh = await DB.prepare('SELECT * FROM shifts WHERE id=?').bind(r.meta.last_row_id).first();
      return json({ ok: true, shift: sh, summary: await shiftSummary(DB, sh) });
    }
    if (m === 'POST' && seg[1] === 'close') {
      if (!open) return bad('مفيش وردية مفتوحة');
      const sum = await shiftSummary(DB, open);
      await DB.prepare("UPDATE shifts SET closed_at=datetime('now'), orders_count=?, orders_total=?, refunds_total=?, note=? WHERE id=?")
        .bind(sum.orders, sum.done_total, sum.refunds_total, String(body.note || '').slice(0, 300), open.id).run();
      const sh = await DB.prepare('SELECT * FROM shifts WHERE id=?').bind(open.id).first();
      return json({ ok: true, shift: sh, summary: sum });
    }
    return bad('مش موجود', 404);
  }

  /* ---------- admin ---------- */
  if (head === 'admin') {
    if (!user) return bad('لازم تسجل دخول', 401);
    const isOwner = user.role === 'owner';
    if (!isOwner && user.role !== 'cashier') return bad('مش مسموح', 403);
    if (m === 'POST' && isOwner) await bumpMenuVersion(DB);
    const sub = seg[1] || '';

    /* -- staff: take an order at the counter or on the phone -- */
    if (sub === 'orders' && m === 'POST' && !seg[2]) return placeOrder(request, env, body, user, { staff: true });

    /* -- staff: money back on an order -- */
    if (sub === 'orders' && seg[2] && seg[3] === 'refund' && m === 'POST') {
      const id = Number(seg[2]);
      const o = await DB.prepare('SELECT id,total,status FROM orders WHERE id=?').bind(id).first();
      if (!o) return bad('الطلب مش موجود', 404);
      const amount = Math.round(Number(body.amount) * 100) / 100;
      if (!isFinite(amount) || amount <= 0) return bad('مبلغ الاسترجاع مش صح');
      const prev = await DB.prepare('SELECT COALESCE(SUM(amount),0) s FROM refunds WHERE order_id=?').bind(id).first();
      const already = Number(prev && prev.s) || 0;
      if (already + amount > Number(o.total) + 0.001) return bad('المبلغ أكبر من قيمة الطلب');
      const reason = String(body.reason || '').slice(0, 200);
      await DB.prepare('INSERT INTO refunds(order_id,amount,reason,by_user) VALUES(?,?,?,?)').bind(id, amount, reason, user.id).run();
      await DB.prepare('INSERT INTO order_events(order_id,status,note) VALUES(?,?,?)')
        .bind(id, o.status, 'استرجاع ' + amount + ' ج.م' + (reason ? ' — ' + reason : '')).run();
      return json({ ok: true });
    }

    /* -- owner: cashier logins -- */
    if (sub === 'cashiers') {
      if (!isOwner) return bad('مش مسموح', 403);
      if (m === 'GET') {
        const { results } = await DB.prepare("SELECT id,name,phone,active,created_at FROM users WHERE role='cashier' ORDER BY id DESC").all();
        return json({ cashiers: results || [] });
      }
      if (m === 'POST' && !seg[2]) {
        const name = String(body.name || '').trim().slice(0, 60);
        const phone = normPhone(body.phone);
        const password = String(body.password || '');
        if (name.length < 2) return bad('اكتب اسم الكاشير');
        if (!validPhone(phone)) return bad('رقم الموبايل مش صح (مثال: 01012345678)');
        if (password.length < 6) return bad('الباسورد لازم 6 حروف أو أرقام على الأقل');
        const exists = await DB.prepare('SELECT id FROM users WHERE phone=?').bind(phone).first();
        if (exists) return bad('الرقم ده مسجل قبل كده');
        const hash = await hashPassword(password);
        const r = await DB.prepare("INSERT INTO users(name,phone,pass_hash,role,points,active) VALUES(?,?,?,'cashier',0,1)")
          .bind(name, phone, hash).run();
        return json({ ok: true, id: r.meta.last_row_id });
      }
      if (m === 'POST' && seg[2] && seg[3] === 'toggle') {
        const r = await DB.prepare("UPDATE users SET active = 1 - active WHERE id=? AND role='cashier'").bind(Number(seg[2])).run();
        if (!r.meta || !r.meta.changes) return bad('الكاشير مش موجود', 404);
        return json({ ok: true });
      }
      if (m === 'POST' && seg[2] && seg[3] === 'password') {
        const password = String(body.password || '');
        if (password.length < 6) return bad('الباسورد لازم 6 حروف أو أرقام على الأقل');
        const hash = await hashPassword(password);
        const r = await DB.prepare("UPDATE users SET pass_hash=? WHERE id=? AND role='cashier'").bind(hash, Number(seg[2])).run();
        if (!r.meta || !r.meta.changes) return bad('الكاشير مش موجود', 404);
        await DB.prepare('DELETE FROM sessions WHERE user_id=?').bind(Number(seg[2])).run();
        return json({ ok: true });
      }
    }

    if (sub === 'stats') {
      if (!isOwner) return bad('مش مسموح', 403);
      const today = await DB.prepare(
        "SELECT COUNT(*) c, COALESCE(SUM(total),0) s FROM orders WHERE date(created_at)=date('now') AND status!='cancelled'"
      ).first();
      const active = await DB.prepare(
        "SELECT COUNT(*) c FROM orders WHERE status IN ('new','confirmed','preparing','ready','out')"
      ).first();
      const all = await DB.prepare("SELECT COUNT(*) c, COALESCE(SUM(total),0) s FROM orders WHERE status!='cancelled'").first();
      const customers = await DB.prepare("SELECT COUNT(*) c FROM users WHERE role='customer'").first();
      const openComplaints = await DB.prepare("SELECT COUNT(*) c FROM complaints WHERE status='open'").first();
      return json({
        today_count: today.c, today_total: today.s, active: active.c,
        all_count: all.c, all_total: all.s, customers: customers.c,
        complaints: openComplaints.c,
      });
    }

    if (sub === 'orders' && m === 'GET') {
      const st = url.searchParams.get('status');
      const q = st && st !== 'all'
        ? DB.prepare('SELECT * FROM orders WHERE status=? ORDER BY id DESC LIMIT 100').bind(st)
        : DB.prepare('SELECT * FROM orders ORDER BY id DESC LIMIT 100');
      const { results } = await q.all();
      return json({ orders: results || [] });
    }
    if (sub === 'orders' && seg[2] && seg[3] === 'status' && m === 'POST') {
      const st = String(body.status || '');
      if (!ORDER_STATUSES.includes(st)) return bad('حالة غير معروفة');
      const id = Number(seg[2]);
      const o = await DB.prepare('SELECT * FROM orders WHERE id=?').bind(id).first();
      if (!o) return bad('الطلب مش موجود', 404);
      await DB.prepare("UPDATE orders SET status=?, updated_at=datetime('now') WHERE id=?").bind(st, id).run();
      await DB.prepare('INSERT INTO order_events(order_id,status,note) VALUES(?,?,?)').bind(id, st, body.note || null).run();
      if (st === 'done') {
        // points are earned when a person closes the order, not when it is placed,
        // and the ledger's unique (order_id, kind) makes a second credit impossible
        const cfg = await getSettings(env);
        if (String(cfg.points_enabled) === '1' && o.user_id) {
          const rate = Number(cfg.points_rate || cfg.points_per_egp || 10) || 10;
          const pts = Math.max(0, Math.floor(Number(o.total) / rate));
          if (pts > 0) {
            const ins = await DB.prepare("INSERT OR IGNORE INTO points_ledger(user_id,order_id,points,kind) VALUES(?,?,?,'earn')")
              .bind(o.user_id, o.id, pts).run();
            if (ins.meta && ins.meta.changes) {
              await DB.prepare('UPDATE users SET points = points + ? WHERE id=?').bind(pts, o.user_id).run();
              await DB.prepare('UPDATE orders SET points_earned=? WHERE id=?').bind(pts, o.id).run();
            }
          }
        }
      }
      return json({ ok: true });
    }
    if (sub === 'orders' && seg[2] && !seg[3] && m === 'GET') {
      const o = await DB.prepare('SELECT * FROM orders WHERE id=?').bind(Number(seg[2])).first();
      if (!o) return bad('الطلب مش موجود', 404);
      const { results: items } = await DB.prepare('SELECT * FROM order_items WHERE order_id=?').bind(o.id).all();
      const { results: events } = await DB.prepare('SELECT status,note,created_at FROM order_events WHERE order_id=? ORDER BY id').bind(o.id).all();
      const { results: refunds } = await DB.prepare('SELECT id,amount,reason,created_at FROM refunds WHERE order_id=? ORDER BY id').bind(o.id).all();
      return json({ order: o, items: items || [], events: events || [], refunds: refunds || [] });
    }

    if (sub === 'menu' && m === 'GET') {
      if (!isOwner) return bad('مش مسموح', 403);
      const { results: cats } = await DB.prepare('SELECT * FROM categories ORDER BY sort,id').all();
      const { results: items } = await DB.prepare('SELECT * FROM items ORDER BY sort,id').all();
      const { results: opts } = await DB.prepare('SELECT * FROM item_options ORDER BY item_id,sort,id').all();
      return json({ categories: cats || [], items: items || [], options: opts || [] });
    }
    if (sub === 'items' && m === 'POST') {
      if (!isOwner) return bad('مش مسموح', 403);
      const id = seg[2] ? Number(seg[2]) : null;
      const name = String(body.name || '').trim();
      if (!name) return bad('اسم الصنف مطلوب');
      const opts = Array.isArray(body.options) ? body.options.filter((o) => o && o.name && isFinite(Number(o.price))) : [];
      if (!opts.length) return bad('لازم سعر واحد على الأقل');
      if (id) {
        await DB.prepare('UPDATE items SET cat_id=?,name=?,desc=?,image=?,badge=?,active=?,sort=? WHERE id=?')
          .bind(Number(body.cat_id), name, body.desc || '', body.image || null, body.badge || null,
            body.active ? 1 : 0, Number(body.sort || 0), id).run();
        await DB.prepare('DELETE FROM item_options WHERE item_id=?').bind(id).run();
        for (let i = 0; i < opts.length; i++) {
          await DB.prepare('INSERT INTO item_options(item_id,group_name,name,price,sort,is_default) VALUES(?,?,?,?,?,?)')
            .bind(id, body.group_name || 'الحجم', String(opts[i].name), Number(opts[i].price), i, i === 0 ? 1 : 0).run();
        }
        return json({ ok: true, id });
      }
      const r = await DB.prepare('INSERT INTO items(cat_id,name,desc,image,badge,active,sort) VALUES(?,?,?,?,?,?,?)')
        .bind(Number(body.cat_id), name, body.desc || '', body.image || null, body.badge || null,
          body.active === false ? 0 : 1, Number(body.sort || 999)).run();
      const newId = r.meta.last_row_id;
      for (let i = 0; i < opts.length; i++) {
        await DB.prepare('INSERT INTO item_options(item_id,group_name,name,price,sort,is_default) VALUES(?,?,?,?,?,?)')
          .bind(newId, body.group_name || 'الحجم', String(opts[i].name), Number(opts[i].price), i, i === 0 ? 1 : 0).run();
      }
      return json({ ok: true, id: newId });
    }
    if (sub === 'items' && seg[2] && seg[3] === 'delete' && m === 'POST') {
      if (!isOwner) return bad('مش مسموح', 403);
      await DB.prepare('DELETE FROM items WHERE id=?').bind(Number(seg[2])).run();
      return json({ ok: true });
    }
    if (sub === 'items' && seg[2] && seg[3] === 'toggle' && m === 'POST') {
      if (!isOwner) return bad('مش مسموح', 403);
      await DB.prepare('UPDATE items SET active = 1 - active WHERE id=?').bind(Number(seg[2])).run();
      return json({ ok: true });
    }

    if (sub === 'categories' && m === 'POST') {
      if (!isOwner) return bad('مش مسموح', 403);
      const id = seg[2] ? Number(seg[2]) : null;
      const name = String(body.name || '').trim();
      if (!name) return bad('اسم القسم مطلوب');
      if (id) {
        await DB.prepare('UPDATE categories SET name=?,icon=?,sort=?,active=? WHERE id=?')
          .bind(name, body.icon || '', Number(body.sort || 0), body.active === false ? 0 : 1, id).run();
        return json({ ok: true, id });
      }
      const r = await DB.prepare('INSERT INTO categories(name,icon,sort,active) VALUES(?,?,?,1)')
        .bind(name, body.icon || '', Number(body.sort || 99)).run();
      return json({ ok: true, id: r.meta.last_row_id });
    }

    if (sub === 'offers') {
      if (!isOwner) return bad('مش مسموح', 403);
      if (m === 'GET') {
        const { results } = await DB.prepare('SELECT * FROM offers ORDER BY sort,id').all();
        return json({ offers: results || [] });
      }
      if (m === 'POST') {
        const id = seg[2] ? Number(seg[2]) : null;
        const title = String(body.title || '').trim();
        if (!title) return bad('عنوان العرض مطلوب');
        if (id) {
          await DB.prepare('UPDATE offers SET title=?,subtitle=?,image=?,item_id=?,active=?,sort=? WHERE id=?')
            .bind(title, body.subtitle || '', body.image || null, body.item_id || null,
              body.active === false ? 0 : 1, Number(body.sort || 0), id).run();
          return json({ ok: true, id });
        }
        const r = await DB.prepare('INSERT INTO offers(title,subtitle,image,item_id,active,sort) VALUES(?,?,?,?,1,?)')
          .bind(title, body.subtitle || '', body.image || null, body.item_id || null, Number(body.sort || 99)).run();
        return json({ ok: true, id: r.meta.last_row_id });
      }
      if (m === 'POST' && seg[2] && seg[3] === 'delete') {
        await DB.prepare('DELETE FROM offers WHERE id=?').bind(Number(seg[2])).run();
        return json({ ok: true });
      }
    }

    if (sub === 'coupons') {
      if (!isOwner) return bad('مش مسموح', 403);
      if (m === 'GET') {
        const { results } = await DB.prepare('SELECT * FROM coupons ORDER BY id DESC').all();
        return json({ coupons: results || [] });
      }
      if (m === 'POST') {
        const code = String(body.code || '').trim().toUpperCase();
        if (!code) return bad('الكود مطلوب');
        const id = seg[2] ? Number(seg[2]) : null;
        if (id) {
          await DB.prepare('UPDATE coupons SET code=?,kind=?,value=?,min_order=?,max_uses=?,active=? WHERE id=?')
            .bind(code, body.kind === 'fixed' ? 'fixed' : 'percent', Number(body.value || 0),
              Number(body.min_order || 0), body.max_uses ? Number(body.max_uses) : null,
              body.active === false ? 0 : 1, id).run();
          return json({ ok: true, id });
        }
        const r = await DB.prepare('INSERT INTO coupons(code,kind,value,min_order,max_uses,active) VALUES(?,?,?,?,?,1)')
          .bind(code, body.kind === 'fixed' ? 'fixed' : 'percent', Number(body.value || 0),
            Number(body.min_order || 0), body.max_uses ? Number(body.max_uses) : null).run();
        return json({ ok: true, id: r.meta.last_row_id });
      }
    }

    if (sub === 'customers' && m === 'GET') {
      if (!isOwner) return bad('مش مسموح', 403);
      const { results } = await DB.prepare(
        `SELECT u.id,u.name,u.phone,u.points,u.created_at,
                (SELECT COUNT(*) FROM orders o WHERE o.user_id=u.id) orders,
                (SELECT COALESCE(SUM(total),0) FROM orders o WHERE o.user_id=u.id AND o.status!='cancelled') spent
         FROM users u WHERE u.role='customer' ORDER BY u.id DESC LIMIT 200`
      ).all();
      return json({ customers: results || [] });
    }

    if (sub === 'complaints') {
      if (!isOwner) return bad('مش مسموح', 403);
      if (m === 'GET') {
        const { results } = await DB.prepare(
          `SELECT c.*, u.name uname, u.phone uphone FROM complaints c
           LEFT JOIN users u ON u.id=c.user_id ORDER BY c.id DESC LIMIT 100`
        ).all();
        return json({ complaints: results || [] });
      }
      if (m === 'POST' && seg[2]) {
        await DB.prepare("UPDATE complaints SET reply=?, status='answered', replied_at=datetime('now') WHERE id=?")
          .bind(String(body.reply || ''), Number(seg[2])).run();
        return json({ ok: true });
      }
    }

    if (sub === 'settings') {
      if (!isOwner) return bad('مش مسموح', 403);
      if (m === 'GET') return json({ settings: await getSettings(env) });
      if (m === 'POST') {
        const allowed = ['restaurant_name', 'restaurant_name_en', 'tagline', 'phone1', 'phone2', 'whatsapp',
          'address', 'lat', 'lon', 'open_hour', 'close_hour', 'prep_min', 'delivery_fee', 'base_km',
          'per_km', 'max_km', 'min_order', 'vodafone_cash', 'points_per_egp', 'point_value',
          'max_points_ratio', 'accepting_orders', 'notice', 'coupons_enabled', 'points_enabled'];
        for (const k of allowed) {
          if (body[k] !== undefined) {
            await DB.prepare('INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value')
              .bind(k, String(body[k])).run();
          }
        }
        return json({ ok: true });
      }
    }
  }

  return bad('مش موجود', 404);
}

// what the counter has taken since the shift opened; computed live, stored on close
async function shiftSummary(DB, shift) {
  const from = shift.opened_at;
  const row = await DB.prepare(
    `SELECT COUNT(*) c,
            COALESCE(SUM(CASE WHEN status='done' THEN total ELSE 0 END),0) done_total,
            COALESCE(SUM(CASE WHEN status='cancelled' THEN 1 ELSE 0 END),0) cancelled,
            COALESCE(SUM(CASE WHEN status NOT IN ('done','cancelled') THEN 1 ELSE 0 END),0) active,
            COALESCE(SUM(CASE WHEN pay_method='vodafone' AND status='done' THEN total ELSE 0 END),0) wallet_total
     FROM orders WHERE created_at >= ?`).bind(from).first();
  const ref = await DB.prepare('SELECT COALESCE(SUM(amount),0) s, COUNT(*) c FROM refunds WHERE created_at >= ?').bind(from).first();
  return {
    from,
    orders: Number(row && row.c) || 0,
    done_total: Number(row && row.done_total) || 0,
    wallet_total: Number(row && row.wallet_total) || 0,
    cash_total: (Number(row && row.done_total) || 0) - (Number(row && row.wallet_total) || 0) - (Number(ref && ref.s) || 0),
    cancelled: Number(row && row.cancelled) || 0,
    active: Number(row && row.active) || 0,
    refunds_total: Number(ref && ref.s) || 0,
    refunds_count: Number(ref && ref.c) || 0,
  };
}

function cookieHeader(token) {
  return `${COOKIE}=${token}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${SESSION_DAYS * 86400}`;
}

async function newSession(DB, userId) {
  const token = bytesToHex(crypto.getRandomValues(new Uint8Array(32)));
  await DB.prepare("INSERT INTO sessions(token,user_id,expires_at) VALUES(?,?,datetime('now','+45 days'))")
    .bind(token, userId).run();
  return token;
}

async function placeOrder(request, env, body, user, opts) {
  const DB = env.DB;
  const staff = !!(opts && opts.staff);
  if (!user) return bad('لازم تسجل دخول الأول', 401);
  if (!staff && user.role !== 'customer') return bad('مش مسموح', 403);
  const settings = await getSettings(env);
  if (!isOpenNow(settings)) return bad(String(settings.accepting_orders) === '0'
    ? 'الطلبات متوقفة مؤقتاً — التطبيق في وضع المعاينة'
    : 'المطعم مقفول دلوقتي، جرّب في مواعيد العمل', 403);

  const ip = request.headers.get('cf-connecting-ip') || '';
  if (staff) {
    const n = await DB.prepare("SELECT COUNT(*) c FROM orders WHERE created_by=? AND created_at >= datetime('now','-1 hour')").bind(user.id).first();
    if ((Number(n && n.c) || 0) >= ORDERS_PER_STAFF_HOUR) return json({ error: 'طلبات كتير في وقت قصير، جرّب بعد شوية' }, 429);
  } else {
    const acct = await DB.prepare("SELECT COUNT(*) c FROM orders WHERE user_id=? AND created_at >= datetime('now','-1 hour')").bind(user.id).first();
    if ((Number(acct && acct.c) || 0) >= ORDERS_PER_ACCOUNT_HOUR) return json({ error: 'طلبات كتير في وقت قصير، جرّب بعد شوية' }, 429);
    if (ip) {
      const ipc = await DB.prepare("SELECT COUNT(*) c FROM orders WHERE ip=? AND created_at >= datetime('now','-1 hour')").bind(ip).first();
      if ((Number(ipc && ipc.c) || 0) >= ORDERS_PER_IP_HOUR) return json({ error: 'طلبات كتير من نفس المكان، جرّب بعد شوية' }, 429);
    }
  }

  const kind = body.kind === 'pickup' ? 'pickup' : 'delivery';
  const lines = Array.isArray(body.items) ? body.items : [];
  if (!lines.length) return bad('السلة فاضية');

  // rebuild from DB prices: one query for the whole cart, not one per line
  const priced = [];
  let subtotal = 0;
  const wanted = [];
  for (const l of lines) {
    const qty = Math.max(1, Math.min(30, Number(l.qty || 1)));
    const optId = Number(l.opt);
    if (!Number.isInteger(optId) || optId <= 0) continue;
    wanted.push({ optId, qty, note: String(l.note || '').slice(0, 140) });
  }
  if (!wanted.length) return bad('الأصناف المختارة مش متاحة، حدّث الصفحة');
  const wantedIds = [...new Set(wanted.map((w) => w.optId))];
  const ph = wantedIds.map(() => '?').join(',');
  const { results: optRows } = await DB.prepare(
    'SELECT o.id,o.name,o.price,o.item_id,i.name iname FROM item_options o JOIN items i ON i.id=o.item_id WHERE o.id IN (' + ph + ') AND i.active=1'
  ).bind(...wantedIds).all();
  const optById = {};
  for (const r of (optRows || [])) optById[r.id] = r;
  for (const w of wanted) {
    const opt = optById[w.optId];
    if (!opt) continue;
    const unit = Number(opt.price);
    const lineTotal = unit * w.qty;
    subtotal += lineTotal;
    priced.push({ item_id: opt.item_id, name: opt.iname, option_name: opt.name, unit, qty: w.qty, note: w.note, lineTotal });
  }
  if (!priced.length) return bad('الأصناف المختارة مش متاحة، حدّث الصفحة');

  const minOrder = Number(settings.min_order || 0);
  if (subtotal < minOrder) return bad(`الحد الأدنى للطلب ${minOrder} ج.م`);

  let fee = 0, km = null, addressText = null, lat = null, lon = null;
  if (kind === 'delivery') {
    if (body.address_id && user.id) {
      const a = await DB.prepare('SELECT * FROM addresses WHERE id=? AND user_id=?').bind(Number(body.address_id), user.id).first();
      if (a) { addressText = a.line; lat = a.lat; lon = a.lon; }
    }
    if (!addressText && body.address_line) { addressText = String(body.address_line).slice(0, 300); lat = body.lat ?? null; lon = body.lon ?? null; }
    if (!addressText) return bad('اختار عنوان التوصيل');
    if (lat != null && lon != null) {
      km = haversine(Number(settings.lat), Number(settings.lon), Number(lat), Number(lon));
      const maxKm = Number(settings.max_km || 15);
      if (km > maxKm) return bad(`العنوان بعيد (${km.toFixed(1)} كم) وبره نطاق التوصيل (${maxKm} كم). ممكن تختار استلام من المطعم`);
      fee = deliveryFee(km, settings);
    } else fee = Number(settings.delivery_fee || 15);
  }

  let discount = 0, couponCode = null;
  if (!staff && body.coupon && String(settings.coupons_enabled) === '1') {
    const code = String(body.coupon).toUpperCase();
    const c = await DB.prepare('SELECT * FROM coupons WHERE code=? AND active=1').bind(code).first();
    if (c && subtotal >= (c.min_order || 0) && (!c.max_uses || c.used < c.max_uses) &&
        (!c.expires_at || new Date(c.expires_at) >= new Date())) {
      discount = c.kind === 'percent' ? Math.round(subtotal * c.value / 100) : Math.min(c.value, subtotal);
      couponCode = code;
      await DB.prepare('UPDATE coupons SET used = used + 1 WHERE id=?').bind(c.id).run();
    }
  }

  let pointsUsed = 0;
  if (!staff && body.use_points && String(settings.points_enabled) === '1') {
    const pv = Number(settings.point_value || 1);
    const cap = Math.floor(subtotal * Number(settings.max_points_ratio || 0.5));
    pointsUsed = Math.min(user.points, Math.floor(cap / (pv || 1)));
    discount += pointsUsed * pv;
  }
  discount = Math.min(discount, subtotal);
  const total = Math.max(0, subtotal + fee - discount);
  const earn = String(settings.points_enabled) === '1' ? Math.floor(total / Number(settings.points_per_egp || 10)) : 0;

  const payMethod = body.pay_method === 'vodafone' ? 'vodafone' : 'cash';
  let scheduledFor = null;
  if (body.scheduled_for) {
    const d = new Date(body.scheduled_for);
    if (!isNaN(d) && d.getTime() > Date.now()) scheduledFor = d.toISOString();
  }

  // temporary unique code: two orders confirmed in the same instant can never collide.
  // The customer-facing code is set right after the insert from the row id, so it is
  // unique by construction and needs no select-then-insert race.
  const tempCode = 'T-' + crypto.randomUUID();

  const customerId = staff ? (body.user_id ? Number(body.user_id) : null) : user.id;
  const ins = await DB.prepare(
    `INSERT INTO orders(code,user_id,kind,status,subtotal,fee,discount,points_used,points_earned,total,pay_method,coupon,
      address_text,lat,lon,distance_km,scheduled_for,notes,customer_name,customer_phone,ip,created_by)
     VALUES(?,?,?,'new',?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`
  ).bind(tempCode, customerId, kind, subtotal, fee, discount, pointsUsed, earn, total, payMethod, couponCode,
    addressText, lat, lon, km, scheduledFor, String(body.notes || '').slice(0, 500),
    String(body.name || (staff ? '' : user.name) || '').slice(0, 60),
    normPhone(body.phone || (staff ? '' : user.phone)) || null, ip || null,
    staff ? user.id : null).run();
  const orderId = ins.meta.last_row_id;
  let code = 'BDR-' + (100000 + orderId);
  for (let i = 0; i < 3; i++) {
    try { await DB.prepare('UPDATE orders SET code=? WHERE id=?').bind(code, orderId).run(); break; }
    catch (e) { code = 'BDR-' + (100000 + orderId) + String(i + 1); }
  }

  if (priced.length) {
    const rowPh = priced.map(() => '(?,?,?,?,?,?,?,?)').join(',');
    const vals = [];
    for (const p of priced) vals.push(orderId, p.item_id, p.name, p.option_name, p.unit, p.qty, p.note, p.lineTotal);
    await DB.prepare('INSERT INTO order_items(order_id,item_id,name,option_name,unit_price,qty,note,line_total) VALUES ' + rowPh)
      .bind(...vals).run();
  }
  await DB.prepare("INSERT INTO order_events(order_id,status,note) VALUES(?,'new','تم استلام الطلب')").bind(orderId).run();

  if (pointsUsed && customerId) {
    await DB.prepare('UPDATE users SET points = MAX(0, points - ?) WHERE id=?').bind(pointsUsed, customerId).run();
    await DB.prepare("INSERT OR IGNORE INTO points_ledger(user_id,order_id,points,kind) VALUES(?,?,?,'spend')")
      .bind(customerId, orderId, -pointsUsed).run();
  }

  return json({ ok: true, id: orderId, code, total, points_earned: earn });
}
