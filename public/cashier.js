/* MR BADR — cashier screen */
const C = (() => {
  const $ = (s, r = document) => r.querySelector(s);
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const money = (n) => `${Math.round(Number(n) || 0)} ج.م`;
  const dt = (s) => new Date(String(s).replace(' ', 'T') + 'Z');
  const hhmm = (s) => dt(s).toLocaleTimeString('ar-EG', { hour: '2-digit', minute: '2-digit' });

  const STATUS = { new: 'جديد', confirmed: 'مؤكد', preparing: 'جاري التجهيز', ready: 'جاهز', out: 'في الطريق', done: 'تم', cancelled: 'ملغي' };
  const NEXT = { new: 'confirmed', confirmed: 'preparing', preparing: 'ready', ready: 'done', out: 'done' };
  const ACTIVE = ['new', 'confirmed', 'preparing', 'ready', 'out'];

  const S = { user: null, tab: 'orders', filter: 'active', menu: null, cart: [], cat: null, sheet: null, shift: null, summary: null, poll: null };

  async function api(path, body, method) {
    const res = await fetch('/api' + path, {
      method: method || (body ? 'POST' : 'GET'),
      headers: body ? { 'content-type': 'application/json' } : {},
      body: body ? JSON.stringify(body) : undefined,
      credentials: 'same-origin',
    });
    let d = {};
    try { d = await res.json(); } catch { }
    if (!res.ok) throw new Error(d.error || 'خطأ');
    return d;
  }
  let tt;
  function toast(m) { const t = $('#toast'); t.textContent = m; t.classList.add('on'); clearTimeout(tt); tt = setTimeout(() => t.classList.remove('on'), 2200); }

  /* ---------- login ---------- */
  function login(msg) {
    $('#app').innerHTML = `<div class="login"><div class="card">
      <h2>كاشير مطعم بدر</h2>
      <div class="tiny muted" style="margin-bottom:14px">سجل دخول بحساب الكاشير اللي عمله صاحب المطعم</div>
      ${msg ? `<div class="tiny" style="color:var(--bad);margin-bottom:10px">${esc(msg)}</div>` : ''}
      <div style="display:grid;gap:10px">
        <input id="lg-phone" inputmode="tel" placeholder="رقم الموبايل" autocomplete="username">
        <input id="lg-pass" type="password" placeholder="الباسورد" autocomplete="current-password">
        <button class="btn wide" id="lg-btn">دخول</button>
      </div></div></div>`;
    const go = async () => {
      const phone = $('#lg-phone').value.trim();
      const password = $('#lg-pass').value;
      if (!phone || !password) return toast('اكتب الرقم والباسورد');
      $('#lg-btn').disabled = true;
      try {
        await api('/auth/login', { phone, password });
        await boot();
      } catch (e) { toast(e.message); $('#lg-btn').disabled = false; }
    };
    $('#lg-btn').onclick = go;
    $('#lg-pass').onkeydown = (e) => { if (e.key === 'Enter') go(); };
  }

  /* ---------- shell ---------- */
  function shell(inner) {
    const open = S.shift ? `<span class="pill on">وردية مفتوحة من ${hhmm(S.shift.opened_at)}</span>` : `<span class="pill">مفيش وردية</span>`;
    $('#app').innerHTML = `
      <div class="ch"><div class="in">
        <div class="logo"><img src="/img/icon-192.png" alt=""></div>
        <div class="grow"><b>كاشير مطعم بدر</b><div class="sub">${esc(S.user ? S.user.name : '')}</div></div>
        ${open}
        <button class="btn sm ghost" onclick="C.logout()">خروج</button>
      </div>
      <div class="tabs">
        ${[['orders', 'الطلبات'], ['new', 'طلب جديد'], ['shift', 'الوردية']].map(([k, l]) => `<button class="${S.tab === k ? 'on' : ''}" onclick="C.tab('${k}')">${l}</button>`).join('')}
      </div></div>
      <div class="wrap">${inner}</div>`;
  }

  async function boot() {
    try {
      const d = await api('/me');
      if (!d.user) return login();
      if (d.user.role !== 'cashier' && d.user.role !== 'owner') return login('الحساب ده مش حساب كاشير');
      S.user = d.user;
      try { const sh = await api('/shift'); S.shift = sh.shift; S.summary = sh.summary; } catch { }
      render();
    } catch (e) { login(e.message); }
  }

  function logout() { api('/auth/logout', {}).then(() => location.reload()).catch(() => location.reload()); }
  function tab(t) { S.tab = t; render(); }

  function render() {
    if (S.poll) { clearInterval(S.poll); S.poll = null; }
    if (S.tab === 'orders') return renderOrders();
    if (S.tab === 'new') return renderNew();
    if (S.tab === 'shift') return renderShift();
  }

  /* ---------- orders ---------- */
  async function renderOrders() {
    let d = { orders: [] };
    try { d = await api('/admin/orders'); } catch (e) { toast(e.message); }
    const all = d.orders || [];
    const list = S.filter === 'active' ? all.filter((o) => ACTIVE.includes(o.status)) : all;
    shell(`
      <div class="row" style="margin:12px 0 4px">
        ${[['active', 'الشغالين'], ['all', 'الكل']].map(([k, l]) => `<button class="btn sm ${S.filter === k ? '' : 'ghost'}" onclick="C.filter('${k}')">${l}</button>`).join('')}
        <div class="grow"></div>
        <button class="btn sm ghost" onclick="C.render()">تحديث</button>
      </div>
      ${list.length ? list.map((o) => `<div class="ord" onclick="C.openOrder(${o.id})">
        <div class="grow">
          <div class="code">${esc(o.code)} <span class="st ${o.status}">${STATUS[o.status] || o.status}</span></div>
          <div class="meta">${esc(o.customer_name || 'بدون اسم')} · ${o.kind === 'pickup' ? 'استلام' : 'توصيل'} · ${hhmm(o.created_at)}</div>
        </div>
        <div class="amt">${money(o.total)}</div>
      </div>`).join('') : `<div class="card center muted">مفيش طلبات هنا</div>`}
    `);
    S.poll = setInterval(() => { if (S.tab === 'orders') renderOrders(); }, 20000);
  }
  function filter(f) { S.filter = f; renderOrders(); }

  async function openOrder(id) {
    let d;
    try { d = await api('/admin/orders/' + id); } catch (e) { return toast(e.message); }
    const o = d.order, items = d.items || [], refunds = d.refunds || [];
    const next = NEXT[o.status];
    const refunded = refunds.reduce((s, r) => s + Number(r.amount || 0), 0);
    sheet(`<div class="head"><b>${esc(o.code)}</b><span class="st ${o.status}">${STATUS[o.status] || o.status}</span><div class="grow"></div><button class="close" onclick="C.closeSheet()">✕</button></div>
      <div class="body">
        <div class="card">
          <div class="line"><span>العميل</span><b>${esc(o.customer_name || '—')}</b></div>
          <div class="line"><span>الموبايل</span><b>${esc(o.customer_phone || '—')}</b></div>
          <div class="line"><span>النوع</span><b>${o.kind === 'pickup' ? 'استلام من المطعم' : 'توصيل'}</b></div>
          ${o.address_text ? `<div class="line"><span>العنوان</span><b style="text-align:left">${esc(o.address_text)}</b></div>` : ''}
          ${o.notes ? `<div class="line"><span>ملاحظات</span><b style="text-align:left">${esc(o.notes)}</b></div>` : ''}
          <div class="line"><span>الدفع</span><b>${o.pay_method === 'vodafone' ? 'فودافون كاش' : 'كاش عند الاستلام'}</b></div>
          <div class="line"><span>الوقت</span><b>${hhmm(o.created_at)}</b></div>
        </div>
        <div class="card">
          <h3>الأصناف</h3>
          ${items.map((i) => `<div class="line"><span>${i.qty} × ${esc(i.name)} ${i.option_name ? '· ' + esc(i.option_name) : ''}${i.note ? `<div class="tiny muted">${esc(i.note)}</div>` : ''}</span><b>${money(i.line_total)}</b></div>`).join('')}
          <div class="line"><span>الحساب</span><b>${money(o.subtotal)}</b></div>
          ${Number(o.fee) ? `<div class="line"><span>التوصيل</span><b>${money(o.fee)}</b></div>` : ''}
          ${Number(o.discount) ? `<div class="line"><span>خصم</span><b>-${money(o.discount)}</b></div>` : ''}
          <div class="tot"><span>الإجمالي</span><span>${money(o.total)}</span></div>
          ${refunded ? `<div class="line" style="color:var(--bad)"><span>مرتجع</span><b>-${money(refunded)}</b></div>` : ''}
        </div>
        <div class="row" style="margin:12px 0;flex-wrap:wrap">
          ${next ? `<button class="btn ok" onclick="C.setStatus(${o.id},'${next}')">${STATUS[next]}</button>` : ''}
          <button class="btn ghost" onclick="C.print(${o.id})">طباعة تكت</button>
          ${!['done', 'cancelled'].includes(o.status) ? `<button class="btn ghost" onclick="C.setStatus(${o.id},'cancelled')">إلغاء</button>` : ''}
        </div>
        ${!['cancelled'].includes(o.status) ? `<div class="card">
          <h3>استرجاع مبلغ</h3>
          <div class="row"><input id="rf-amt" inputmode="decimal" placeholder="المبلغ" style="max-width:130px">
          <input id="rf-why" placeholder="السبب (اختياري)"><button class="btn sm bad" onclick="C.refund(${o.id})">تسجيل</button></div>
          <div class="tiny muted" style="margin-top:8px">الاسترجاع بيتسجل في الوردية كاش خارج من الدرج.</div>
        </div>` : ''}
        ${refunds.length ? `<div class="card"><h3>المرتجعات</h3>${refunds.map((r) => `<div class="line"><span>${hhmm(r.created_at)} ${esc(r.reason || '')}</span><b>-${money(r.amount)}</b></div>`).join('')}</div>` : ''}
      </div>`);
  }

  async function setStatus(id, status) {
    if (status === 'cancelled' && !confirm('إلغاء الطلب؟')) return;
    try { await api(`/admin/orders/${id}/status`, { status }); toast('تم التحديث'); closeSheet(); renderOrders(); }
    catch (e) { toast(e.message); }
  }

  async function refund(id) {
    const amount = Number($('#rf-amt').value);
    if (!amount || amount <= 0) return toast('اكتب المبلغ');
    if (!confirm(`تسجيل استرجاع ${money(amount)}؟`)) return;
    try { await api(`/admin/orders/${id}/refund`, { amount, reason: $('#rf-why').value }); toast('تم تسجيل الاسترجاع'); closeSheet(); renderOrders(); }
    catch (e) { toast(e.message); }
  }

  async function print(id) {
    let d;
    try { d = await api('/admin/orders/' + id); } catch (e) { return toast(e.message); }
    const o = d.order, items = d.items || [];
    $('#print-area').innerHTML = `<div class="ticket">
      <h1>مطعم بدر</h1>
      <div class="sub">${esc(o.code)} · ${o.kind === 'pickup' ? 'استلام' : 'توصيل'}</div>
      <div class="ln"><span>${hhmm(o.created_at)}</span><span>${esc(o.customer_name || '')}</span></div>
      ${o.customer_phone ? `<div class="ln"><span>${esc(o.customer_phone)}</span><span></span></div>` : ''}
      <hr>
      ${items.map((i) => `<div class="ln"><span>${i.qty} × ${esc(i.name)}${i.option_name ? ' / ' + esc(i.option_name) : ''}</span><span>${money(i.line_total)}</span></div>
        ${i.note ? `<div style="font-size:11px">↳ ${esc(i.note)}</div>` : ''}`).join('')}
      <hr>
      ${Number(o.fee) ? `<div class="ln"><span>توصيل</span><span>${money(o.fee)}</span></div>` : ''}
      ${Number(o.discount) ? `<div class="ln"><span>خصم</span><span>-${money(o.discount)}</span></div>` : ''}
      <div class="tt"><span>الإجمالي</span><span>${money(o.total)}</span></div>
      ${o.address_text ? `<div style="margin-top:6px;font-size:11.5px">${esc(o.address_text)}</div>` : ''}
      ${o.notes ? `<div style="margin-top:4px;font-size:11.5px">ملاحظات: ${esc(o.notes)}</div>` : ''}
      <div class="ft">شكراً لطلبك · 01023997199</div>
    </div>`;
    window.print();
  }

  /* ---------- new order ---------- */
  async function renderNew() {
    if (!S.menu) {
      try { S.menu = await api('/menu'); } catch (e) { toast(e.message); S.menu = { menu: [] }; }
    }
    const cats = S.menu.menu || [];
    if (!S.cat && cats.length) S.cat = cats[0].id;
    const cat = cats.find((c) => c.id === S.cat) || cats[0] || { items: [] };
    const total = S.cart.reduce((s, l) => s + l.price * l.qty, 0);
    shell(`
      <div class="card" style="margin-top:12px">
        <div class="cats">${cats.map((c) => `<button class="${c.id === S.cat ? 'on' : ''}" onclick="C.pickCat(${c.id})">${esc(c.icon || '')} ${esc(c.name)}</button>`).join('')}</div>
        ${(cat.items || []).map((it) => `<div class="mi" onclick="C.pickItem(${it.id})">
          <div class="grow"><div class="nm">${esc(it.name)}</div><div class="tiny muted">${it.options && it.options.length ? 'من ' + money(it.options[0].price) : ''}</div></div>
          <button class="btn sm">+</button></div>`).join('')}
      </div>
      ${S.cart.length ? `<div class="card"><h3>الطلب</h3>
        ${S.cart.map((l, i) => `<div class="line"><span>${esc(l.name)} ${l.option ? '· ' + esc(l.option) : ''}
          <div class="tiny muted" style="margin-top:4px">${money(l.price)} للواحد</div></span>
          <span class="qty"><button onclick="C.qty(${i},-1)">−</button><b>${l.qty}</b><button onclick="C.qty(${i},1)">+</button></span></div>`).join('')}
        <div class="tot"><span>الإجمالي</span><span>${money(total)}</span></div></div>` : ''}
      <div class="cartbar">
        <div class="grow"><b>${money(total)}</b><div class="tiny muted">${S.cart.length} صنف</div></div>
        <button class="btn" ${S.cart.length ? '' : 'disabled'} onclick="C.checkout()">إتمام الطلب</button>
      </div>`);
  }
  function pickCat(id) { S.cat = id; renderNew(); }
  function pickItem(id) {
    const cats = S.menu.menu || [];
    let it = null;
    for (const c of cats) { const f = (c.items || []).find((x) => x.id === id); if (f) it = f; }
    if (!it) return;
    const opts = it.options || [];
    if (!opts.length) return addLine(it, null);
    sheet(`<div class="head"><b>${esc(it.name)}</b><div class="grow"></div><button class="close" onclick="C.closeSheet()">✕</button></div>
      <div class="body">${opts.map((o) => `<button class="opt" onclick="C.chooseOpt(${it.id},${o.id})"><span>${esc(o.name)}</span><span>${money(o.price)}</span></button>`).join('')}</div>`);
  }
  function chooseOpt(itemId, optId) {
    const cats = S.menu.menu || [];
    let it = null;
    for (const c of cats) { const f = (c.items || []).find((x) => x.id === itemId); if (f) it = f; }
    const o = (it.options || []).find((x) => x.id === optId);
    addLine(it, o);
  }
  function addLine(it, o) {
    S.cart.push({ item_id: it.id, name: it.name, opt: o ? o.id : (it.options && it.options[0] ? it.options[0].id : null), option: o ? o.name : (it.options && it.options[0] ? it.options[0].name : ''), price: o ? o.price : (it.options[0] ? it.options[0].price : 0), qty: 1 });
    closeSheet(); renderNew();
  }
  function qty(i, d) { S.cart[i].qty += d; if (S.cart[i].qty <= 0) S.cart.splice(i, 1); renderNew(); }

  function checkout() {
    sheet(`<div class="head"><b>إتمام الطلب</b><div class="grow"></div><button class="close" onclick="C.closeSheet()">✕</button></div>
      <div class="body">
        <div style="display:grid;gap:10px">
          <input id="co-name" placeholder="اسم العميل">
          <input id="co-phone" inputmode="tel" placeholder="موبايل العميل">
          <select id="co-kind"><option value="pickup">استلام من المطعم</option><option value="delivery">توصيل</option></select>
          <input id="co-addr" placeholder="العنوان (لو توصيل)">
          <select id="co-pay"><option value="cash">كاش</option><option value="vodafone">فودافون كاش</option></select>
          <input id="co-notes" placeholder="ملاحظات">
          <button class="btn wide" onclick="C.submitOrder()">تأكيد الطلب</button>
        </div>
      </div>`);
  }

  async function submitOrder() {
    if (!S.cart.length) return toast('الطلب فاضي');
    const kind = $('#co-kind').value;
    const body = {
      items: S.cart.map((l) => ({ opt: l.opt, qty: l.qty })),
      kind,
      pay_method: $('#co-pay').value,
      name: $('#co-name').value.trim(),
      phone: $('#co-phone').value.trim(),
      notes: $('#co-notes').value.trim(),
    };
    if (kind === 'delivery') {
      const a = $('#co-addr').value.trim();
      if (!a) return toast('اكتب عنوان التوصيل');
      body.address_line = a;
    }
    try {
      const r = await api('/admin/orders', body);
      S.cart = []; closeSheet(); toast('تم إنشاء الطلب ' + r.code);
      S.tab = 'orders'; render();
    } catch (e) { toast(e.message); }
  }

  /* ---------- shift ---------- */
  async function renderShift() {
    let d = { shift: null, summary: null };
    try { d = await api('/shift'); } catch (e) { toast(e.message); }
    S.shift = d.shift; S.summary = d.summary;
    const s = d.summary;
    shell(`<div class="card" style="margin-top:12px">
      <h3>${d.shift ? 'وردية مفتوحة' : 'مفيش وردية مفتوحة'}</h3>
      ${d.shift ? `<div class="tiny muted">بدأت ${dt(d.shift.opened_at).toLocaleString('ar-EG', { dateStyle: 'short', timeStyle: 'short' })}</div>
        ${s ? `<div style="margin-top:10px">
          <div class="line"><span>عدد الطلبات</span><b>${s.orders}</b></div>
          <div class="line"><span>طلبات لسه شغالة</span><b>${s.active}</b></div>
          <div class="line"><span>ملغية</span><b>${s.cancelled}</b></div>
          <div class="line"><span>إجمالي المسلَّم</span><b>${money(s.done_total)}</b></div>
          <div class="line"><span>فودافون كاش</span><b>${money(s.wallet_total)}</b></div>
          <div class="line"><span>مرتجعات</span><b>-${money(s.refunds_total)}</b></div>
          <div class="tot"><span>كاش في الدرج</span><span>${money(s.cash_total)}</span></div>
        </div>
        <button class="btn wide bad" style="margin-top:14px" onclick="C.closeShift()">إغلاق الوردية</button>` : ''}`
      : `<button class="btn wide" style="margin-top:10px" onclick="C.openShift()">فتح وردية</button>`}
    </div>
    <div class="card tiny muted">الوردية بتجمع كل الطلبات من وقت فتحها، والمرتجعات اللي اتسجلت فيها.</div>`);
  }
  async function openShift() { try { await api('/shift/open', {}); toast('تم فتح الوردية'); render(); } catch (e) { toast(e.message); } }
  async function closeShift() {
    if (!confirm('إغلاق الوردية وتسجيل الأرقام؟')) return;
    try { const r = await api('/shift/close', {}); toast('اتقفلت · كاش ' + money(r.summary.cash_total)); render(); } catch (e) { toast(e.message); }
  }

  /* ---------- sheet ---------- */
  function sheet(html) {
    let sc = $('#scrim'), sh = $('#sheet');
    if (!sc) {
      sc = document.createElement('div'); sc.id = 'scrim'; sc.className = 'scrim'; sc.onclick = closeSheet; document.body.appendChild(sc);
      sh = document.createElement('div'); sh.id = 'sheet'; sh.className = 'sheet'; document.body.appendChild(sh);
    }
    sh.innerHTML = html;
    requestAnimationFrame(() => { sc.classList.add('on'); sh.classList.add('on'); });
  }
  function closeSheet() {
    const sc = $('#scrim'), sh = $('#sheet');
    if (sc) sc.classList.remove('on');
    if (sh) sh.classList.remove('on');
  }

  document.addEventListener('DOMContentLoaded', boot);
  return { tab, render, filter, openOrder, setStatus, refund, print, pickCat, pickItem, chooseOpt, qty, checkout, submitOrder, openShift, closeShift, closeSheet, logout };
})();
