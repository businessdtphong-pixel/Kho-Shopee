'use strict';
const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const STATUS = {cho_pick:['Chờ pick','wait'], da_pick:['Đã pick đủ','ok'], da_ship:['Đã ship','ok'], huy:['Đã hủy','bad']};
const RSTATE = {cho_ve:['Báo hoàn','wait'], den_bu:['Đã đền bù','']};
const tag = (t, c='') => `<span class="tag ${c}">${esc(t)}</span>`;
const when = s => s ? `${s.slice(8,10)}/${s.slice(5,7)}/${s.slice(0,4)} ${s.slice(11,16)}` : '';
let me = null, camera = null;

async function api(path, data) {
  const opt = data === undefined ? {} : {method:'POST', headers:{'X-App':'kho'}};
  if (data instanceof FormData) opt.body = data;
  else if (data !== undefined) { opt.headers['Content-Type'] = 'application/json'; opt.body = JSON.stringify(data); }
  let r;
  try { r = await fetch('/api' + path, opt); } catch { throw new Error('MẤT KẾT NỐI. Chưa chắc lần quét này đã được ghi. Kiểm tra mạng rồi quét lại.'); }
  const j = await r.json().catch(() => ({error:'Máy chủ gặp lỗi. Hãy thử lại.'}));
  if (!r.ok) { if (r.status === 401 && me) { me = null; login(); } throw new Error(j.error || 'Máy chủ gặp lỗi. Hãy thử lại.'); }
  return j;
}

let audio;
function beep(ok) {
  try {
    audio ??= new AudioContext(); audio.resume();
    (ok ? [[880,0,.1]] : [[220,0,.2],[180,.25,.35]]).forEach(([f,t,d]) => {
      const o = audio.createOscillator(), g = audio.createGain();
      o.type = ok ? 'sine' : 'square'; o.frequency.value = f; g.gain.value = .25;
      o.connect(g).connect(audio.destination); o.start(audio.currentTime + t); o.stop(audio.currentTime + t + d);
    });
  } catch {}
  if (!ok && navigator.vibrate) navigator.vibrate([200,80,200]);
}
function say(text, kind) { const m = $('#msg'); if (m) { m.className = 'msg ' + (kind || ''); m.textContent = text; } if (kind) beep(kind === 'ok'); }

/* Ô quét: máy quét gõ mã rồi Enter. Các lần quét xếp hàng, không lần nào bị rơi. */
const scanBox = ph => `<form class="scan" id="scan"><input id="code" placeholder="${ph}" aria-label="${ph}" autocomplete="off" autocapitalize="characters" spellcheck="false" enterkeyhint="done">
  <button type="button" id="camBtn">Camera</button></form><div id="cam"></div>`;
let queue = Promise.resolve();
function bindScan(fn) {
  const page = location.hash;
  const run = code => { code = code.trim(); if (!code) return;
    queue = queue.then(async () => { if (location.hash === page) { try { await fn(code); } catch (e) { say(e.message, 'bad'); } } }); };
  $('#scan').onsubmit = e => { e.preventDefault(); const v = $('#code').value; $('#code').value = ''; run(v); };
  $('#camBtn').onclick = () => camera ? stopCam() : startCam(run);
  $('#code').focus();
}
document.addEventListener('click', e => { if ($('#code') && !camera && !document.querySelector('dialog[open]') && !e.target.closest('input,select,button,a')) $('#code').focus(); });
async function startCam(run) {
  try {
    if (!window.isSecureContext) throw 0;
    if (!window.Html5Qrcode) await new Promise((ok, no) => { const s = document.createElement('script'); s.src = '/static/vendor/html5-qrcode.min.js'; s.onload = ok; s.onerror = no; document.head.append(s); });
    let last = '', at = 0;
    camera = new Html5Qrcode('cam');
    await camera.start({facingMode:'environment'}, {fps:10, qrbox:(w,h) => ({width:Math.floor(w*.85), height:Math.floor(h*.5)})}, t => {
      if (t === last && Date.now() - at < 2500) return;
      last = t; at = Date.now(); run(t);
    });
    $('#camBtn').textContent = 'Tắt camera';
  } catch { camera = null; say(window.isSecureContext ? 'Không mở được camera. Hãy cho phép trình duyệt dùng camera.' : 'Camera chỉ chạy khi trang dùng https.', 'bad'); }
}
async function stopCam() { const c = camera; camera = null; if (c) { try { await c.stop(); c.clear(); } catch {} } if ($('#camBtn')) $('#camBtn').textContent = 'Camera'; }

