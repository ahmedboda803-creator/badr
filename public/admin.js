/* MR BADR — admin panel */
const A = (() => {
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const money = (n) => `${Math.round(Number(n) || 0)} ج.م`;
  const dt = (s) => new Date(String(s).replace(' ', 'T') + 'Z');

  const STATUS = {
    new: 'جديد', confirmed: 'مؤكد', preparing: 'جاري التجهيز', ready: 'جاهز',
    out: 'في الطريق', done: 'تم التسليم', cancelled: 'ملغي',
  };
  const NEXT = { new: 'confirmed', confirmed: 'preparing', preparing: 'out', out: 'done' };
  const NEXT_PICKUP = { new: 'confirmed', confirmed: 'preparing', preparing: 'ready', ready: 'done' };

  const S = { user: null, tab: 'orders', filter: 'active', cache: {}, settings: {} };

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

  /* ---------- shell ---------- */
  function shell(inner) {
    $('#app').innerHTML = `
      <div class="abar"><div class="in">
        <div style="width:34px;height:34px;border-radius:11px;overflow:hidden;background:var(--brand)"><img src="/img/icon-192.png" style="width:100%;height:100%;object-fit:cover"></div>
        <div class="grow"><b>لوحة تحكم مطعم بدر</b><div class="sub">${esc(S.user ? S.user.name + ' · ' + S.user.phone : '')}</div></div>
        <button class="btn sm ghost" style="background:rgba(255,255,255,.12);color:#fff;border:0" onclick="A.logout()">خروج</button>
      </div></div>
      <div class="atabs"><div class="in">
        ${[['orders', 'الطلبات'], ['menu', 'المنيو'], ['offers', 'العروض'], ['coupons', 'الكوبونات'], ['customers', 'العملاء'], ['complaints', 'الشكاوى'], ['cashiers', 'الكاشير'], ['settings', 'الإعدادات']]
        .map(([k, l]) => `<button class="${S.tab === k ? 'on' : ''}" onclick="A.tab('${k}')">${l}</button>`).join('')}
      </div></div>
      <main>${inner}</main>`;
  }

  /* ---------- boot ---------- */
  async function boot() {
    try {
      const d = await api('/me');
      if (!d.user || d.user.role !== 'owner') return login();
      S.user = d.user;
      S.settings = (await api('/admin/settings')).settings || {};
      render();
    } catch { login(); }
  }

  function login() {
    $('#app').innerHTML = `<div class="loginbox">
      <div class="center" style="margin-bottom:16px">
        <div style="width:66px;height:66px;margin:0 auto 8px;border-radius:20px;overflow:hidden;background:var(--brand)"><img src="/img/icon-192.png"></div>
        <b style="font-size:17px">لوحة تحكم المطعم</b>
      </div>
      <div class="field"><label>رقم الموبايل</label><input id="lg-phone" inputmode="tel" placeholder="01xxxxxxxxx"></div>
      <div class="field"><label>الباسورد</label><input id="lg-pass" type="password"></div>
      <button class="btn" onclick="A.doLogin()">دخول</button>
      <div id="lg-err"></div>
      <div class="tiny muted center" style="margin-top:12px"><a href="/">← رجوع للموقع</a></div>
    </div>`;
  }
  async function doLogin() {
    try {
      await api('/auth/login', { phone: $('#lg-phone').value, password: $('#lg-pass').value });
      const d = await api('/me');
      if (!d.user || d.user.role !== 'owner') { $('#lg-err').innerHTML = `<div class="err">الحساب ده مش حساب إدارة</div>`; return; }
      S.user = d.user;
      boot();
    } catch (e) { $('#lg-err').innerHTML = `<div class="err">${esc(e.message)}</div>`; }
  }
  async function logout() { await api('/auth/logout', {}); location.reload(); }

  function tab(t) { S.tab = t; render(); }

  function render() {
    if (S.tab === 'orders') return renderOrders();
    if (S.tab === 'menu') return renderMenu();
    if (S.tab === 'offers') return renderOffers();
    if (S.tab === 'coupons') return renderCoupons();
    if (S.tab === 'customers') return renderCustomers();
    if (S.tab === 'complaints') return renderComplaints();
    if (S.tab === 'cashiers') return renderCashiers();
    if (S.tab === 'settings') return renderSettings();
  }

  /* ---------- orders ---------- */
  async function renderOrders() {
    shell(`<div class="skel" style="height:90px"></div>`);
    let st, list;
    try {
      st = await api('/admin/stats');
      const q = S.filter === 'active' ? '' : `?status=${S.filter}`;
      list = (await api('/admin/orders' + q)).orders;
      if (S.filter === 'active') list = list.filter((o) => ['new', 'confirmed', 'preparing', 'ready', 'out'].includes(o.status));
    } catch (e) { shell(`<div class="err">${esc(e.message)}</div>`); return; }
    shell(`
      <div class="grid4" style="margin-bottom:14px">
        <div class="stat"><b>${st.today_count}</b><span>طلبات النهاردة</span></div>
        <div class="stat"><b>${money(st.today_total)}</b><span>إيراد النهاردة</span></div>
        <div class="stat"><b>${st.active}</b><span>طلبات شغالة</span></div>
        <div class="stat"><b>${st.complaints}</b><span>شكاوى جديدة</span></div>
      </div>
      <div class="filters">
        ${[['active', 'الشغالة'], ['new', 'جديد'], ['preparing', 'تجهيز'], ['out', 'في الطريق'], ['done', 'تم'], ['cancelled', 'ملغي'], ['', 'الكل']]
        .map(([k, l]) => `<button class="tab ${S.filter === k ? 'on' : ''}" onclick="A.filter('${k}')">${l}</button>`).join('')}
      </div>
      <div id="olist">${list.length ? list.map(orderCard).join('') : `<div class="empty"><div class="em">🧾</div>مفيش طلبات هنا</div>`}</div>
      <div class="tiny muted center" style="padding:14px">بيتحدث تلقائي كل 30 ثانية · <a onclick="A.render()">تحديث الآن</a></div>
    `);
    clearInterval(S.poll);
    S.poll = setInterval(() => { if (S.tab === 'orders') renderOrders(); }, 30000);
  }

  function filter(f) { S.filter = f; renderOrders(); }

  function orderCard(o) {
    const next = (o.kind === 'pickup' ? NEXT_PICKUP : NEXT)[o.status];
    return `<div class="ocard ${o.status === 'new' ? 'new' : ''}">
      <div class="ohead">
        <div><span class="ocode">${esc(o.code)}</span> <span class="status-pill st-${o.status}">${STATUS[o.status] || o.status}</span>
          <div class="ometa">${dt(o.created_at).toLocaleString('ar-EG', { dateStyle: 'short', timeStyle: 'short' })} · ${o.kind === 'pickup' ? 'استلام' : 'توصيل'}</div>
        </div>
        <div style="text-align:left"><b style="font-size:16px">${money(o.total)}</b>
          <div class="ometa">${o.pay_method === 'vodafone' ? 'فودافون كاش' : 'كاش'}</div></div>
      </div>
      <div style="margin:8px 0 4px;font-size:13px">
        <b>${esc(o.customer_name || '')}</b> · <a href="tel:${esc(o.customer_phone)}" style="color:var(--brand)">${esc(o.customer_phone || '')}</a>
        ${o.kind === 'delivery' ? `<div class="ometa">📍 ${esc(o.address_text || '')}${o.distance_km ? ' · ' + Number(o.distance_km).toFixed(1) + ' كم' : ''}</div>` : ''}
        ${o.scheduled_for ? `<div class="ometa">⏰ ${dt(o.scheduled_for).toLocaleString('ar-EG', { dateStyle: 'short', timeStyle: 'short' })}</div>` : ''}
        ${o.notes ? `<div class="ometa">📝 ${esc(o.notes)}</div>` : ''}
      </div>
      <div id="items-${o.id}"><div class="ometa">…</div></div>
      <div class="acts">
        ${next ? `<button class="btn" onclick="A.setStatus(${o.id},'${next}')">${STATUS[next]} ←</button>` : ''}
        ${o.status !== 'cancelled' && o.status !== 'done' ? `<button class="btn ghost" onclick="A.setStatus(${o.id},'cancelled')">إلغاء</button>` : ''}
        ${o.status === 'done' ? `<span class="mini on">تم التسليم</span>` : ''}
        <button class="btn ghost" onclick="A.loadItems(${o.id})">الأصناف</button>
      </div>
    </div>`;
  }

  async function loadItems(id) {
    try {
      const d = await api('/admin/orders/' + id);
      $('#items-' + id).innerHTML = d.items.map((i) =>
        `<div class="oline"><span>${esc(i.name)}${i.option_name && !['طلب', 'ساندوتش', 'بوكس', 'وجبة'].includes(i.option_name) ? ' (' + esc(i.option_name) + ')' : ''} × ${i.qty}${i.note ? ' — ' + esc(i.note) : ''}</span><span>${money(i.line_total)}</span></div>`
      ).join('');
    } catch (e) { toast(e.message); }
  }

  async function setStatus(id, status) {
    try { await api(`/admin/orders/${id}/status`, { status }); toast('تم التحديث'); renderOrders(); }
    catch (e) { toast(e.message); }
  }

  /* ---------- menu ---------- */
  async function renderMenu() {
    shell(`<div class="skel" style="height:90px"></div>`);
    let d;
    try { d = await api('/admin/menu'); } catch (e) { shell(`<div class="err">${esc(e.message)}</div>`); return; }
    S.menuData = d;
    const byCat = {};
    for (const it of d.items) (byCat[it.cat_id] = byCat[it.cat_id] || []).push(it);
    const optsByItem = {};
    for (const o of d.options) (optsByItem[o.item_id] = optsByItem[o.item_id] || []).push(o);

    shell(`
      <div class="sect">
        <div class="between"><h3>إضافة قسم</h3></div>
        <div class="row" style="gap:8px;margin-top:8px">
          <input id="cat-name" placeholder="اسم القسم" style="flex:1;padding:10px 12px;border-radius:11px;border:1px solid var(--line)">
          <input id="cat-icon" placeholder="🍕" style="width:64px;padding:10px;border-radius:11px;border:1px solid var(--line);text-align:center">
          <button class="btn sm" onclick="A.addCat()">إضافة</button>
        </div>
      </div>
      ${d.categories.map((c) => `
        <div class="sect">
          <div class="between"><h3>${c.icon || ''} ${esc(c.name)} <span class="mini ${c.active ? 'on' : 'off'}">${c.active ? 'ظاهر' : 'مخفي'}</span></h3>
            <button class="btn sm ghost" onclick="A.newItem(${c.id})">+ صنف</button></div>
          <table class="tbl">
            <thead><tr><th>الصنف</th><th>الأسعار</th><th>الحالة</th><th></th></tr></thead>
            <tbody>
            ${(byCat[c.id] || []).map((it) => {
      const opts = optsByItem[it.id] || [];
      return `<tr>
                <td><input type="text" value="${esc(it.name)}" onchange="A.saveItem(${it.id},'name',this.value)"></td>
                <td>${opts.map((o) => `<span class="mini" style="margin:1px">${esc(o.name)} ${o.price}</span>`).join('')}
                  <button class="mini" onclick="A.editPrices(${it.id})">✎</button></td>
                <td><span class="mini ${it.active ? 'on' : 'off'}" onclick="A.toggleItem(${it.id})">${it.active ? 'ظاهر' : 'مخفي'}</span></td>
                <td><button class="mini off" onclick="A.delItem(${it.id})">حذف</button></td>
              </tr>`;
    }).join('') || `<tr><td colspan="4" class="ometa">مفيش أصناف</td></tr>`}
            </tbody>
          </table>
        </div>`).join('')}
    `);
  }

  async function addCat() {
    const name = $('#cat-name').value.trim();
    if (!name) return toast('اكتب اسم القسم');
    await api('/admin/categories', { name, icon: $('#cat-icon').value || '🍽️', sort: 99 });
    toast('تم'); renderMenu();
  }
  async function toggleItem(id) { await api(`/admin/items/${id}/toggle`, {}); renderMenu(); }
  async function delItem(id) { if (!confirm('حذف الصنف نهائي؟')) return; await api(`/admin/items/${id}/delete`, {}); renderMenu(); }
  async function saveItem(id, field, value) {
    const it = S.menuData.items.find((x) => x.id === id);
    const opts = S.menuData.options.filter((o) => o.item_id === id).map((o) => ({ name: o.name, price: o.price }));
    await api('/admin/items/' + id, {
      cat_id: it.cat_id, name: field === 'name' ? value : it.name, desc: it.desc,
      image: it.image, badge: it.badge, active: !!it.active, sort: it.sort, options: opts,
    });
    toast('تم الحفظ');
  }

  function editPrices(id) {
    const it = S.menuData.items.find((x) => x.id === id);
    const opts = S.menuData.options.filter((o) => o.item_id === id);
    const rows = opts.map((o, i) => `<div class="row" style="gap:8px;margin-bottom:8px">
      <input id="po-${i}-n" value="${esc(o.name)}" style="flex:1;padding:9px;border-radius:10px;border:1px solid var(--line)">
      <input id="po-${i}-p" value="${o.price}" inputmode="decimal" style="width:90px;padding:9px;border-radius:10px;border:1px solid var(--line)">
      <button class="mini off" onclick="this.parentNode.remove()">✕</button>
    </div>`).join('');
    const html = `<div id="price-editor">
      <div class="ometa" style="margin-bottom:8px">عدّل الأسعار أو أضف حجم جديد (اسم + سعر)</div>
      ${rows}
      <div class="row" style="gap:8px;margin-bottom:8px">
        <input id="po-new-n" placeholder="حجم جديد" style="flex:1;padding:9px;border-radius:10px;border:1px solid var(--line)">
        <input id="po-new-p" placeholder="سعر" inputmode="decimal" style="width:90px;padding:9px;border-radius:10px;border:1px solid var(--line)">
      </div>
      <button class="btn" onclick="A.savePrices(${id})">حفظ الأسعار</button>
    </div>`;
    $('#app').insertAdjacentHTML('afterbegin', `<div id="price-overlay" style="position:fixed;inset:0;background:rgba(0,0,0,.45);z-index:80;display:grid;place-items:center;padding:16px">
      <div style="background:#fff;border-radius:18px;padding:18px;max-width:420px;width:100%;max-height:85vh;overflow:auto">
        <div class="between" style="margin-bottom:10px"><b>${esc(it.name)}</b><button class="close" onclick="document.getElementById('price-overlay').remove()">✕</button></div>
        ${html}
      </div></div>`);
  }

  async function savePrices(id) {
    const it = S.menuData.items.find((x) => x.id === id);
    const opts = [];
    $$('#price-editor input[id^="po-"]').forEach(() => { });
    const rows = $$('#price-editor .row');
    for (const r of rows) {
      const n = r.querySelector('input[id$="-n"]'), p = r.querySelector('input[id$="-p"]');
      if (n && p && n.value.trim() && p.value) opts.push({ name: n.value.trim(), price: Number(p.value) });
    }
    const nn = $('#po-new-n').value.trim(), np = $('#po-new-p').value;
    if (nn && np) opts.push({ name: nn, price: Number(np) });
    if (!opts.length) return toast('لازم سعر واحد');
    await api('/admin/items/' + id, {
      cat_id: it.cat_id, name: it.name, desc: it.desc, image: it.image,
      badge: it.badge, active: !!it.active, sort: it.sort, options: opts,
    });
    document.getElementById('price-overlay').remove();
    toast('تم حفظ الأسعار');
    renderMenu();
  }

  function newItem(catId) {
    $('#app').insertAdjacentHTML('afterbegin', `<div id="price-overlay" style="position:fixed;inset:0;background:rgba(0,0,0,.45);z-index:80;display:grid;place-items:center;padding:16px">
      <div style="background:#fff;border-radius:18px;padding:18px;max-width:420px;width:100%;max-height:85vh;overflow:auto">
        <div class="between" style="margin-bottom:10px"><b>صنف جديد</b><button class="close" onclick="document.getElementById('price-overlay').remove()">✕</button></div>
        <div class="field"><label>الاسم</label><input id="ni-name"></div>
        <div class="field"><label>الوصف</label><input id="ni-desc"></div>
        <div class="row" style="gap:8px">
          <div class="field grow"><label>الحجم/النوع</label><input id="ni-opt" value="طلب"></div>
          <div class="field" style="width:110px"><label>السعر</label><input id="ni-price" inputmode="decimal"></div>
        </div>
        <button class="btn" onclick="A.createItem(${catId})">إضافة الصنف</button>
      </div></div>`);
  }
  async function createItem(catId) {
    const name = $('#ni-name').value.trim(), price = Number($('#ni-price').value);
    if (!name || !price) return toast('اكتب الاسم والسعر');
    await api('/admin/items', {
      cat_id: catId, name, desc: $('#ni-desc').value || '',
      options: [{ name: $('#ni-opt').value || 'طلب', price }],
    });
    document.getElementById('price-overlay').remove();
    toast('تمت الإضافة'); renderMenu();
  }

  /* ---------- offers ---------- */
  async function renderOffers() {
    shell(`<div class="skel" style="height:80px"></div>`);
    const d = await api('/admin/offers');
    shell(`
      <div class="sect">
        <h3>عرض جديد</h3>
        <div class="field"><label>العنوان</label><input id="of-title"></div>
        <div class="field"><label>الوصف</label><input id="of-sub"></div>
        <button class="btn" onclick="A.addOffer()">إضافة عرض</button>
      </div>
      ${d.offers.map((o) => `<div class="ocard">
        <div class="between"><b>${esc(o.title)}</b><span class="mini ${o.active ? 'on' : 'off'}">${o.active ? 'ظاهر' : 'مخفي'}</span></div>
        <div class="ometa">${esc(o.subtitle || '')}</div>
        <div class="acts"><button class="btn ghost" onclick="A.delOffer(${o.id})">حذف</button></div>
      </div>`).join('')}`);
  }
  async function addOffer() {
    const title = $('#of-title').value.trim();
    if (!title) return toast('اكتب عنوان العرض');
    await api('/admin/offers', { title, subtitle: $('#of-sub').value || '' });
    toast('تم'); renderOffers();
  }
  async function delOffer(id) { await api(`/admin/offers/${id}/delete`, {}); renderOffers(); }

  /* ---------- coupons ---------- */
  async function renderCoupons() {
    shell(`<div class="skel" style="height:80px"></div>`);
    const d = await api('/admin/coupons');
    shell(`
      <div class="sect">
        <h3>كوبون جديد</h3>
        <div class="row" style="gap:8px;flex-wrap:wrap">
          <input id="cp-code" placeholder="الكود" style="flex:1;min-width:110px;padding:10px;border-radius:10px;border:1px solid var(--line)">
          <select id="cp-kind" style="padding:10px;border-radius:10px;border:1px solid var(--line)">
            <option value="percent">نسبة %</option><option value="fixed">مبلغ ثابت</option>
          </select>
          <input id="cp-val" placeholder="القيمة" inputmode="decimal" style="width:80px;padding:10px;border-radius:10px;border:1px solid var(--line)">
          <input id="cp-min" placeholder="أقل طلب" inputmode="decimal" style="width:90px;padding:10px;border-radius:10px;border:1px solid var(--line)">
        </div>
        <button class="btn" style="margin-top:10px" onclick="A.addCoupon()">إضافة</button>
      </div>
      <div class="sect">
        <table class="tbl"><thead><tr><th>الكود</th><th>الخصم</th><th>أقل طلب</th><th>استُخدم</th><th>الحالة</th></tr></thead><tbody>
        ${d.coupons.map((c) => `<tr><td><b>${esc(c.code)}</b></td>
          <td>${c.kind === 'percent' ? c.value + '%' : money(c.value)}</td>
          <td>${c.min_order ? money(c.min_order) : '-'}</td>
          <td>${c.used || 0}${c.max_uses ? ' / ' + c.max_uses : ''}</td>
          <td><span class="mini ${c.active ? 'on' : 'off'}">${c.active ? 'شغال' : 'موقوف'}</span></td></tr>`).join('')}
        </tbody></table>
      </div>`);
  }
  async function addCoupon() {
    const code = $('#cp-code').value.trim();
    if (!code) return toast('اكتب الكود');
    await api('/admin/coupons', {
      code, kind: $('#cp-kind').value, value: Number($('#cp-val').value || 0),
      min_order: Number($('#cp-min').value || 0),
    });
    toast('تم'); renderCoupons();
  }

  /* ---------- customers ---------- */
  async function renderCustomers() {
    shell(`<div class="skel" style="height:80px"></div>`);
    const d = await api('/admin/customers');
    shell(`<div class="sect">
      <table class="tbl"><thead><tr><th>الاسم</th><th>الموبايل</th><th>طلبات</th><th>إجمالي</th><th>نقاط</th></tr></thead><tbody>
      ${d.customers.map((c) => `<tr><td>${esc(c.name || '')}</td>
        <td><a href="tel:${esc(c.phone)}" style="color:var(--brand)">${esc(c.phone)}</a></td>
        <td>${c.orders}</td><td>${money(c.spent)}</td><td>${c.points}</td></tr>`).join('') || `<tr><td colspan="5" class="ometa">مفيش عملاء لسه</td></tr>`}
      </tbody></table></div>`);
  }

  /* ---------- complaints ---------- */
  async function renderComplaints() {
    shell(`<div class="skel" style="height:80px"></div>`);
    const d = await api('/admin/complaints');
    shell(`${d.complaints.length ? d.complaints.map((c) => `<div class="ocard">
      <div class="between"><b>${esc(c.uname || 'عميل')}</b><span class="mini ${c.status === 'answered' ? 'on' : 'off'}">${c.status === 'answered' ? 'تم الرد' : 'جديدة'}</span></div>
      <div class="ometa">${esc(c.uphone || '')} · ${dt(c.created_at).toLocaleString('ar-EG')}</div>
      <div style="margin:8px 0">${esc(c.message)}</div>
      ${c.reply ? `<div class="okmsg">ردك: ${esc(c.reply)}</div>` : `<div class="row" style="gap:8px">
        <input id="rep-${c.id}" placeholder="اكتب ردك" style="flex:1;padding:9px;border-radius:10px;border:1px solid var(--line)">
        <button class="btn sm" onclick="A.reply(${c.id})">رد</button></div>`}
    </div>`).join('') : `<div class="empty"><div class="em">💬</div>مفيش شكاوى</div>`}`);
  }
  async function reply(id) {
    const v = $('#rep-' + id).value.trim();
    if (!v) return toast('اكتب الرد');
    await api('/admin/complaints/' + id, { reply: v });
    toast('تم الرد'); renderComplaints();
  }

  /* ---------- settings ---------- */
  /* ---------- cashiers ---------- */
  async function renderCashiers() {
    const d = await api('/admin/cashiers');
    const list = d.cashiers || [];
    shell(`<div class="card" style="max-width:480px">
      <h3>إضافة كاشير</h3>
      <div style="display:grid;gap:9px">
        <input id="csh-name" placeholder="اسم الكاشير">
        <input id="csh-phone" inputmode="tel" placeholder="رقم الموبايل">
        <input id="csh-pass" placeholder="باسورد (6 حروف أو أرقام)">
        <button class="btn sm" onclick="A.addCashier()">إضافة</button>
      </div>
      <div class="tiny muted" style="margin-top:10px">الكاشير بيفتح الطلبات ويطبع التكتات ويسجل مرتجع ويعمل طلب ويقفل الوردية — ومش بيقدر يغير أسعار أو منيو أو إعدادات ولا يلمس حساب صاحب المطعم.</div>
    </div>
    <div class="card">
      <h3>الكاشيرية (${list.length})</h3>
      ${list.length ? `<table class="tbl"><thead><tr><th>الاسم</th><th>الموبايل</th><th>الحالة</th><th></th></tr></thead><tbody>
        ${list.map((c) => `<tr>
          <td>${esc(c.name)}</td>
          <td>${esc(c.phone)}</td>
          <td>${c.active ? 'شغال' : 'موقوف'}</td>
          <td><div style="display:flex;gap:6px;justify-content:flex-end;white-space:nowrap">
            <button class="btn sm ghost" onclick="A.toggleCashier(${c.id})">${c.active ? 'إيقاف' : 'تشغيل'}</button>
            <button class="btn sm ghost" onclick="A.resetCashier(${c.id})">باسورد جديد</button>
          </div></td></tr>`).join('')}
      </tbody></table>` : `<div class="tiny muted">مفيش كاشيرية لسه.</div>`}
    </div>`);
  }
  async function addCashier() {
    const name = $('#csh-name').value.trim();
    const phone = $('#csh-phone').value.trim();
    const password = $('#csh-pass').value;
    if (!name || !phone || password.length < 6) return toast('اكتب الاسم والموبايل وباسورد 6 حروف على الأقل');
    try { await api('/admin/cashiers', { name, phone, password }); toast('تمت الإضافة'); renderCashiers(); }
    catch (e) { toast(e.message); }
  }
  async function toggleCashier(id) { try { await api(`/admin/cashiers/${id}/toggle`, {}); renderCashiers(); } catch (e) { toast(e.message); } }
  async function resetCashier(id) {
    const password = prompt('الباسورد الجديد (6 حروف أو أرقام على الأقل)');
    if (!password) return;
    if (password.length < 6) return toast('الباسورد قصير');
    try { await api(`/admin/cashiers/${id}/password`, { password }); toast('تم تغيير الباسورد'); }
    catch (e) { toast(e.message); }
  }

  async function renderSettings() {
    shell(`<div class="skel" style="height:80px"></div>`);
    const d = await api('/admin/settings');
    const s = d.settings;
    const f = (k, label, type = 'text') => `<div class="field"><label>${label}</label>
      <input id="st-${k}" type="${type}" value="${esc(s[k] || '')}"></div>`;
    shell(`
      <div class="sect">
        <h3>بيانات المطعم</h3>
        ${f('restaurant_name', 'اسم المطعم')}
        ${f('restaurant_name_en', 'الاسم بالإنجليزي')}
        ${f('tagline', 'الوصف المختصر')}
        ${f('address', 'العنوان')}
        <div class="row" style="gap:8px">${f('phone1', 'تليفون 1')}${f('phone2', 'تليفون 2')}</div>
        ${f('whatsapp', 'واتساب (بكود الدولة مثال 2010…)')}
        ${f('vodafone_cash', 'رقم فودافون كاش')}
      </div>
      <div class="sect">
        <h3>التوصيل والمواعيد</h3>
        <div class="row" style="gap:8px">${f('delivery_fee', 'سعر التوصيل الأساسي')}${f('base_km', 'عدد الكيلومترات الأساسية')}</div>
        <div class="row" style="gap:8px">${f('per_km', 'سعر الكيلو الزيادة')}${f('max_km', 'أقصى مسافة توصيل')}</div>
        <div class="row" style="gap:8px">${f('open_hour', 'يفتح الساعة')}${f('close_hour', 'يقفل الساعة')}</div>
        <div class="row" style="gap:8px">${f('min_order', 'أقل قيمة طلب')}${f('prep_min', 'وقت التجهيز (دقيقة)')}</div>
        <div class="row" style="gap:8px">${f('lat', 'خط عرض المطعم')}${f('lon', 'خط طول المطعم')}</div>
      </div>
      <div class="sect">
        <h3>النقاط</h3>
        <div class="row" style="gap:8px">${f('points_per_egp', 'كل كام جنيه = نقطة')}${f('point_value', 'قيمة النقطة بالجنيه')}</div>
      </div>
      <div class="sect">
        <h3>الكوبونات والنقاط</h3>
        <div class="field"><label>الكوبونات</label>
          <select id="st-coupons_enabled">
            <option value="1" ${s.coupons_enabled === '1' ? 'selected' : ''}>شغالة</option>
            <option value="0" ${s.coupons_enabled !== '1' ? 'selected' : ''}>متوقفة</option>
          </select></div>
        <div class="field"><label>نقاط الولاء</label>
          <select id="st-points_enabled">
            <option value="1" ${s.points_enabled === '1' ? 'selected' : ''}>شغالة</option>
            <option value="0" ${s.points_enabled !== '1' ? 'selected' : ''}>متوقفة</option>
          </select></div>
      </div>
      <div class="sect">
        <h3>الحالة والتنبيهات</h3>
        <div class="field"><label>استقبال الطلبات</label>
          <select id="st-accepting_orders">
            <option value="1" ${s.accepting_orders === '1' ? 'selected' : ''}>مفتوح لاستقبال الطلبات</option>
            <option value="0" ${s.accepting_orders === '0' ? 'selected' : ''}>مقفول مؤقتاً</option>
          </select></div>
        ${f('notice', 'رسالة تظهر للعملاء (اختياري)')}
      </div>
      <button class="btn" onclick="A.saveSettings()">حفظ الإعدادات</button>
      <div style="height:24px"></div>
    `);
  }
  async function saveSettings() {
    const body = {};
    $$('input[id^="st-"],select[id^="st-"]').forEach((el) => { body[el.id.slice(3)] = el.value; });
    await api('/admin/settings', body);
    toast('تم حفظ الإعدادات');
  }

  return {
    boot, doLogin, logout, tab, filter, render, renderOrders, setStatus, loadItems,
    addCat, toggleItem, delItem, saveItem, editPrices, savePrices, newItem, createItem,
    addOffer, delOffer, addCoupon, reply, saveSettings,
    renderCashiers, addCashier, toggleCashier, resetCashier,
  };
})();
document.addEventListener('DOMContentLoaded', () => A.boot());
window.A = A;
