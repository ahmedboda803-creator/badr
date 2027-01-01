/* MR BADR — customer app */
const App = (() => {
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const money = (n) => `${Math.round(Number(n) || 0)} ج.م`;

  const S = {
    settings: {}, open: true, preview: false, menu: [], offers: [], user: null,
    addresses: [], favorites: [], cart: [], kind: 'delivery',
    coupon: null, usePoints: false, addr: null, route: 'home',
    lastOrder: null, poll: null,
  };

  const STATUS = {
    new: { t: 'تم استلام الطلب', c: 'st-new', i: '✓' },
    confirmed: { t: 'تم تأكيد الطلب', c: 'st-confirmed', i: '✓' },
    preparing: { t: 'جاري التجهيز', c: 'st-preparing', i: '👨‍🍳' },
    ready: { t: 'جاهز للاستلام', c: 'st-ready', i: '🛍️' },
    out: { t: 'في الطريق إليك', c: 'st-out', i: '🛵' },
    done: { t: 'تم التسليم', c: 'st-done', i: '✓' },
    cancelled: { t: 'ملغي', c: 'st-cancelled', i: '✕' },
  };
  const FLOW_DELIVERY = ['new', 'confirmed', 'preparing', 'out', 'done'];
  const FLOW_PICKUP = ['new', 'confirmed', 'preparing', 'ready', 'done'];

  /* ---------- api ---------- */
  async function api(path, opts = {}) {
    const res = await fetch('/api' + path, {
      method: opts.method || (opts.body ? 'POST' : 'GET'),
      headers: opts.body ? { 'content-type': 'application/json' } : {},
      body: opts.body ? JSON.stringify(opts.body) : undefined,
      credentials: 'same-origin',
    });
    let data = {};
    try { data = await res.json(); } catch { }
    if (!res.ok) throw new Error(data.error || 'حصل خطأ، جرّب تاني');
    return data;
  }

  /* ---------- ui bits ---------- */
  let toastT;
  function toast(msg) {
    const t = $('#toast');
    t.textContent = msg;
    t.classList.add('on');
    clearTimeout(toastT);
    toastT = setTimeout(() => t.classList.remove('on'), 2400);
  }
  function openSheet(title, html, foot) {
    $('#sheet-title').textContent = title;
    $('#sheet-body').innerHTML = html;
    const f = $('#sheet-foot');
    if (foot) { f.innerHTML = foot; f.classList.remove('hide'); } else { f.innerHTML = ''; f.classList.add('hide'); }
    $('#scrim').classList.add('on');
    $('#sheet').classList.add('on');
    document.body.style.overflow = 'hidden';
  }
  function closeSheet() {
    $('#scrim').classList.remove('on');
    $('#sheet').classList.remove('on');
    document.body.style.overflow = '';
    if (S.map) { try { S.map.remove(); } catch { } S.map = null; }
  }

  /* ---------- cart ---------- */
  function loadCart() {
    try { S.cart = JSON.parse(localStorage.getItem('badr_cart') || '[]'); } catch { S.cart = []; }
    try { S.kind = localStorage.getItem('badr_kind') || 'delivery'; } catch { }
  }
  function saveCart() {
    localStorage.setItem('badr_cart', JSON.stringify(S.cart));
    localStorage.setItem('badr_kind', S.kind);
    paintCartBadge();
  }
  function paintCartBadge() {
    const n = S.cart.reduce((a, c) => a + c.qty, 0);
    const b = $('#cart-badge');
    b.textContent = n;
    b.classList.toggle('hide', !n);
    const fab = $('#fab');
    if (fab) {
      if (n && !['cart', 'checkout', 'login'].includes(S.route)) {
        fab.innerHTML = `<span>${n} صنف · ${money(cartTotal())}</span><span class="n">السلة ←</span>`;
        fab.classList.remove('hide');
      } else fab.classList.add('hide');
    }
  }
  const cartSubtotal = () => S.cart.reduce((a, c) => a + c.price * c.qty, 0);
  const cartTotal = () => cartSubtotal();
  function addToCart(line) {
    const found = S.cart.find((c) => c.opt === line.opt && (c.note || '') === (line.note || ''));
    if (found) found.qty += line.qty; else S.cart.push(line);
    saveCart();
    toast('تمت الإضافة للسلة');
  }
  function setQty(opt, delta) {
    const i = S.cart.findIndex((c) => c.opt === opt);
    if (i < 0) return;
    S.cart[i].qty += delta;
    if (S.cart[i].qty <= 0) S.cart.splice(i, 1);
    saveCart();
  }

  /* ---------- boot ---------- */
  function renderSkeleton() {
    const card = `<div class="sk-item"><div class="sk-thumb sk"></div><div class="sk-body"><div class="sk sk-line w60"></div><div class="sk sk-line w90"></div><div class="sk sk-line w30"></div></div></div>`;
    $('#view').innerHTML = `<div class="sk-tabs"><div class="sk sk-tab"></div><div class="sk sk-tab"></div><div class="sk sk-tab"></div><div class="sk sk-tab"></div></div>
      <div class="sk sk-head"></div>
      <div class="items">${card.repeat(6)}</div>`;
  }

  async function boot() {
    loadCart();
    renderSkeleton();
    let d, me = null;
    try {
      // menu and profile in parallel, not one after the other
      [d, me] = await Promise.all([api('/bootstrap'), api('/me').catch(() => null)]);
    } catch (e) {
      $('#view').innerHTML = `<div class="err" style="margin-top:24px">${esc(e.message)}<br><button class="btn sm ghost" style="margin-top:10px" onclick="location.reload()">إعادة التحميل</button></div>`;
      return;
    }
    S.settings = d.settings; S.open = d.open; S.preview = !!d.preview; S.menu = d.menu; S.offers = d.offers;
    if (me && me.user) {
      S.user = me.user; S.addresses = me.addresses || []; S.favorites = me.favorites || [];
      if (!S.addr) {
        const def = S.addresses.find((a) => a.is_default) || S.addresses[0];
        if (def) S.addr = { id: def.id, line: def.line, lat: def.lat, lon: def.lon, label: def.label };
      }
    }
    applyBrand();
    route();
    window.addEventListener('hashchange', route);
  }

  function applyBrand() {
    const s = S.settings;
    document.title = `${s.restaurant_name} | اطلب أونلاين`;
    $('#hdr-name').textContent = s.restaurant_name;
    $('#hdr-sub').textContent = s.tagline || '';
    const st = $('#hdr-state');
    st.className = 'chip' + (S.open ? '' : ' off');
    st.innerHTML = `<i class="dot"></i> ${S.preview ? 'معاينة' : (S.open ? 'مفتوح' : 'مقفول')}`;
  }

  async function refreshMe() {
    try {
      const d = await api('/me');
      S.user = d.user; S.addresses = d.addresses || []; S.favorites = d.favorites || [];
      if (!S.addr) {
        const def = S.addresses.find((a) => a.is_default) || S.addresses[0];
        if (def) S.addr = { id: def.id, line: def.line, lat: def.lat, lon: def.lon, label: def.label };
      }
    } catch { S.user = null; }
  }

  /* ---------- routing ---------- */
  function dt(s) { return new Date(String(s).replace(' ', 'T') + 'Z'); }
  function goLogin(back) { sessionStorage.setItem('badr_back', back || S.route); go('login'); }
  function go(route, param) {
    const h = param != null ? `#/${route}/${param}` : `#/${route}`;
    if (location.hash === h) { route_(); return; }
    location.hash = h;
  }
  function route_() { route(); }
  function route() {
    const parts = (location.hash || '#/home').replace(/^#\/?/, '').split('/').filter(Boolean);
    S.route = parts[0] || 'home';
    window.scrollTo({ top: 0 });
    if (S.poll) { clearInterval(S.poll); S.poll = null; }
    const navBtn = $$('[data-nav]').find((b) => b.dataset.nav === S.route);
    $$('[data-nav]').forEach((b) => b.classList.toggle('on', b === navBtn));
    const v = $('#view');
    switch (S.route) {
      case 'home': return renderHome(v);
      case 'menu': return renderMenu(v, parts[1]);
      case 'cart': return renderCart(v);
      case 'checkout': return renderCheckout(v);
      case 'orders': return renderOrders(v);
      case 'order': return renderOrder(v, parts[1]);
      case 'account': return renderAccount(v);
      case 'login': return renderLogin(v, parts[1]);
      case 'favorites': return renderFavorites(v);
      case 'complaints': return renderComplaints(v);
      default: return renderHome(v);
    }
  }

  /* ---------- home ---------- */
  function itemCard(it, catIcon) {
    const prices = it.options.map((o) => Number(o.price));
    const min = Math.min(...prices);
    const multi = it.options.length > 1;
    const fav = !!(S.user && S.favorites.some((x) => Number(x) === Number(it.id)));
    return `<button class="item" onclick="App.item(${it.id})">
      <span class="fav ${fav ? 'on' : ''}" data-fav="${it.id}" onclick="App.toggleFav(event,${it.id})" aria-label="المفضلة">${fav ? '❤️' : '🤍'}</span>
      <div class="thumb">${it.image ? `<img src="${esc(it.image)}" alt="" loading="lazy" decoding="async">` : (catIcon || '🍽️')}</div>
      <div class="body">
        <div class="nm">${esc(it.name)}${it.badge ? `<span class="tag hot">${esc(it.badge)}</span>` : ''}</div>
        ${it.desc ? `<div class="ds">${esc(it.desc)}</div>` : ''}
        <div class="pr">${multi ? 'من ' : ''}${money(min)}</div>
      </div>
      <div class="add">+</div>
    </button>`;
  }

  function renderHome(v) {
    const s = S.settings;
    const popular = [];
    for (const c of S.menu) for (const it of c.items) popular.push({ it, icon: c.icon, cat: c.id });
    const featured = popular.slice(0, 6);
    v.innerHTML = `
      <div class="hero"><div class="glow"></div><div class="in">
        <div class="chip gray" style="background:rgba(255,255,255,.2);color:#fff"><i class="dot"></i>${S.preview ? 'وضع المعاينة — الطلبات متوقفة' : (S.open ? 'مفتوح الآن' : 'مقفول الآن')}</div>
        <h1>${esc(s.restaurant_name)}</h1>
        <p>${esc(s.tagline || '')} — توصيل لحد باب البيت</p>
        <button class="cta" onclick="App.go('menu')">اطلب دلوقتي ←</button>
      </div></div>

      ${(s.notice || S.preview) ? `<div class="notice">${esc(s.notice || 'التطبيق في وضع المعاينة — الطلبات متوقفة مؤقتاً. تقدر تتصفح المنيو والأسعار.')}</div>` : ''}

      <div class="seg">
        <button class="${S.kind === 'delivery' ? 'on' : ''}" onclick="App.setKind('delivery')">🛵 توصيل</button>
        <button class="${S.kind === 'pickup' ? 'on' : ''}" onclick="App.setKind('pickup')">🛍️ استلام من المطعم</button>
      </div>

      ${S.offers.length ? `<div class="sec-head"><h2>العروض</h2></div>
      <div class="offers">${S.offers.map((o, i) => `
        <div class="offer" onclick="App.offerTap(${o.item_id || 'null'})">
          <b>${esc(o.title)}</b><span>${esc(o.subtitle || '')}</span>
          <div class="em">${['🎉', '🍗', '🍕', '🌯'][i % 4]}</div>
        </div>`).join('')}</div>` : ''}

      <div class="sec-head"><h2>الأقسام</h2><a onclick="App.go('menu')">المنيو كامل</a></div>
      <div class="cats">
        ${S.menu.map((c) => `<button class="cat" onclick="App.go('menu',${c.id})">
          <div class="ic">${c.icon || '🍽️'}</div><span>${esc(c.name)}</span></button>`).join('')}
      </div>

      <div class="sec-head"><h2>الأكثر طلباً</h2><a onclick="App.go('menu')">شوف الكل</a></div>
      <div class="items">${featured.map((f) => itemCard(f.it, f.icon)).join('')}</div>

      <div class="card" style="padding:16px;margin:18px 0 10px">
        <div class="between" style="margin-bottom:8px"><b>المطعم</b><span class="chip gray">${S.open ? 'مفتوح' : 'مقفول'}</span></div>
        <div class="small muted" style="line-height:1.7">${esc(s.address || '')}</div>
        <div class="divider"></div>
        <div class="row" style="gap:8px;flex-wrap:wrap">
          <a class="btn sm ghost" href="tel:${esc(s.phone1)}">📞 ${esc(s.phone1)}</a>
          <a class="btn sm ghost" href="tel:${esc(s.phone2)}">📞 ${esc(s.phone2)}</a>
        </div>
        <div class="small muted" style="margin-top:10px">مواعيد العمل: من ${s.open_hour}:00 لحد ${s.close_hour}:00 — التوصيل ${money(s.delivery_fee)} داخل ${s.base_km} كم</div>
      </div>
      <div class="center tiny muted" style="padding:10px 0 20px">مطعم بدر — ${esc(s.restaurant_name_en || 'MR BADR')}</div>
    `;
    paintCartBadge();
  }

  /* ---------- menu ---------- */
  let menuQ = '';
  function renderMenu(v, catId) {
    const active = catId ? Number(catId) : (S.menu[0] && S.menu[0].id);
    const q = menuQ.trim();
    const list = q
      ? S.menu.flatMap((c) => c.items.filter((i) => (i.name + ' ' + (i.desc || '')).includes(q)).map((i) => ({ it: i, icon: c.icon })))
      : null;
    v.innerHTML = `
      <div class="search">
        <svg viewBox="0 0 24 24"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>
        <input id="q" placeholder="دوّر على صنف…" value="${esc(menuQ)}" oninput="App.search(this.value)">
      </div>
      ${q ? `<div class="sec-head"><h2>نتائج البحث</h2><span class="small muted">${list.length} صنف</span></div>
        <div class="items">${list.length ? list.map((x) => itemCard(x.it, x.icon)).join('') : `<div class="empty"><div class="em">🔍</div>مفيش نتائج</div>`}</div>`
        : `<div class="tabs"><div class="scroller">
            ${S.menu.map((c) => `<button class="tab ${c.id === active ? 'on' : ''}" onclick="App.go('menu',${c.id})">${c.icon || ''} ${esc(c.name)}</button>`).join('')}
          </div></div>
          ${S.menu.filter((c) => c.id === active).map((c) => `
            <div class="sec-head"><h2>${c.icon || ''} ${esc(c.name)}</h2><span class="small muted">${c.items.length} صنف</span></div>
            <div class="items">${c.items.map((it) => itemCard(it, c.icon)).join('')}</div>`).join('')}`}
      <div style="height:20px"></div>
    `;
    paintCartBadge();
  }
  let searchT;
  function search(v) {
    menuQ = v;
    clearTimeout(searchT);
    searchT = setTimeout(() => { renderMenu($('#view'), null); const i = $('#q'); if (i) { i.focus(); i.setSelectionRange(i.value.length, i.value.length); } }, 220);
  }

  function findItem(id) {
    for (const c of S.menu) { const it = c.items.find((x) => x.id === Number(id)); if (it) return { it, cat: c }; }
    return null;
  }

  function item(id) {
    const f = findItem(id);
    if (!f) return;
    const { it, cat } = f;
    const multi = it.options.length > 1;
    let sel = it.options[0];
    const body = `
      <div style="display:flex;gap:14px;align-items:center;margin-bottom:14px">
        <div class="thumb" style="width:84px;height:84px;border-radius:18px;font-size:36px">${it.image ? `<img src="${esc(it.image)}" alt="" decoding="async">` : (cat.icon || '🍽️')}</div>
        <div><div style="font-weight:800;font-size:17px">${esc(it.name)}</div>
        ${it.desc ? `<div class="small muted" style="margin-top:3px">${esc(it.desc)}</div>` : ''}</div>
      </div>
      <div class="field"><label>${multi ? 'اختار الحجم' : 'الكمية'}</label>
        ${it.options.map((o, i) => `<div class="opt ${i === 0 ? 'on' : ''}" data-opt="${o.id}" data-price="${o.price}" onclick="App.pickOpt(this)">
          <span>${esc(o.name)}</span><span class="pr">${money(o.price)}</span></div>`).join('')}
      </div>
      <div class="field"><label>ملاحظات (اختياري)</label>
        <input id="item-note" placeholder="مثلاً: بدون مخلل، حار شوية…" maxlength="120">
      </div>
      <div class="between" style="margin:6px 0 4px">
        <b>الكمية</b>
        <div class="stepper">
          <button onclick="App.qty(-1)">−</button><span id="qty">1</span><button onclick="App.qty(1)">+</button>
        </div>
      </div>`;
    const foot = `<button class="btn" id="add-btn" onclick="App.addItem()">أضف للسلة · ${money(it.options[0].price)}</button>`;
    openSheet(it.name, body, foot);
    S.cur = { item: it, opt: it.options[0], qty: 1 };
  }
  function pickOpt(el) {
    $$('.opt', $('#sheet-body')).forEach((o) => o.classList.remove('on'));
    el.classList.add('on');
    S.cur.opt = S.cur.item.options.find((o) => o.id === Number(el.dataset.opt));
    paintAdd();
  }
  function qty(d) {
    S.cur.qty = Math.max(1, Math.min(30, S.cur.qty + d));
    $('#qty').textContent = S.cur.qty;
    paintAdd();
  }
  function paintAdd() {
    const b = $('#add-btn');
    if (b) b.textContent = `أضف للسلة · ${money(S.cur.opt.price * S.cur.qty)}`;
  }
  function addItem() {
    const note = ($('#item-note') || {}).value || '';
    addToCart({
      opt: S.cur.opt.id, itemId: S.cur.item.id, name: S.cur.item.name,
      option: S.cur.item.options.length > 1 ? S.cur.opt.name : '',
      price: Number(S.cur.opt.price), qty: S.cur.qty, note: note.trim(),
    });
    closeSheet();
    paintCartBadge();
  }

  /* ---------- cart page ---------- */
  function renderCart(v) {
    if (!S.cart.length) {
      v.innerHTML = `<div class="empty"><div class="em">🛒</div><b>السلة فاضية</b><p class="small">اختار من المنيو وابدأ طلبك</p>
        <button class="btn" style="max-width:220px;margin:16px auto 0" onclick="App.go('menu')">المنيو</button></div>`;
      paintCartBadge();
      return;
    }
    const sub = cartSubtotal();
    v.innerHTML = `
      <div class="sec-head"><h2>سلة الطلب</h2><button class="small" style="color:var(--bad);font-weight:700" onclick="App.clearCart()">تفريغ</button></div>
      <div class="card" style="padding:4px 14px">
        ${S.cart.map((c) => `<div class="cartline">
          <div class="grow">
            <div class="nm">${esc(c.name)}</div>
            ${c.option ? `<div class="op">${esc(c.option)}</div>` : ''}
            ${c.note ? `<div class="op">📝 ${esc(c.note)}</div>` : ''}
            <button class="rm" onclick="App.removeLine(${c.opt})">حذف</button>
          </div>
          <div style="text-align:left">
            <div class="bold">${money(c.price * c.qty)}</div>
            <div class="stepper" style="margin-top:6px">
              <button onclick="App.lineQty(${c.opt},-1)">−</button><span>${c.qty}</span><button onclick="App.lineQty(${c.opt},1)">+</button>
            </div>
          </div>
        </div>`).join('')}
      </div>
      <div class="seg" style="margin-top:14px">
        <button class="${S.kind === 'delivery' ? 'on' : ''}" onclick="App.setKind('delivery')">🛵 توصيل</button>
        <button class="${S.kind === 'pickup' ? 'on' : ''}" onclick="App.setKind('pickup')">🛍️ استلام</button>
      </div>
      <div class="totals">
        <div><span>الإجمالي الفرعي</span><span>${money(sub)}</span></div>
        <div><span>${S.kind === 'delivery' ? 'التوصيل' : 'استلام من المطعم'}</span><span>${S.kind === 'delivery' ? money(S.settings.delivery_fee) + ' +' : 'مجاناً'}</span></div>
        <div class="grand"><span>الإجمالي التقريبي</span><span>${money(sub + (S.kind === 'delivery' ? S.settings.delivery_fee : 0))}</span></div>
      </div>
      ${S.open ? `<button class="btn" onclick="App.go('checkout')">متابعة الطلب ←</button>`
        : `<div class="notice">${esc(S.settings.notice || 'الطلبات متوقفة مؤقتاً — التطبيق في وضع المعاينة.')}</div>
           <button class="btn" disabled style="opacity:.5">متابعة الطلب ←</button>`}
      <div style="height:16px"></div>`;
    paintCartBadge();
  }
  function lineQty(opt, d) { setQty(opt, d); renderCart($('#view')); }
  function removeLine(opt) { S.cart = S.cart.filter((c) => c.opt !== opt); saveCart(); renderCart($('#view')); }
  function clearCart() { if (confirm('تفريغ السلة؟')) { S.cart = []; saveCart(); renderCart($('#view')); } }
  function setKind(k) { S.kind = k; saveCart(); route(); }

  /* ---------- checkout ---------- */
  function renderCheckout(v) {
    if (!S.open) {
      v.innerHTML = `<div class="empty"><div class="em">🕒</div><b>الطلبات متوقفة مؤقتاً</b>
        <p class="small">${esc(S.settings.notice || 'التطبيق في وضع المعاينة — الطلبات متوقفة لحد ما بيانات المطعم تتأكد.')}</p>
        <button class="btn" style="max-width:220px;margin:16px auto 0" onclick="App.go('menu')">تصفح المنيو</button></div>`;
      paintCartBadge();
      return;
    }
    if (!S.user) {
      v.innerHTML = `<div class="empty"><div class="em">🔐</div><b>سجل دخولك الأول</b>
        <p class="small">عشان نحفظ عنوانك وتقدر تتابع طلبك وتجمع نقاط</p>
        <button class="btn" style="max-width:240px;margin:16px auto 0" onclick="App.goLogin('checkout')">تسجيل الدخول</button></div>`;
      return;
    }
    if (!S.cart.length) { go('cart'); return; }
    const s = S.settings;
    const sub = cartSubtotal();
    const addr = S.addr;
    v.innerHTML = `
      <div class="sec-head"><h2>إتمام الطلب</h2><span class="chip gray">${S.kind === 'delivery' ? 'توصيل' : 'استلام'}</span></div>

      <div class="card" style="padding:14px">
        <div class="field"><label>الاسم</label><input id="co-name" value="${esc(S.user.name || '')}" placeholder="اسمك"></div>
        <div class="field" style="margin-bottom:0"><label>رقم الموبايل</label><input id="co-phone" value="${esc(S.user.phone || '')}" inputmode="tel" placeholder="01xxxxxxxxx"></div>
      </div>

      ${S.kind === 'delivery' ? `
      <div class="sec-head"><h2>عنوان التوصيل</h2><button class="small" style="color:var(--brand);font-weight:700" onclick="App.newAddress()">+ عنوان جديد</button></div>
      <div class="card" style="padding:6px 14px">
        ${S.addresses.length ? S.addresses.map((a) => `
          <div class="opt ${addr && addr.id === a.id ? 'on' : ''}" onclick="App.chooseAddr(${a.id})">
            <div><div style="font-weight:700">${esc(a.label || 'عنوان')}</div><div class="small muted">${esc(a.line)}</div></div>
            <div class="radio"></div>
          </div>`).join('') : `<div class="small muted" style="padding:12px 0">مفيش عناوين محفوظة — ضيف عنوان التوصيل</div>`}
        ${addr && !addr.id ? `<div class="opt on"><div><div style="font-weight:700">${esc(addr.label || 'عنوان جديد')}</div><div class="small muted">${esc(addr.line)}</div></div><div class="radio"></div></div>` : ''}
      </div>` : `
      <div class="notice">الاستلام من المطعم: ${esc(s.address)}</div>`}

      <div class="sec-head"><h2>وقت الطلب</h2></div>
      <div class="card" style="padding:14px">
        <div class="opt on" onclick="App.setWhen('now')"><span>في أقرب وقت (${s.prep_min} دقيقة)</span><div class="radio"></div></div>
        <div class="opt ${S.when === 'later' ? 'on' : ''}" onclick="App.setWhen('later')"><span>محدد وقت</span><div class="radio"></div></div>
        <div id="when-box" class="${S.when === 'later' ? '' : 'hide'}" style="margin-top:8px">
          <input type="time" id="co-time" class="field" style="width:100%;padding:12px;border-radius:13px;border:1px solid var(--line)">
        </div>
      </div>

      <div class="sec-head"><h2>طريقة الدفع</h2></div>
      <div class="card" style="padding:14px">
        <div class="opt ${S.pay !== 'vodafone' ? 'on' : ''}" onclick="App.setPay('cash')"><span>💵 كاش عند الاستلام</span><div class="radio"></div></div>
        <div class="opt ${S.pay === 'vodafone' ? 'on' : ''}" onclick="App.setPay('vodafone')"><span>📱 فودافون كاش</span><div class="radio"></div></div>
        ${S.pay === 'vodafone' ? `<div class="small muted" style="margin-top:6px">حوّل على ${esc(s.vodafone_cash)} وابعت صورة التحويل على واتساب المطعم بعد الطلب.</div>` : ''}
      </div>

      ${s.coupons_enabled ? `
      <div class="sec-head"><h2>كوبون خصم</h2></div>
      <div class="row">
        <input id="co-coupon" placeholder="كود الخصم" value="${esc(S.coupon ? S.coupon.code : '')}" style="flex:1;padding:12px 14px;border-radius:13px;border:1px solid var(--line);background:#fff">
        <button class="btn sm ghost" onclick="App.applyCoupon()">تطبيق</button>
      </div>
      <div id="coupon-msg" class="small" style="margin-top:6px;color:${S.coupon ? 'var(--ok)' : 'var(--muted)'}">${S.coupon ? '✓ خصم ' + money(S.coupon.discount) : ''}</div>
      ` : ''}

      ${(S.user.points > 0 && s.points_enabled) ? `<div class="card" style="padding:14px;margin-top:12px">
        <div class="between"><div><b>نقاطك: ${S.user.points}</b><div class="small muted">استخدم نقاطك في الخصم</div></div>
        <div class="opt ${S.usePoints ? 'on' : ''}" style="margin:0;padding:8px 12px" onclick="App.togglePoints()"><span>${S.usePoints ? 'مستخدمة' : 'استخدام'}</span><div class="radio"></div></div></div>
      </div>` : ''}

      <div class="field" style="margin-top:14px"><label>ملاحظات على الطلب</label>
        <textarea id="co-notes" placeholder="أي تفاصيل تحب تضيفها">${esc(S.notes || '')}</textarea></div>

      <div class="card" style="padding:14px;margin-top:6px" id="quote-box"><div class="skel" style="height:60px"></div></div>

      <button class="btn" id="place-btn" style="margin-top:14px" onclick="App.place()">تأكيد الطلب</button>
      <div class="tiny muted center" style="margin:10px 0 24px">بالضغط على تأكيد الطلب أنت موافق على إن الطلب يتحضر ويوصلك في الوقت المحدد</div>
    `;
    refreshQuote();
    paintCartBadge();
  }

  function chooseAddr(id) {
    const a = S.addresses.find((x) => x.id === id);
    if (a) { S.addr = { id: a.id, line: a.line, lat: a.lat, lon: a.lon, label: a.label }; route(); }
  }
  function setWhen(w) { S.when = w; route(); }
  function setPay(p) { S.pay = p; route(); }
  function togglePoints() { S.usePoints = !S.usePoints; route(); }

  async function applyCoupon() {
    const code = ($('#co-coupon') || {}).value || '';
    if (!code.trim()) return;
    try {
      const r = await api('/coupon', { body: { code, subtotal: cartSubtotal() } });
      if (r.ok) { S.coupon = { code: r.code, discount: r.discount }; toast('تم تطبيق الكود'); }
      else { S.coupon = null; toast(r.msg); }
    } catch (e) { toast(e.message); S.coupon = null; }
    route();
  }

  async function refreshQuote() {
    const box = $('#quote-box');
    if (!box) return;
    const sub = cartSubtotal();
    let q;
    try {
      q = await api('/quote', { body: { kind: S.kind, subtotal: sub, lat: S.addr && S.addr.lat, lon: S.addr && S.addr.lon, coupon: S.coupon && S.coupon.code, use_points: S.usePoints } });
    } catch (e) { box.innerHTML = `<div class="err">${esc(e.message)}</div>`; return; }
    if (q.fee < 0) {
      box.innerHTML = `<div class="err">${esc(q.note)}<br><button class="btn sm ghost" style="margin-top:8px" onclick="App.setKind('pickup')">استلام من المطعم</button></div>`;
      const b = $('#place-btn'); if (b) b.disabled = true;
      return;
    }
    const b = $('#place-btn'); if (b) b.disabled = false;
    box.innerHTML = `
      <div class="totals" style="margin:0">
        <div><span>الإجمالي الفرعي</span><span>${money(q.subtotal)}</span></div>
        ${S.kind === 'delivery' ? `<div><span>التوصيل${q.km != null ? ` (${q.km.toFixed(1)} كم)` : ''}</span><span>${money(q.fee)}</span></div>` : ''}
        ${q.discount ? `<div><span>خصم${q.points_used ? ` (${q.points_used} نقطة)` : ''}</span><span style="color:var(--ok)">− ${money(q.discount)}</span></div>` : ''}
        <div class="grand"><span>الإجمالي</span><span>${money(q.total)}</span></div>
        ${q.earn ? `<div class="tiny muted"><span>هتكسب ${q.earn} نقطة من الطلب</span></div>` : ''}
      </div>`;
    S.lastQuote = q;
  }

  async function place() {
    if (!S.open) return toast(S.settings.notice || 'الطلبات متوقفة مؤقتاً');
    const btn = $('#place-btn');
    btn.disabled = true;
    btn.textContent = 'جاري إرسال الطلب…';
    try {
      if (S.kind === 'delivery' && !S.addr) throw new Error('اختار عنوان التوصيل');
      let scheduled_for = null;
      if (S.when === 'later') {
        const t = ($('#co-time') || {}).value;
        if (!t) throw new Error('اختار وقت الطلب');
        const d = new Date();
        const [h, mi] = t.split(':').map(Number);
        d.setHours(h, mi, 0, 0);
        if (d.getTime() < Date.now()) d.setDate(d.getDate() + 1);
        scheduled_for = d.toISOString();
      }
      const body = {
        kind: S.kind,
        items: S.cart.map((c) => ({ opt: c.opt, qty: c.qty, note: c.note })),
        address_id: S.addr && S.addr.id ? S.addr.id : null,
        address_line: S.addr ? S.addr.line : null,
        lat: S.addr ? S.addr.lat : null, lon: S.addr ? S.addr.lon : null,
        pay_method: S.pay || 'cash',
        coupon: S.coupon ? S.coupon.code : null,
        use_points: S.usePoints,
        scheduled_for,
        notes: ($('#co-notes') || {}).value || '',
        name: ($('#co-name') || {}).value || '',
        phone: ($('#co-phone') || {}).value || '',
      };
      const r = await api('/orders', { body });
      S.cart = []; S.coupon = null; S.usePoints = false; S.notes = '';
      saveCart();
      await refreshMe();
      toast('تم إرسال طلبك ✓');
      go('order', r.id);
    } catch (e) {
      toast(e.message);
      btn.disabled = false;
      btn.textContent = 'تأكيد الطلب';
    }
  }

  /* ---------- address + map ---------- */
  function newAddress() {
    openSheet('عنوان جديد', `
      <div class="field"><label>اسم العنوان</label><input id="ad-label" placeholder="البيت / الشغل / غيرها"></div>
      <div class="field"><label>العنوان بالتفصيل</label><textarea id="ad-line" placeholder="اسم الشارع، رقم العمارة، الدور، علامة مميزة"></textarea></div>
      <div class="map-box" id="map" style="display:none"></div>
      <button class="btn ghost" style="margin-top:10px" onclick="App.useLocation()">📍 استخدم موقعي الحالي على الخريطة</button>
      <div id="geo-msg" class="small muted" style="margin-top:8px"></div>
      <button class="btn" style="margin-top:14px" onclick="App.saveAddress()">حفظ العنوان</button>
      <div style="height:10px"></div>
    `);
  }

  async function useLocation() {
    const msg = $('#geo-msg');
    msg.textContent = 'جاري تحديد موقعك…';
    if (!navigator.geolocation) { msg.textContent = 'المتصفح مش بيدعم تحديد الموقع'; return; }
    navigator.geolocation.getCurrentPosition(async (pos) => {
      const { latitude, longitude } = pos.coords;
      S.pendingGeo = { lat: latitude, lon: longitude };
      msg.textContent = 'تم تحديد الموقع ✓';
      await showMap(latitude, longitude);
      try {
        const r = await api(`/geo?lat=${latitude}&lon=${longitude}`);
        if (r.address) {
          const box = $('#ad-line');
          if (box && !box.value.trim()) box.value = r.short || r.address;
        }
      } catch { }
    }, (err) => {
      msg.textContent = 'مش قادرين نحدد موقعك. اكتب العنوان يدوي، أو فعّل صلاحية الموقع.';
    }, { enableHighAccuracy: true, timeout: 12000, maximumAge: 30000 });
  }

  async function showMap(lat, lon) {
    const box = $('#map');
    if (!box) return;
    box.style.display = 'block';
    await loadLeaflet();
    if (S.map) { try { S.map.remove(); } catch { } }
    const map = L.map(box, { zoomControl: true }).setView([lat, lon], 16);
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '© OpenStreetMap' }).addTo(map);
    const marker = L.marker([lat, lon], { draggable: true }).addTo(map);
    const setPos = (la, lo) => {
      S.pendingGeo = { lat: la, lon: lo };
      marker.setLatLng([la, lo]);
      api(`/geo?lat=${la}&lon=${lo}`).then((r) => {
        const box2 = $('#ad-line');
        if (box2 && r.short) box2.value = r.short;
      }).catch(() => { });
    };
    marker.on('dragend', () => { const p = marker.getLatLng(); setPos(p.lat, p.lng); });
    map.on('click', (e) => setPos(e.latlng.lat, e.latlng.lng));
    S.map = map;
    setTimeout(() => map.invalidateSize(), 200);
  }

  function loadLeaflet() {
    return new Promise((res, rej) => {
      if (window.L) return res();
      if (!document.getElementById('leaflet-css')) {
        const l = document.createElement('link');
        l.id = 'leaflet-css'; l.rel = 'stylesheet';
        l.href = '/vendor/leaflet/leaflet.css';
        document.head.appendChild(l);
      }
      const s = document.createElement('script');
      s.src = '/vendor/leaflet/leaflet.js';
      s.onload = () => res();
      s.onerror = () => rej(new Error('map'));
      document.head.appendChild(s);
    });
  }

  async function saveAddress() {
    const label = ($('#ad-label') || {}).value || 'عنوان';
    const line = ($('#ad-line') || {}).value || '';
    if (line.trim().length < 5) return toast('اكتب العنوان بالتفصيل');
    const g = S.pendingGeo || {};
    try {
      const r = await api('/addresses', { body: { label, line, lat: g.lat, lon: g.lon } });
      await refreshMe();
      const a = S.addresses.find((x) => x.id === r.id);
      if (a) S.addr = { id: a.id, line: a.line, lat: a.lat, lon: a.lon, label: a.label };
      closeSheet();
      toast('تم حفظ العنوان');
      route();
    } catch (e) { toast(e.message); }
  }

  /* ---------- orders ---------- */
  async function renderOrders(v) {
    if (!S.user) {
      v.innerHTML = `<div class="empty"><div class="em">🔐</div><b>سجل دخولك</b>
        <button class="btn" style="max-width:240px;margin:16px auto 0" onclick="App.goLogin('orders')">تسجيل الدخول</button></div>`;
      return;
    }
    v.innerHTML = `<div class="sec-head"><h2>طلباتي</h2></div><div class="skel" style="height:80px;margin-bottom:10px"></div>`;
    let d;
    try { d = await api('/orders'); } catch (e) { v.innerHTML = `<div class="err">${esc(e.message)}</div>`; return; }
    if (!d.orders.length) {
      v.innerHTML = `<div class="empty"><div class="em">🧾</div><b>مفيش طلبات لسه</b><p class="small">أول طلب ليك هيظهر هنا</p>
        <button class="btn" style="max-width:220px;margin:16px auto 0" onclick="App.go('menu')">اطلب دلوقتي</button></div>`;
      return;
    }
    v.innerHTML = `<div class="sec-head"><h2>طلباتي</h2><span class="small muted">${d.orders.length} طلب</span></div>
      <div class="items">${d.orders.map((o) => {
      const st = STATUS[o.status] || STATUS.new;
      return `<button class="item" onclick="App.go('order',${o.id})">
          <div class="thumb" style="font-size:22px">${o.kind === 'pickup' ? '🛍️' : '🛵'}</div>
          <div class="body">
            <div class="nm">${esc(o.code)} <span class="status-pill ${st.c}">${st.t}</span></div>
            <div class="ds">${dt(o.created_at).toLocaleString('ar-EG', { dateStyle: 'medium', timeStyle: 'short' })}</div>
            <div class="pr">${money(o.total)}</div>
          </div>
        </button>`;
    }).join('')}</div>`;
  }

  async function renderOrder(v, id) {
    if (!S.user) { go('login'); return; }
    v.innerHTML = `<div class="skel" style="height:120px"></div>`;
    let d;
    try { d = await api('/orders/' + id); } catch (e) { v.innerHTML = `<div class="err">${esc(e.message)}</div>`; return; }
    const o = d.order, items = d.items, events = d.events;
    const st = STATUS[o.status] || STATUS.new;
    const flow = o.kind === 'pickup' ? FLOW_PICKUP : FLOW_DELIVERY;
    const idx = flow.indexOf(o.status);
    const times = {};
    for (const e of events) times[e.status] = e.created_at;
    const labels = {
      new: 'تم استلام الطلب', confirmed: 'المطعم أكد الطلب', preparing: 'بنحضر طلبك',
      out: 'الطلب في الطريق', ready: 'جاهز للاستلام', done: 'تم التسليم',
    };
    v.innerHTML = `
      <div class="between" style="margin:16px 0 10px">
        <div><div class="small muted">طلب رقم</div><b style="font-size:18px">${esc(o.code)}</b></div>
        <span class="status-pill ${st.c}" style="font-size:13px">${st.t}</span>
      </div>
      ${o.status === 'cancelled' ? `<div class="err">الطلب ملغي.</div>` : `
      <div class="card" style="padding:16px">
        <div class="track">
          ${flow.map((k, i) => {
        const done = idx >= 0 && i < idx, now = i === idx;
        return `<div class="st ${done ? 'done' : ''} ${now ? 'now' : ''}">
              <div class="b">${done ? '✓' : (now ? '•' : '')}</div>
              <div class="t"><b>${labels[k] || k}</b>
              <span>${times[k] ? dt(times[k]).toLocaleTimeString('ar-EG', { hour: '2-digit', minute: '2-digit' }) : (now ? 'دلوقتي' : '')}</span></div>
            </div>`;
      }).join('')}
        </div>
        ${o.status !== 'done' ? `<div class="small muted center">وقت التجهيز المتوقع ${S.settings.prep_min} دقيقة${o.kind === 'delivery' ? ' + التوصيل' : ''}</div>` : ''}
      </div>`}

      <div class="sec-head"><h2>تفاصيل الطلب</h2></div>
      <div class="card" style="padding:6px 14px">
        ${items.map((i) => `<div class="cartline"><div class="grow">
          <div class="nm">${esc(i.name)} ${i.option_name && i.option_name !== 'طلب' && i.option_name !== 'ساندوتش' && i.option_name !== 'بوكس' && i.option_name !== 'وجبة' ? `<span class="small muted">(${esc(i.option_name)})</span>` : ''}</div>
          ${i.note ? `<div class="op">📝 ${esc(i.note)}</div>` : ''}
          <div class="op">${i.qty} × ${money(i.unit_price)}</div></div>
          <div class="bold">${money(i.line_total)}</div></div>`).join('')}
        <div class="totals">
          <div><span>الإجمالي الفرعي</span><span>${money(o.subtotal)}</span></div>
          ${o.fee ? `<div><span>التوصيل${o.distance_km ? ` (${Number(o.distance_km).toFixed(1)} كم)` : ''}</span><span>${money(o.fee)}</span></div>` : ''}
          ${o.discount ? `<div><span>خصم</span><span style="color:var(--ok)">− ${money(o.discount)}</span></div>` : ''}
          <div class="grand"><span>الإجمالي</span><span>${money(o.total)}</span></div>
          <div><span>الدفع</span><span>${o.pay_method === 'vodafone' ? 'فودافون كاش' : 'كاش عند الاستلام'}</span></div>
        </div>
      </div>

      <div class="card" style="padding:14px;margin-top:12px">
        <div class="small muted">${o.kind === 'delivery' ? 'عنوان التوصيل' : 'استلام من المطعم'}</div>
        <div style="font-weight:600;margin-top:3px">${esc(o.kind === 'delivery' ? (o.address_text || '') : S.settings.address)}</div>
        ${o.scheduled_for ? `<div class="small" style="margin-top:6px;color:var(--brand-dark)">⏰ وقت محدد: ${new Date(o.scheduled_for).toLocaleString('ar-EG', { dateStyle: 'short', timeStyle: 'short' })}</div>` : ''}
        ${o.notes ? `<div class="small" style="margin-top:6px">📝 ${esc(o.notes)}</div>` : ''}
        <div class="divider"></div>
        <div class="row" style="gap:8px;flex-wrap:wrap">
          <a class="btn sm ghost" href="tel:${esc(S.settings.phone1)}">📞 كلم المطعم</a>
          <a class="btn sm ghost" href="https://wa.me/${esc(S.settings.whatsapp)}?text=${encodeURIComponent('استفسار عن طلب ' + o.code)}" target="_blank">واتساب</a>
          ${['new', 'confirmed'].includes(o.status) ? `<button class="btn sm danger" onclick="App.cancelOrder(${o.id})">إلغاء الطلب</button>` : ''}
          <button class="btn sm ghost" onclick="App.go('complaints')">شكوى</button>
        </div>
      </div>
      <div style="height:20px"></div>`;
    if (!['done', 'cancelled'].includes(o.status)) {
      S.poll = setInterval(async () => {
        if (S.route !== 'order') return;
        try {
          const nd = await api('/orders/' + id);
          if (nd.order.status !== o.status) { clearInterval(S.poll); route(); }
        } catch { }
      }, 20000);
    }
  }

  async function cancelOrder(id) {
    if (!confirm('تأكيد إلغاء الطلب؟')) return;
    try { await api(`/orders/${id}/cancel`, { body: {} }); toast('تم إلغاء الطلب'); route(); }
    catch (e) { toast(e.message); }
  }

  /* ---------- account ---------- */
  function renderAccount(v) {
    if (!S.user) {
      v.innerHTML = `<div class="empty"><div class="em">👤</div><b>أهلاً بيك في مطعم بدر</b>
        <p class="small">سجل دخولك أو اعمل حساب جديد في ثانية</p>
        <button class="btn" style="max-width:240px;margin:16px auto 8px" onclick="App.goLogin('account')">تسجيل الدخول</button>
        <button class="btn ghost" style="max-width:240px;margin:0 auto" onclick="App.go('login','new')">حساب جديد</button></div>`;
      return;
    }
    v.innerHTML = `
      <div class="card" style="padding:18px;margin-top:16px;display:flex;gap:14px;align-items:center">
        <div style="width:54px;height:54px;border-radius:18px;background:linear-gradient(135deg,#F2621F,#C74A10);display:grid;place-items:center;color:#fff;font-size:22px;font-weight:800">${esc((S.user.name || '؟').slice(0, 1))}</div>
        <div class="grow"><b style="font-size:16px">${esc(S.user.name || '')}</b>
          <div class="small muted">${esc(S.user.phone)}</div></div>
        <button class="iconbtn" onclick="App.go('login','edit')">✎</button>
      </div>

      <div class="grid2" style="margin-top:12px">
        <div class="stat"><b>${S.user.points}</b><span>نقاط الولاء</span></div>
        <div class="stat"><b data-fav-count>${S.favorites.length}</b><span>المفضلة</span></div>
      </div>

      <div class="card" style="padding:4px 14px;margin-top:14px">
        <button class="list-row" style="width:100%;text-align:right" onclick="App.go('orders')"><div class="ic">🧾</div><div class="grow"><b>طلباتي</b><div class="small muted">تابع طلباتك السابقة</div></div><span class="muted">‹</span></button>
        <button class="list-row" style="width:100%;text-align:right" onclick="App.go('favorites')"><div class="ic">❤️</div><div class="grow"><b>المفضلة</b><div class="small muted">الأصناف اللي بتحبها</div></div><span class="muted">‹</span></button>
        <button class="list-row" style="width:100%;text-align:right" onclick="App.addressesSheet()"><div class="ic">📍</div><div class="grow"><b>عناويني</b><div class="small muted">${S.addresses.length} عنوان محفوظ</div></div><span class="muted">‹</span></button>
        <button class="list-row" style="width:100%;text-align:right" onclick="App.go('complaints')"><div class="ic">💬</div><div class="grow"><b>الشكاوى والاقتراحات</b><div class="small muted">كلمنا لو حصل أي مشكلة</div></div><span class="muted">‹</span></button>
        <a class="list-row" style="width:100%;text-align:right" href="tel:${esc(S.settings.phone1)}"><div class="ic">📞</div><div class="grow"><b>اتصل بالمطعم</b><div class="small muted">${esc(S.settings.phone1)}</div></div><span class="muted">‹</span></a>
        ${S.user.role === 'owner' ? `<a class="list-row" style="width:100%;text-align:right" href="/admin"><div class="ic">⚙️</div><div class="grow"><b>لوحة التحكم</b><div class="small muted">إدارة الطلبات والمنيو</div></div><span class="muted">‹</span></a>` : ''}
      </div>
      <button class="btn ghost" style="margin-top:16px" onclick="App.logout()">تسجيل خروج</button>
      <div class="center tiny muted" style="padding:16px 0">مطعم بدر · سمالوط · المنيا</div>`;
  }

  function addressesSheet() {
    openSheet('عناويني', `
      <div class="card" style="padding:4px 14px">
        ${S.addresses.length ? S.addresses.map((a) => `<div class="list-row">
          <div class="ic">📍</div>
          <div class="grow"><b>${esc(a.label || 'عنوان')}</b><div class="small muted">${esc(a.line)}</div></div>
          <button class="close" onclick="App.delAddr(${a.id})">✕</button></div>`).join('') : `<div class="small muted" style="padding:14px 0">مفيش عناوين</div>`}
      </div>
      <button class="btn" style="margin-top:14px" onclick="App.newAddress()">+ إضافة عنوان</button>
      <div style="height:10px"></div>`);
  }
  async function delAddr(id) {
    try { await api(`/addresses/${id}/delete`, { body: {} }); await refreshMe(); addressesSheet(); toast('تم الحذف'); }
    catch (e) { toast(e.message); }
  }

  /* ---------- login ---------- */
  function renderLogin(v, mode) {
    const isNew = mode === 'new';
    const edit = mode === 'edit';
    v.innerHTML = `
      <div style="text-align:center;padding:24px 0 6px">
        <div style="width:74px;height:74px;margin:0 auto 10px;border-radius:24px;overflow:hidden;background:var(--brand)"><img src="/img/icon-192.png?v=2"></div>
        <b style="font-size:19px">${edit ? 'بيانات حسابي' : (isNew ? 'حساب جديد' : 'تسجيل الدخول')}</b>
        <div class="small muted">${edit ? 'عدّل اسمك أو باسوردك' : 'عشان تطلب وتتابع طلبك'}</div>
      </div>
      ${!edit ? `<div class="seg">
        <button class="${!isNew ? 'on' : ''}" onclick="App.go('login')">دخول</button>
        <button class="${isNew ? 'on' : ''}" onclick="App.go('login','new')">حساب جديد</button>
      </div>` : ''}
      <div class="card" style="padding:14px">
        ${isNew || edit ? `<div class="field"><label>الاسم</label><input id="lg-name" value="${esc(edit ? S.user.name : '')}" placeholder="اسمك"></div>` : ''}
        ${!edit ? `<div class="field"><label>رقم الموبايل</label><input id="lg-phone" inputmode="tel" placeholder="01xxxxxxxxx" value="${esc(isNew ? '' : (S.user ? S.user.phone : ''))}"></div>` : ''}
        <div class="field" style="margin-bottom:0"><label>${edit ? 'باسورد جديد (اختياري)' : 'الباسورد'}</label>
          <input id="lg-pass" type="password" placeholder="••••••"></div>
      </div>
      <button class="btn" style="margin-top:14px" onclick="App.submitLogin(${isNew ? 1 : 0},${edit ? 1 : 0})">${edit ? 'حفظ' : (isNew ? 'إنشاء الحساب' : 'دخول')}</button>
      <div id="lg-err"></div>
      <div class="tiny muted center" style="margin-top:14px">بنسجل رقمك عشان المطعم يتواصل معاك في الطلب بس</div>`;
  }

  async function submitLogin(isNew, edit) {
    const err = $('#lg-err');
    err.innerHTML = '';
    try {
      if (edit) {
        const body = { name: ($('#lg-name') || {}).value || '' };
        const p = ($('#lg-pass') || {}).value;
        if (p) body.password = p;
        await api('/me', { body });
        await refreshMe();
        toast('تم الحفظ');
        go('account');
        return;
      }
      const phone = ($('#lg-phone') || {}).value || '';
      const password = ($('#lg-pass') || {}).value || '';
      if (isNew) {
        const name = ($('#lg-name') || {}).value || '';
        await api('/auth/register', { body: { name, phone, password } });
      } else {
        await api('/auth/login', { body: { phone, password } });
      }
      await refreshMe();
      toast('أهلاً بيك 👋');
      const back = sessionStorage.getItem('badr_back');
      sessionStorage.removeItem('badr_back');
      go(back || 'home');
    } catch (e) {
      err.innerHTML = `<div class="err">${esc(e.message)}</div>`;
    }
  }

  async function logout() {
    await api('/auth/logout', { body: {} });
    S.user = null; S.addresses = []; S.favorites = []; S.addr = null;
    toast('تم تسجيل الخروج');
    go('home');
  }

  /* ---------- favorites ---------- */
  function paintFav(id) {
    const on = S.favorites.some((x) => Number(x) === Number(id));
    document.querySelectorAll('[data-fav="' + id + '"]').forEach((el) => {
      el.classList.toggle('on', on);
      el.textContent = on ? '\u2764\ufe0f' : '\ud83e\udd0d';
    });
    document.querySelectorAll('[data-fav-count]').forEach((el) => { el.textContent = S.favorites.length; });
  }

  async function toggleFav(ev, id) {
    if (ev) { ev.stopPropagation(); ev.preventDefault(); }
    const nid = Number(id);
    if (!S.user) { toast('سجل دخول الأول عشان تحفظ في المفضلة'); go('login'); return; }
    const had = S.favorites.some((x) => Number(x) === nid);
    S.favorites = had ? S.favorites.filter((x) => Number(x) !== nid) : S.favorites.concat([nid]);
    paintFav(nid);
    try {
      const r = await api('/favorites', { body: { item_id: nid } });
      const on = !!r.on;
      if (on !== !had) {
        S.favorites = on ? S.favorites.concat([nid]) : S.favorites.filter((x) => Number(x) !== nid);
        paintFav(nid);
      }
      toast(on ? 'اتضاف للمفضلة' : 'اتشال من المفضلة');
      if (location.hash.indexOf('favorites') >= 0) route();
    } catch (e) {
      S.favorites = had ? S.favorites.concat([nid]) : S.favorites.filter((x) => Number(x) !== nid);
      paintFav(nid);
      toast(e.message || 'مش قادر أحفظ المفضلة دلوقتي');
    }
  }


  function renderFavorites(v) {
    if (!S.user) { go('login'); return; }
    const list = [];
    for (const c of S.menu) for (const it of c.items) if (S.favorites.includes(it.id)) list.push({ it, icon: c.icon });
    v.innerHTML = `<div class="sec-head"><h2>المفضلة</h2></div>
      ${list.length ? `<div class="items">${list.map((x) => itemCard(x.it, x.icon)).join('')}</div>`
        : `<div class="empty"><div class="em">❤️</div><b>مفيش أصناف في المفضلة</b><p class="small">دوس على القلب في أي صنف</p></div>`}`;
  }

  /* ---------- complaints ---------- */
  async function renderComplaints(v) {
    if (!S.user) { go('login'); return; }
    v.innerHTML = `<div class="sec-head"><h2>الشكاوى والاقتراحات</h2></div>
      <div class="card" style="padding:14px">
        <div class="field" style="margin:0"><label>اكتب شكوتك أو اقتراحك</label>
          <textarea id="cp-msg" placeholder="قولنا حصل إيه…"></textarea></div>
        <button class="btn sm" style="margin-top:10px" onclick="App.sendComplaint()">إرسال</button>
      </div>
      <div id="cp-list" style="margin-top:14px"><div class="skel" style="height:60px"></div></div>`;
    try {
      const d = await api('/complaints');
      const box = $('#cp-list');
      if (!d.complaints.length) { box.innerHTML = `<div class="small muted center" style="padding:14px">مفيش شكاوى سابقة</div>`; return; }
      box.innerHTML = d.complaints.map((c) => `<div class="card" style="padding:14px;margin-bottom:10px">
        <div class="between"><span class="chip ${c.status === 'answered' ? '' : 'gray'}">${c.status === 'answered' ? 'تم الرد' : 'قيد المراجعة'}</span>
        <span class="tiny muted">${dt(c.created_at).toLocaleDateString('ar-EG')}</span></div>
        <div style="margin-top:8px">${esc(c.message)}</div>
        ${c.reply ? `<div class="okmsg" style="margin:10px 0 0"><b>رد المطعم:</b> ${esc(c.reply)}</div>` : ''}
      </div>`).join('');
    } catch (e) { $('#cp-list').innerHTML = `<div class="err">${esc(e.message)}</div>`; }
  }
  async function sendComplaint() {
    const msg = ($('#cp-msg') || {}).value || '';
    if (msg.trim().length < 5) return toast('اكتب الشكوى بالتفصيل');
    try { await api('/complaints', { body: { message: msg } }); toast('تم الإرسال، هنرد عليك قريب'); renderComplaints($('#view')); }
    catch (e) { toast(e.message); }
  }

  /* ---------- misc handlers ---------- */
  function offerTap(itemId) {
    if (itemId) { const f = findItem(itemId); if (f) return item(f.it.id); }
    go('menu');
  }

  return {
    boot, go, goLogin, route, item, pickOpt, qty, addItem, setKind, search,
    lineQty, removeLine, clearCart, chooseAddr, setWhen, setPay, togglePoints,
    applyCoupon, place, newAddress, useLocation, saveAddress, addressesSheet, delAddr,
    cancelOrder, submitLogin, logout, sendComplaint, offerTap, toggleFav,
    closeSheet, toast,
    _s: S,
  };
})();

document.addEventListener('DOMContentLoaded', () => App.boot());
window.App = App;