const table = (head, body, empty) => body.length
  ? `<div class="tablewrap"><table><thead><tr>${head.map(h => `<th class="${h[0]==='#'?'n':''}">${esc(h.replace(/^#/, ''))}</th>`).join('')}</tr></thead><tbody>${body.join('')}</tbody></table></div>`
  : `<p class="mute">${esc(empty)}</p>`;
const view = html => { $('main').innerHTML = html; };
const on = (sel, fn) => document.querySelectorAll(sel).forEach(b => b.onclick = async () => {
  b.disabled = true; try { await fn(b); } catch (e) { $('#msg') ? say(e.message, 'bad') : alertBox(e.message); } finally { b.disabled = false; } });
function modal(html) { const d = document.createElement('dialog'); d.innerHTML = html; document.body.append(d); d.onclose = () => { d.remove(); $('#code')?.focus(); }; d.showModal(); d.querySelectorAll('[data-x]').forEach(b => b.onclick = () => d.close()); return d; }
const alertBox = t => modal(`<p>${esc(t)}</p><button data-x class="main">Đóng</button>`);
const ask = (t, yes) => new Promise(ok => { const d = modal(`<p>${esc(t)}</p><div class="row"><button class="main" id="yes">${esc(yes)}</button><button data-x>Quay lại</button></div>`); let v = false; d.querySelector('#yes').onclick = () => { v = true; d.close(); }; d.addEventListener('close', () => ok(v)); });

/* ---- Trang ---- */
const pages = {
  async tongquan() {
    const s = await api('/summary');
    const c = (n, t, h, hot) => `<a href="#${h}" class="${hot && n ? 'hot' : ''}"><b>${n}</b>${t}</a>`;
    view(`<h1>Tổng quan</h1><div class="stats">
      ${c(s.cho_pick,'Đơn chờ pick','donhang/cho_pick')}${c(s.da_pick,'Đã pick, chờ ship','ship')}${c(s.ship_today,'Đã ship hôm nay','ship')}
      ${c(s.ship_no_slip,'Đơn ship chưa lên phiếu','phieu',1)}${c(s.return_no_slip,'Món hoàn chưa lên phiếu','phieu/hoan',1)}
      ${c(s.missing,'Món hoàn chưa về','doisoat',1)}${c(s.overdue,'Món hoàn quá hạn','doisoat',1)}</div>
      <h2>Trong ngày</h2><ol><li>Quản lý nhập file đơn Shopee ở <a href="#nhap">Nhập file</a>.</li><li>Nhân viên <a href="#pick">Pick</a>: quét tờ đơn, rồi quét từng món.</li><li>Đóng gói, dán tem của đúng đơn đó lên hộp.</li><li><a href="#ship">Ship</a>: quét tem trên hộp rồi giao shipper.</li><li>Cuối ngày, quản lý chốt <a href="#phieu">phiếu giảm kho</a>.</li></ol>`);
  },

  async pick() {
    let o = null;
    view(`<h1>Pick</h1>${scanBox('Quét mã vận đơn hoặc mã hàng')}<div id="msg" class="msg" role="status">Quét mã vận đơn trên tờ đơn để bắt đầu</div><div id="body"></div>`);
    const draw = () => {
      $('#body').innerHTML = !o ? '' : `<div class="card"><b>${esc(o.code)}</b> <span class="mute mono">${esc(o.tracking)}</span></div>` +
        table(['#Đã lấy','Mã hàng','Tên hàng'], o.items.map(i => `<tr class="${i.picked>=i.qty?'done':''}"><td class="n big">${i.picked} / ${i.qty}</td><td class="mono"><b>${esc(i.sku)}</b></td><td>${esc(i.name)}</td></tr>`)) +
        `<div class="row"><button class="warn" id="reset">Lấy lại từ đầu</button></div>`;
      on('#reset', async () => { if (await ask('Xóa mọi lần quét của đơn này và lấy lại từ đầu?', 'Lấy lại từ đầu')) { o = await api('/pick/reset', {order_id:o.id}); draw(); say('Quét lại từng món của đơn này'); } });
    };
    const left = () => o.items.reduce((n, i) => n + i.qty - i.picked, 0);
    bindScan(async code => {
      const up = code.toUpperCase();
      if (o && left() > 0 && up !== o.code && up !== o.tracking) {
        let r;
        try { r = await api('/pick/scan', {order_id:o.id, code}); }
        catch (e) {
          // Quét nhầm sang tờ đơn khác khi đơn này chưa xong: báo lỗi, không tự chuyển đơn.
          const other = await api('/pick/open', {code}).catch(() => null);
          if (other) throw new Error(`ĐƠN ${o.code} CÒN THIẾU ${left()} MÓN. Lấy đủ trước, hoặc bấm Đổi đơn.`);
          throw e;
        }
        o = r.order; draw();
        r.left ? say(`Đúng ${r.item}. Còn ${r.left} món`, 'ok') : say('ĐỦ HÀNG. Đóng gói và dán tem của đơn này', 'ok');
        return addSwitch();
      }
      const done = o;
      try { o = await api('/pick/open', {code}); }
      catch (e) { if (done && done.items.some(i => up === i.sku || up === i.barcode)) throw new Error(`DƯ HÀNG: đơn ${done.code} đã lấy đủ. Cất món này lại.`); throw e; }
      draw();
      left() ? say(`Còn ${left()} món. Quét từng món`, 'ok') : say('Đơn này đã lấy đủ hàng', 'ok');
      addSwitch();
    });
    const addSwitch = () => {
      if (!left() || $('#switch')) return;
      const b = document.createElement('button'); b.id = 'switch'; b.textContent = 'Đổi đơn'; $('#body .row').append(b);
      b.onclick = () => { o = null; draw(); say('Quét mã vận đơn của đơn khác'); $('#code').focus(); };
    };
  },

  async ship() {
    view(`<h1>Ship</h1>${scanBox('Quét tem trên hộp')}<div id="msg" class="msg" role="status">Quét tem trên hộp trước khi giao shipper</div><div id="body"></div>`);
    const draw = async () => {
      const d = await api('/ship/today');
      if (!$('#body')) return;
      $('#body').innerHTML = `<h2>Đã pick, chưa ship: ${d.waiting.length}</h2>` + table(['Mã đơn hàng','Mã vận đơn','Pick lúc','Người pick'], d.waiting.map(o => `<tr><td class="mono">${esc(o.code)}</td><td class="mono">${esc(o.tracking)}</td><td>${when(o.picked_at)}</td><td>${esc(o.picked_by)}</td></tr>`), 'Không còn hộp nào chờ giao.') +
        `<h2>Đã ship hôm nay: ${d.shipped.length}</h2>` + table(['Mã đơn hàng','Mã vận đơn','Ship lúc','Người quét'], d.shipped.map(o => `<tr><td class="mono">${esc(o.code)}</td><td class="mono">${esc(o.tracking)}</td><td>${when(o.shipped_at)}</td><td>${esc(o.shipped_by)}</td></tr>`), 'Chưa có đơn nào.');
    };
    bindScan(async code => { const o = await api('/ship/scan', {code}); say(`ĐÃ SHIP ${o.code} (${o.items.reduce((n,i) => n+i.qty, 0)} món)`, 'ok'); await draw(); });
    await draw();
  },

  async hoan() {
    let o = null, cond = 'tot';
    view(`<h1>Nhận hàng hoàn</h1>${scanBox('Quét mã đơn, mã vận đơn hoặc mã hàng')}
      <div class="row" role="group" aria-label="Tình trạng món sắp quét"><b>Món sắp quét:</b><button id="tot">Nguyên vẹn</button><button id="hong">Hư hỏng</button></div>
      <div id="msg" class="msg" role="status">Quét tem của kiện hoàn, hoặc nhập mã đơn hàng</div><div id="body"></div>`);
    const setCond = c => { cond = c; ['tot','hong'].forEach(k => { $('#'+k).className = k === c ? 'main' : ''; $('#'+k).setAttribute('aria-pressed', k === c); }); $('#code').focus(); };
    $('#tot').onclick = () => setCond('tot'); $('#hong').onclick = () => setCond('hong');
    const draw = () => {
      $('#body').innerHTML = !o ? '' : `<div class="card"><b>${esc(o.code)}</b> <span class="mute mono">${esc(o.tracking)}</span><br>Ship ngày ${when(o.shipped_at)}</div>` +
        table(['#Đã về','#Hư hỏng','Mã hàng','Tên hàng'], o.items.map(i => { const need = i.return_qty ?? i.qty; return `<tr class="${i.returned>=need?'done':''}"><td class="n big">${i.returned} / ${need}</td><td class="n">${i.damaged}</td><td class="mono"><b>${esc(i.sku)}</b></td><td>${esc(i.name)}</td></tr>`; })) +
        `<div class="row"><button id="undo" class="warn">Gỡ món vừa nhận</button><button id="next">Đơn khác</button></div>`;
      on('#undo', async () => { o = await api('/return/undo', {order_id:o.id}); draw(); say('Đã gỡ món vừa nhận'); });
      if (o) $('#next').onclick = () => { o = null; draw(); say('Quét kiện hoàn tiếp theo'); $('#code').focus(); };
    };
    setCond('tot');
    bindScan(async code => {
      if (o) {
        try { o = await api('/return/add', {order_id:o.id, code, condition:cond}); }
        catch (e) {
          const other = await api('/return/open', {code}).catch(() => null);
          if (!other) throw e;
          o = other; setCond('tot'); draw(); return say(`Đã chuyển sang đơn ${o.code}`, 'ok');
        }
        draw(); say(`Đã nhận món ${cond === 'tot' ? 'nguyên vẹn' : 'hư hỏng'}`, 'ok'); return setCond('tot');
      }
      o = await api('/return/open', {code}); draw(); say(`Đúng đơn ${o.code}. Quét từng món trong kiện`, 'ok');
    });
  },

  async doisoat() {
    const d = await api('/reconcile');
    const open = ['Quá hạn','Về thiếu','Chưa về'], cls = {'Quá hạn':'bad','Về thiếu':'wait','Chưa về':'wait','Đã về đủ':'ok'};
    view(`<h1>Đối soát hàng hoàn</h1><div class="row"><select id="f" aria-label="Lọc kết quả"><option value="open">Chưa về đủ</option><option value="">Tất cả</option>${Object.keys(cls).concat('Đã đền bù').map(k => `<option>${k}</option>`).join('')}</select>
      <input id="q" placeholder="Tìm mã đơn, vận đơn, mã hàng"><a class="btn" href="/api/reconcile/xlsx">Tải Excel</a></div>
      ${me.role === 'admin' ? `<form class="row" id="days"><span>Quá hạn khi chờ quá</span><input type="number" min="1" max="365" value="${d.overdue_days}" style="width:90px" aria-label="Số ngày"><span>ngày</span><button>Lưu</button></form>` : ''}
      <div id="body"></div><p class="mute">Báo một đơn sẽ hoàn ở <a href="#donhang">Đơn hàng</a>. Đơn hủy sau khi ship tự vào đây khi nhập lại file Shopee.</p>`);
    const draw = () => {
      const f = $('#f').value, q = $('#q').value.trim().toUpperCase();
      const r = d.rows.filter(x => (f === 'open' ? open.includes(x.result) : !f || x.result === f) && (!q || [x.code,x.tracking,x.sku].some(v => v.includes(q)))).sort((a,b) => b.days - a.days);
      $('#body').innerHTML = table(['Kết quả','Mã đơn hàng','Mã hàng','#Còn thiếu','#Đã về','#Số ngày chờ','Ngày ship','Mã vận đơn'], r.map(x => `<tr class="click" data-o="${x.order_id}"><td>${tag(x.result, cls[x.result])}</td><td class="mono">${esc(x.code)}</td><td class="mono">${esc(x.sku)}</td><td class="n">${x.missing}</td><td class="n">${x.returned}</td><td class="n">${x.days}</td><td>${when(x.shipped_at).slice(0,10)}</td><td class="mono">${esc(x.tracking)}</td></tr>`), 'Không có dòng nào.');
      bindRows(() => pages.doisoat());
    };
    $('#f').onchange = $('#q').oninput = draw; draw();
    if ($('#days')) $('#days').onsubmit = async e => { e.preventDefault(); try { await api('/settings', {overdue_days: e.target.querySelector('input').value}); pages.doisoat(); } catch (x) { alertBox(x.message); } };
  },

  async donhang(status = '') {
    view(`<h1>Đơn hàng</h1><div class="row"><select id="f" aria-label="Lọc trạng thái"><option value="">Mọi trạng thái</option>${Object.entries(STATUS).map(([k,v]) => `<option value="${k}" ${k===status?'selected':''}>${v[0]}</option>`).join('')}</select><input id="q" placeholder="Tìm mã đơn, vận đơn, mã hàng"></div><div id="body"></div>`);
    let turn = 0;
    const draw = async () => {
      const t = ++turn, d = await api(`/orders?status=${$('#f').value}&q=${encodeURIComponent($('#q').value)}`);
      if (t !== turn || !$('#body')) return;
      $('#body').innerHTML = (d.total > d.rows.length ? `<p class="mute">Hiện ${d.rows.length} trong ${d.total} đơn. Gõ mã để tìm đơn khác.</p>` : '') + table(['Trạng thái','Mã đơn hàng','Mã vận đơn','#Đã lấy','Ship lúc'], d.rows.map(o => `<tr class="click" data-o="${o.id}"><td>${tag(...STATUS[o.status])} ${o.return_state ? tag(...RSTATE[o.return_state]) : ''}</td><td class="mono">${esc(o.code)}</td><td class="mono">${esc(o.tracking) || '<span class="err">Chưa có</span>'}</td><td class="n">${o.picked} / ${o.qty}</td><td>${when(o.shipped_at)}</td></tr>`), 'Không có đơn nào.');
      bindRows(draw);
    };
    $('#f').onchange = $('#q').oninput = () => draw().catch(e => alertBox(e.message)); await draw();
  },

  async phieu(kind = 'giao') {
    const [d, all] = await Promise.all([api('/slips/draft/' + kind), api('/slips')]);
    const hoan = kind === 'hoan', total = d.lines.reduce((n,l) => n + l.qty + l.damaged, 0);
    view(`<h1>Phiếu kiểm kho</h1><div class="row"><a class="btn" href="#phieu/giao" ${hoan?'':'aria-current="page" style="border-color:var(--act);color:var(--act)"'}>Giảm hàng đã giao</a><a class="btn" href="#phieu/hoan" ${hoan?'aria-current="page" style="border-color:var(--act);color:var(--act)"':''}>Cộng hàng hoàn</a></div>
      <h2>${hoan ? 'Hàng hoàn chưa lên phiếu' : 'Hàng đã ship chưa lên phiếu'}</h2>${slipLines(d.lines, hoan)}
      ${d.lines.length ? `<h2>Đơn liên kết</h2>${slipLinks(d.links, hoan)}<div class="row">${me.role === 'admin' ? `<button class="main" id="close">Chốt phiếu ${total} món</button>` : '<span class="mute">Quản lý mới chốt được phiếu.</span>'}</div>` : ''}
      <h2>Phiếu đã chốt</h2>${table(['Số phiếu','Loại','#Số lượng','Chốt lúc','Người chốt'], all.map(s => `<tr class="click" data-s="${s.id}"><td><a href="#xemphieu/${s.id}">${esc(s.code)}</a></td><td>${s.kind==='giao'?'Giảm hàng đã giao':'Cộng hàng hoàn'}</td><td class="n">${s.qty}</td><td>${when(s.created_at)}</td><td>${esc(s.username)}</td></tr>`), 'Chưa có phiếu nào.')}`);
    on('#close', async () => {
      if (!await ask(`Chốt phiếu ${total} món? Tồn trong ứng dụng sẽ đổi theo cột Tồn sau. Phiếu đã chốt không sửa được.`, 'Chốt phiếu')) return;
      const s = await api(`/slips/${kind}/close`, {total}).catch(async e => { await pages.phieu(kind); throw e; });
      location.hash = 'xemphieu/' + s.id;
    });
    document.querySelectorAll('[data-s]').forEach(r => r.onclick = () => location.hash = 'xemphieu/' + r.dataset.s);
  },

  async xemphieu(id) {
    const s = await api('/slips/' + id), hoan = s.kind === 'hoan';
    view(`<h1>Phiếu ${esc(s.code)}</h1><p>${hoan ? 'Cộng hàng hoàn' : 'Giảm hàng đã giao'}. Chốt lúc ${when(s.created_at)} bởi ${esc(s.username)}.</p>
      <div class="row noprint"><button id="p">In phiếu</button><a class="btn" href="/api/slips/${s.id}/xlsx">Tải Excel</a><a class="btn" href="#phieu/${s.kind}">Quay lại</a></div>${slipLines(s.lines, hoan)}<h2>Đơn liên kết</h2>${slipLinks(s.links, hoan)}`);
    $('#p').onclick = () => { document.body.classList.add('slip-print'); print(); document.body.classList.remove('slip-print'); };
  },

  async hanghoa() {
    const admin = me.role === 'admin';
    view(`<h1>Hàng hóa</h1><div class="row"><input id="q" placeholder="Tìm mã, tên, mã vạch">${admin ? '<button id="add">Thêm hàng</button>' : ''}</div><div id="body"></div>`);
    let turn = 0;
    const draw = async () => {
      const t = ++turn, d = await api('/products?q=' + encodeURIComponent($('#q').value));
      if (t !== turn || !$('#body')) return;
      $('#body').innerHTML = `<p class="mute">${d.total} mã hàng, ${d.no_barcode} mã chưa có mã vạch riêng.</p>` + table(['Mã hàng','Tên hàng','Mã vạch','#Tồn',''], d.rows.map((p,i) => `<tr><td class="mono"><b>${esc(p.sku)}</b></td><td>${esc(p.name)}</td><td class="mono">${esc(p.barcode) || '<span class="mute">Chưa có</span>'}</td><td class="n ${p.stock<0?'err':''}">${p.stock}</td><td><div class="row" style="margin:0;flex-wrap:nowrap"><button data-l="${i}">In tem</button>${admin ? `<button data-e="${i}">Sửa</button>` : ''}</div></td></tr>`), 'Không có mã hàng nào.');
      document.querySelectorAll('[data-e]').forEach(b => b.onclick = () => edit(d.rows[b.dataset.e]));
      document.querySelectorAll('[data-l]').forEach(b => b.onclick = () => label(d.rows[b.dataset.l]));
    };
    const edit = p => {
      const m = modal(`<form><h2>${p ? 'Sửa hàng' : 'Thêm hàng'}</h2><label>Mã hàng<input name="sku" required value="${esc(p?.sku)}" ${p?'readonly':''}></label><label>Tên hàng<input name="name" value="${esc(p?.name)}"></label><label>Mã vạch<input name="barcode" value="${esc(p?.barcode)}"></label><label>Tồn<input name="stock" type="number" step="1" value="${p?.stock ?? 0}"></label><p class="err"></p><div class="row"><button class="main">Lưu</button><button type="button" data-x>Hủy</button></div></form>`);
      // Máy quét gửi Enter sau mã vạch: không để nó lưu form khi đang nhập dở.
      m.querySelector('[name=barcode]').onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); m.querySelector('[name=stock]').focus(); } };
      m.querySelector('form').onsubmit = async e => { e.preventDefault(); try { await api('/products', Object.fromEntries(new FormData(e.target))); m.close(); draw(); } catch (x) { m.querySelector('.err').textContent = x.message; } };
    };
    const label = p => {
      const m = modal(`<form><h2>In tem ${esc(p.sku)}</h2><label>Số tem<input name="n" type="number" min="1" max="500" value="1"></label><p class="mute">Tem khổ 50 x 30 mm. Hàng chưa có mã vạch sẽ được cấp mã nội bộ.</p><p class="err"></p><div class="row"><button class="main">In</button><button type="button" data-x>Hủy</button></div></form>`);
      m.querySelector('form').onsubmit = async e => { e.preventDefault(); try {
        const n = Math.min(500, Math.max(1, +e.target.n.value || 1)), r = await api(`/products/${p.id}/label`, {});
        let box = $('#print'); if (!box) { box = document.createElement('div'); box.id = 'print'; document.body.append(box); }
        const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
        try { JsBarcode(svg, r.barcode, {format:'CODE128', height:50, width:2, fontSize:16, margin:0}); } catch { throw new Error('Mã vạch có ký tự không in được. Hãy sửa lại mã vạch.'); }
        box.innerHTML = `<div class="label"><b>${esc(r.sku)}</b><br>${esc(r.name.slice(0,60))}<br>${svg.outerHTML}</div>`.repeat(n);
        m.close(); draw(); print();
      } catch (x) { m.querySelector('.err').textContent = x.message; } };
    };
    if (admin) $('#add').onclick = () => edit(null);
    $('#q').oninput = () => draw().catch(e => alertBox(e.message)); await draw();
  },

  async nhap() {
    const part = (k, t, note) => `<div class="card"><h2 style="margin-top:0">${t}</h2><p class="mute">${note}</p><input type="file" accept=".xlsx,.csv" data-k="${k}" aria-label="${t}"><div id="map-${k}"></div></div>`;
    view(`<h1>Nhập file</h1>${part('orders','Đơn hàng Shopee','File .xlsx tải từ Kênh Người Bán. Ứng dụng chỉ lưu mã đơn, mã vận đơn, hàng và trạng thái, không lưu tên, số điện thoại hay địa chỉ khách. Nhập lại cùng một đơn không bị trùng.')}${part('products','Hàng hóa và tồn kho','File có mã hàng, tên, mã vạch và tồn. Tồn trong file thay cho tồn đang có.')}`);
    document.querySelectorAll('[data-k]').forEach(inp => inp.onchange = async () => {
      const k = inp.dataset.k, box = $('#map-' + k), file = inp.files[0]; if (!file) return;
      const fd = () => { const f = new FormData(); f.append('file', file); return f; };
      box.innerHTML = '<p>Đang đọc file…</p>';
      try {
        const p = await api(`/import/${k}/preview`, fd());
        box.innerHTML = `<p>${p.count} dòng. Kiểm tra cột rồi bấm Nhập.</p>${p.fields.map(f => `<label>${esc(f.label)}${f.required?' *':''}<select data-f="${f.id}"><option value="">Không có</option>${p.head.map((h,i) => `<option value="${i}" ${i===f.col?'selected':''}>${esc(h || 'Cột ' + (i+1))}</option>`).join('')}</select>${f.sample ? `<span class="mute" style="font-weight:400">Ví dụ: ${esc(f.sample.slice(0,80))}</span>` : ''}</label>`).join('')}<button class="main">Nhập</button><div class="out"></div>`;
        const b = box.querySelector('button');
        b.onclick = async () => { b.disabled = true; const f = fd(), out = box.querySelector('.out'); box.querySelectorAll('[data-f]').forEach(s => f.append(s.dataset.f, s.value));
          try { const r = await api('/import/' + k, f);
            out.innerHTML = k === 'products' ? `<p><b>Đã nhập ${r.count} mã hàng.</b></p>` : `<p><b>${r.new} đơn mới, ${r.updated} đơn đã có được cập nhật.</b></p><ul>
              ${r.cancelled ? `<li class="err">${r.cancelled} đơn bị hủy, không giao nữa.</li>` : ''}${r.to_return ? `<li class="err">${r.to_return} đơn hủy sau khi ship, đã chuyển vào Đối soát.</li>` : ''}
              ${r.kept.length ? `<li class="err">Shopee đổi hàng trong đơn đang pick dở, nên chưa cập nhật: ${esc(r.kept.join(', '))}. Bấm Lấy lại từ đầu ở đơn đó rồi nhập lại file.</li>` : ''}
              ${r.no_tracking ? `<li>${r.no_tracking} đơn chưa có mã vận đơn. Nhập lại file sau khi Shopee cấp mã.</li>` : ''}
              ${r.no_sku.length ? `<li class="err">${r.no_sku.length} mặt hàng chưa có SKU trên Shopee, đang dùng tên làm mã. Hãy điền SKU trên Shopee hoặc gán mã vạch ở Hàng hóa: ${esc(r.no_sku.slice(0,5).join('; '))}</li>` : ''}
              ${r.skipped ? `<li>Bỏ qua ${r.skipped} đơn đã giao, đã hủy từ trước hoặc dòng trống.</li>` : ''}</ul>`;
          } catch (e) { out.innerHTML = `<p class="err">${esc(e.message)}</p>`; b.disabled = false; } };
      } catch (e) { box.innerHTML = `<p class="err">${esc(e.message)}</p>`; }
    });
  },

  async taikhoan() {
    const admin = me.role === 'admin', list = admin ? await api('/users') : [];
    view(`<h1>Tài khoản</h1><form class="card" id="pw"><h2 style="margin-top:0">Đổi mật khẩu của ${esc(me.username)}</h2><label>Mật khẩu hiện tại<input type="password" name="old" autocomplete="current-password" required></label><label>Mật khẩu mới<input type="password" name="new" minlength="8" autocomplete="new-password" required></label><p class="err"></p><button class="main">Đổi mật khẩu</button></form>
      ${admin ? `<h2>Nhân viên</h2>${table(['Tên','Quyền','Trạng thái',''], list.map(u => `<tr><td>${esc(u.username)}</td><td>${u.role==='admin'?'Quản lý':'Nhân viên'}</td><td>${u.active?tag('Đang dùng','ok'):tag('Đã khóa','bad')}</td><td>${u.active && u.username!==me.username?`<button class="warn" data-off="${u.id}">Khóa</button>`:''}</td></tr>`))}
      <form class="card" id="nu"><h2 style="margin-top:0">Thêm nhân viên hoặc đặt lại mật khẩu</h2><label>Tên đăng nhập<input name="username" autocomplete="off" required></label><label>Mật khẩu<input type="password" name="password" minlength="8" autocomplete="new-password" required></label><label>Quyền<select name="role"><option value="staff">Nhân viên: quét pick, ship, hoàn</option><option value="admin">Quản lý: thêm nhập file, chốt phiếu, tài khoản</option></select></label><p class="err"></p><button class="main">Lưu</button></form>` : ''}<div class="row"><button id="out">Đăng xuất</button></div>`);
    const form = (id, path, done) => { if ($(id)) $(id).onsubmit = async e => { e.preventDefault(); const er = e.target.querySelector('.err'); try { await api(path, Object.fromEntries(new FormData(e.target))); await done(); } catch (x) { er.textContent = x.message; } }; };
    form('#pw', '/password', () => { $('#pw').reset(); alertBox('Đã đổi mật khẩu.'); }); form('#nu', '/users', () => pages.taikhoan());
    on('[data-off]', async b => { await api(`/users/${b.dataset.off}/off`, {}); pages.taikhoan(); });
    on('#out', async () => { await api('/logout', {}); me = null; login(); });
  },
};
const slipLines = (l, hoan) => table(['Mã hàng','Tên hàng', hoan ? '#Cộng lại' : '#Đã giao', ...(hoan ? ['#Hư hỏng'] : []), '#Tồn trước','#Tồn sau'], l.map(x => `<tr><td class="mono"><b>${esc(x.sku)}</b></td><td>${esc(x.name)}</td><td class="n">${x.qty}</td>${hoan ? `<td class="n">${x.damaged}</td>` : ''}<td class="n">${x.before}</td><td class="n ${x.after<0?'err':''}"><b>${x.after}</b></td></tr>`), 'Không có hàng nào chờ lên phiếu.');
const slipLinks = (l, hoan) => table(['Mã đơn hàng','Mã vận đơn','Mã hàng','#SL', ...(hoan ? ['Tình trạng','Nhận lúc','Ship lúc'] : ['Ship lúc'])], l.map(x => `<tr><td class="mono">${esc(x.code)}</td><td class="mono">${esc(x.tracking)}</td><td class="mono">${esc(x.sku)}</td><td class="n">${x.qty}</td>${hoan ? `<td>${x.condition==='tot'?tag('Nguyên vẹn','ok'):tag('Hư hỏng','bad')}</td>` : ''}<td>${when(x.at)}</td>${hoan ? `<td>${when(x.shipped_at)}</td>` : ''}</tr>`));
const bindRows = again => document.querySelectorAll('[data-o]').forEach(r => { r.tabIndex = 0; r.onclick = () => orderBox(r.dataset.o, again).catch(e => alertBox(e.message)); r.onkeydown = e => { if (e.key === 'Enter') r.onclick(); }; });

async function orderBox(id, again) {
  const o = await api('/orders/' + id), admin = me.role === 'admin', shipped = o.status === 'da_ship';
  const m = modal(`<h2 style="margin-top:0">Đơn ${esc(o.code)}</h2><p>${tag(...STATUS[o.status])} ${o.return_state ? tag(...RSTATE[o.return_state]) : ''} <span class="mute mono">${esc(o.tracking)}</span></p>
    ${table(['Mã hàng','Tên hàng','#SL','#Đã lấy','#Đã về', ...(shipped ? ['SL sẽ hoàn'] : [])], o.items.map(i => `<tr><td class="mono">${esc(i.sku)}</td><td>${esc(i.name)}</td><td class="n">${i.qty}</td><td class="n">${i.picked}</td><td class="n">${i.returned}</td>${shipped ? `<td><input type="number" min="0" max="${i.qty}" value="${i.return_qty ?? i.qty}" data-i="${i.id}" style="width:80px" aria-label="Số lượng sẽ hoàn"></td>` : ''}</tr>`))}
    <p class="err"></p><div class="row">${shipped ? `<button class="main" data-m="cho_ve">${o.return_state==='cho_ve'?'Lưu số lượng hoàn':'Báo hoàn'}</button>${o.return_state==='cho_ve'?'<button data-m="den_bu">Đã đền bù</button>':''}${o.return_state?'<button data-m="">Gỡ báo hoàn</button>':''}${admin?'<button class="warn" data-a="/ship/undo">Gỡ ship</button>':''}` : admin && o.status !== 'huy' ? `<button class="warn" data-a="/orders/${o.id}/cancel">Hủy đơn</button>` : ''}<button data-x>Đóng</button></div>
    <h2>Lịch sử</h2>${table(['Lúc','Người','Việc','Chi tiết'], o.events.map(e => `<tr><td>${when(e.at)}</td><td>${esc(e.username)}</td><td>${esc(e.action)}</td><td class="mono">${esc(e.detail)}</td></tr>`), 'Chưa có.')}`);
  const act = async fn => { try { await fn(); m.close(); await again?.(); } catch (e) { m.querySelector('.err').textContent = e.message; } };
  m.querySelectorAll('[data-m]').forEach(b => b.onclick = () => act(() => api('/return/mark', {order_id:o.id, state:b.dataset.m || null, qty:Object.fromEntries([...m.querySelectorAll('[data-i]')].map(i => [i.dataset.i, i.value]))})));
  m.querySelectorAll('[data-a]').forEach(b => b.onclick = async () => { if (await ask(b.textContent + ' ' + o.code + '?', b.textContent)) act(() => api(b.dataset.a, {order_id:o.id})); });
}

function login() {
  stopCam(); document.querySelectorAll('dialog').forEach(d => d.close());
  $('#app').innerHTML = `<main><form class="card login"><h1>Kho Shopee</h1><label>Tên đăng nhập<input name="username" autocomplete="username" autocapitalize="none" required autofocus></label><label>Mật khẩu<input type="password" name="password" autocomplete="current-password" required></label><p class="err" role="alert"></p><button class="main">Đăng nhập</button></form></main>`;
  $('form').onsubmit = async e => { e.preventDefault(); try { me = await api('/login', Object.fromEntries(new FormData(e.target))); shell(); } catch (x) { $('.err').textContent = x.message; } };
}
function shell() {
  const nav = [['tongquan','Tổng quan'],['pick','Pick'],['ship','Ship'],['hoan','Hàng hoàn'],['doisoat','Đối soát'],['phieu','Phiếu kho'],['donhang','Đơn hàng'],['hanghoa','Hàng hóa'],...(me.role==='admin'?[['nhap','Nhập file']]:[])];
  $('#app').innerHTML = `<header><nav>${nav.map(([k,t]) => `<a href="#${k}" data-n="${k}">${t}</a>`).join('')}<a class="end" href="#taikhoan" data-n="taikhoan">${esc(me.username)}</a></nav></header><main></main>`;
  route();
}
async function route() {
  if (!me) return;
  await stopCam(); document.querySelectorAll('dialog').forEach(d => d.close());
  let [p, arg] = location.hash.slice(1).split('/'); if (!Object.hasOwn(pages, p) || (p === 'nhap' && me.role !== 'admin')) p = 'tongquan';
  document.querySelectorAll('[data-n]').forEach(a => a.classList.toggle('on', a.dataset.n === (p === 'xemphieu' ? 'phieu' : p)));
  try { await pages[p](arg); } catch (e) { if (me) view(`<p class="err">${esc(e.message)}</p>`); }
}
addEventListener('hashchange', route);
api('/me').then(u => { me = u; shell(); }).catch(login);
