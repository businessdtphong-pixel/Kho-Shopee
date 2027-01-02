'use strict';
const VER = new URL(document.currentScript.src).search;
const small = matchMedia('(max-width:760px)'); // giao diện điện thoại
const desk = matchMedia('(min-width:761px) and (any-pointer:fine)'); // máy tính có chuột
const script = src => new Promise((ok, no) => { const s = document.createElement('script'); s.src = src; s.onload = ok; s.onerror = no; document.head.append(s); });
const LOGO = '<svg class="logo" viewBox="173.4 84.6 232.4 232.4" aria-hidden="true"><path fill="currentColor" d="M251 222.3C261.7 219 273.1 217.2 284.9 217.2C325.9 217.2 361.8 238.5 382.4 270.6C393.2 256.2 400.7 239.3 403.9 220.8C383.6 203.4 357.2 192.8 328.3 192.8C298.6 192.8 271.5 203.9 251 222.3M173.5 200.8C186.8 205.4 201.1 208 215.9 208C280.7 208 334.2 159.9 342.6 97.5C326.7 89.3 308.7 84.7 289.6 84.7C289.6 148.8 237.6 200.8 173.5 200.8M289.6 84.7C225.5 84.7 173.5 136.7 173.5 200.8C173.5 264.9 225.5 316.9 289.6 316.9C353.7 316.9 405.7 264.9 405.7 200.8C405.7 136.7 353.7 84.7 289.6 84.7M289.6 87.5C319.8 87.5 348.3 99.3 369.7 120.7C391.1 142.1 402.9 170.5 402.9 200.8C402.9 231 391.1 259.5 369.7 280.9C348.3 302.3 319.8 314 289.6 314C259.3 314 230.9 302.3 209.5 280.9C188.1 259.5 176.3 231 176.3 200.8C176.3 170.5 188.1 142.1 209.5 120.7C230.9 99.3 259.3 87.5 289.6 87.5M234.3 240.8C230.8 238.7 227.1 236.7 223.3 235C208.8 228.3 192.8 224.4 175.8 224.1C178.8 238.5 184.4 251.9 192.1 263.9C198.2 273.2 205.5 281.6 213.9 288.8C234.2 306.3 260.7 316.9 289.6 316.9C289.6 316.9 289.6 316.9 289.6 316.9C282.3 284.6 261.9 257.2 234.3 240.8"/></svg>';
const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const STATUS = {cho_pick:['Đang đóng','wait'], da_pick:['Đã đóng, chờ ship','ok'], da_ship:['Đã ship','ok'], huy:['Đã hủy','bad']};
const RSTATE = {cho_ve:['Báo hoàn','wait'], den_bu:['Đã đền bù','']};
const tag = (t, c='') => `<span class="tag ${c}">${esc(t)}</span>`;
const when = s => s ? `${s.slice(8,10)}/${s.slice(5,7)}/${s.slice(0,4)} ${s.slice(11,16)}` : '';
let me = null, camera = null, stream = null, step = '';

async function api(path, data) {
  const opt = data === undefined ? {} : {method:'POST', headers:{'X-App':'kho'}};
  if (data instanceof FormData) opt.body = data;
  else if (data !== undefined) { opt.headers['Content-Type'] = 'application/json'; opt.body = JSON.stringify(data); }
  let r;
  try { r = await fetch('/api' + path, opt); } catch { throw new Error('MẤT KẾT NỐI. Chưa chắc lần quét này đã được ghi. Kiểm tra mạng rồi quét lại.'); }
  const j = await r.json().catch(() => ({error:'Máy chủ gặp lỗi. Hãy thử lại.'}));
  if (!r.ok) { if (r.status === 401 && me) { me = null; login(); } throw Object.assign(new Error(j.error || 'Máy chủ gặp lỗi. Hãy thử lại.'), {data:j}); }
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
function say(text, kind) { if (camera && kind) flash(kind); const m = $('#msg'); if (m) { m.className = 'msg ' + (kind || ''); m.textContent = text; } if (kind) beep(kind === 'ok'); }

/* Ô quét: máy quét gõ mã rồi Enter. Các lần quét xếp hàng, không lần nào bị rơi. */
const scanBox = ph => `<form class="scan" id="scan"><input id="code" placeholder="${ph}" aria-label="${ph}" autocomplete="off" autocapitalize="characters" spellcheck="false" enterkeyhint="done">
  <button type="button" id="camBtn">Camera</button></form><div id="cam"></div>`;
let queue = Promise.resolve();
function bindScan(fn) {
  const page = location.hash;
  const run = code => { code = code.trim(); if (!code) return queue;
    return queue = queue.then(async () => { if (location.hash === page) { try { await fn(code); } catch (e) { say(e.message, 'bad'); } } }); };
  $('#scan').onsubmit = e => { e.preventDefault(); const v = $('#code').value; $('#code').value = ''; document.body.classList.remove('typing'); if (camera) $('#code').blur(); run(v); };
  $('#camBtn').onclick = () => { if (camera) { camSaved(false); stopCam(); } else startCam(run); };
  if (phone && camSaved()) startCam(run); else focusCode();
}
document.addEventListener('click', e => { if ($('#code') && !camera && !document.querySelector('dialog[open]') && !e.target.closest('input,select,button,a')) $('#code').focus(); });
const phone = matchMedia('(pointer:coarse)').matches;
/* Đang quét bằng camera thì không đưa con trỏ vào ô gõ, kẻo bàn phím điện thoại bật lên che màn hình. */
const focusCode = () => { if (!camera) $('#code')?.focus(); };
/* Điện thoại: mở trang quét là tự bật camera, trừ khi đã bấm tắt. Máy tính: chỉ tự bật khi đã từng bấm Camera. */
const camSaved = v => { try { if (v === undefined) return phone ? localStorage.cam !== '0' : localStorage.cam === '1'; localStorage.cam = v ? '1' : '0'; } catch { return false; } };
const setStep = s => { step = s; const e = $('#camStep'); if (e) e.textContent = s; };
const flash = kind => { const c = $('#cam'); if (!c) return; c.classList.remove('ok', 'bad'); void c.offsetWidth; c.classList.add(kind); };
document.addEventListener('pointerdown', () => { try { audio ??= new AudioContext(); audio.resume(); } catch {} }, {passive:true}); // iPhone chỉ cho kêu sau khi chạm màn hình
const sleep = ms => new Promise(ok => setTimeout(ok, ms));

/* Bộ đọc mã ZXing (bản C++ dịch sang WebAssembly), nằm sẵn trên máy chủ, dùng chung cho mọi điện thoại. Trả về các mã đang thấy. */
const READ = {formats:['QRCode','Code128','Code39','Code93','EAN13','EAN8','UPCA'], tryHarder:true, tryRotate:true, tryInvert:false, tryDownscale:true, maxNumberOfSymbols:6};
let readerReady;
const getReader = () => readerReady ??= makeReader().catch(() => { readerReady = null; throw {name:'NoReader'}; });
async function makeReader() {
  const lib = '/static/vendor/zxing-reader-3.1.9';
  if (!window.ZXingWASM) await script(lib + '.js');
  await ZXingWASM.prepareZXingModule({overrides:{locateFile: () => lib + '.wasm'}, fireImmediately:true});
  const cv = document.createElement('canvas'), g = cv.getContext('2d', {willReadFrequently:true});
  return async (v, turn) => {
    /* Chỉ đọc phần hình đang hiện trên màn hình, ở độ nét gốc. Xen kẽ: dải giữa khung (mã vạch), rồi cả khung (mã to, mã QR). */
    const k = Math.max(v.clientWidth / v.videoWidth, v.clientHeight / v.videoHeight) || 1;
    const w = Math.min(v.videoWidth, v.clientWidth / k || v.videoWidth), h = Math.min(v.videoHeight, v.clientHeight / k || v.videoHeight) * (turn % 2 ? 1 : .56);
    const z = Math.min(1, 1400 / Math.max(w, h)), W = cv.width = Math.round(w * z), H = cv.height = Math.round(h * z);
    g.drawImage(v, (v.videoWidth - w) / 2, (v.videoHeight - h) / 2, w, h, 0, 0, W, H);
    const far = r => { const p = r.position; return Math.hypot((p.topLeft.x + p.bottomRight.x - W) / 2, (p.topLeft.y + p.bottomRight.y - H) / 2); };
    const all = (await ZXingWASM.readBarcodes(g.getImageData(0, 0, W, H), READ)).filter(r => r.isValid && r.text);
    return all.sort((x, y) => far(x) - far(y)).map(r => ({text:/^(EAN|UPC)/.test(r.format) ? r.text.replace(/^0(?=\d{12}$)/, '') : r.text, qr:r.format.startsWith('QR')})); // gần tâm khung nhất đứng đầu; UPC-A bỏ số 0 thêm vào, cho giống máy quét
  };
}

const AWAY = 2000, AWAY_NEXT = 1200; // một mã phải ra khỏi khung hình 2 giây mới được nhận lần nữa; nếu đã quét sang mã khác rồi quay lại thì 1,2 giây
const CAMERR = {NotAllowedError:'Trình duyệt đang chặn camera. Mở phần cài đặt của trang này, cho phép Camera, tải lại trang rồi bấm Camera.', NotFoundError:'Máy này không có camera.', NotReadableError:'Camera đang được ứng dụng khác dùng. Tắt ứng dụng đó rồi thử lại.',
  NoReader:'Không tải được bộ đọc mã. Kiểm tra mạng rồi tải lại trang.', Insecure:'Camera chỉ chạy khi trang dùng https.', NoApi:'Trình duyệt này không cho dùng camera. Nếu đang mở trong Zalo hoặc Facebook, hãy mở trang bằng Chrome hoặc Safari.'};
async function startCam(run) {
  const cam = camera = {};
  $('#camBtn').textContent = 'Tắt camera'; document.activeElement?.blur?.();
  try {
    if (!window.isSecureContext) throw {name:'Insecure'};
    if (!navigator.mediaDevices?.getUserMedia) throw {name:'NoApi'};
    if (!stream?.getVideoTracks().some(t => t.readyState === 'live')) {
      const s = await navigator.mediaDevices.getUserMedia({audio:false, video:{facingMode:{ideal:'environment'}, width:{ideal:1920}, height:{ideal:1080}}});
      if (camera !== cam) return s.getTracks().forEach(t => t.stop());
      stream = s;
    }
    const read = await getReader();
    if (camera !== cam) return;
    const track = stream.getVideoTracks()[0], caps = track.getCapabilities?.() || {}, set = c => track.applyConstraints({advanced:[c]}).catch(() => {});
    if (caps.focusMode?.includes('continuous')) set({focusMode:'continuous'});
    document.body.classList.add('camon');
    $('#cam').innerHTML = `<video playsinline muted autoplay></video><i></i><b id="camStep">${esc(step)}</b><div class="camtools">${caps.torch ? '<button type="button" id="torch">Đèn</button>' : ''}${caps.zoom?.max >= 2 ? '<button type="button" id="zoom">Phóng to</button>' : ''}<button type="button" id="typeBtn">Gõ mã</button><button type="button" id="camOff">Tắt</button></div>`;
    $('#typeBtn').onclick = () => { document.body.classList.add('typing'); scrollTo(0, 0); $('#code').focus(); };
    $('#camOff').onclick = () => $('#camBtn').click();
    let lit = false, near = false;
    if ($('#torch')) $('#torch').onclick = () => { lit = !lit; set({torch:lit}); };
    if ($('#zoom')) $('#zoom').onclick = () => { near = !near; set({zoom: near ? 2 : Math.max(1, caps.zoom.min)}); $('#zoom').textContent = near ? 'Thu nhỏ' : 'Phóng to'; };
    const v = $('#cam video'); v.muted = true; v.srcObject = stream; await v.play().catch(() => {});
    camSaved(true);
    try { cam.lock = await navigator.wakeLock?.request('screen'); } catch {}
    track.onended = () => { if (camera !== cam) return; stopCam(); if (document.hidden) camAgain = () => startCam(run); else startCam(run); }; // khóa màn hình làm tắt camera: mở lại khi quay về
    camLoop(cam, v, read, run);
  } catch (e) { if (camera === cam) { stopCam(); if (['NotAllowedError', 'NotFoundError'].includes(e?.name)) camSaved(false); say(CAMERR[e?.name] || 'Không mở được camera. Hãy tải lại trang rồi thử lại.', 'bad'); } }
}
let camAgain = () => {};
document.addEventListener('visibilitychange', () => { if (document.hidden) return; const f = camAgain; camAgain = () => {}; f(); $('#cam video')?.play().catch(() => {}); });
/* Đọc liên tục, thấy mã là nhận ngay. Mã còn nằm trong khung hình thì chỉ tính một lần, dù trong khung có nhiều mã. */
async function camLoop(cam, v, read, run) {
  const seen = new Map(); let maybe = '', busy = false, turn = 0, took = 0; // seen: mã -> {at: lần cuối thấy, no: thứ tự được nhận}
  while (camera === cam && v.isConnected) {
    const t0 = performance.now();
    if (v.videoWidth && !document.hidden) {
      const all = await read(v, turn++).catch(() => []), now = performance.now();
      if (camera !== cam) return;
      for (const [k, s] of seen) if (!busy && now - s.at > (s.no < took ? AWAY_NEXT : AWAY)) seen.delete(k);
      for (const r of all) if (seen.has(r.text)) seen.get(r.text).at = now;
      const c = all[0]; // chỉ nhận mã gần tâm nhất
      if (c && !seen.has(c.text) && !busy && !document.querySelector('dialog[open]')) {
        if (!c.qr && maybe !== c.text) maybe = c.text; // mã vạch phải đọc hai lần giống nhau mới nhận
        else { maybe = ''; busy = true; seen.set(c.text, {at:now, no:++took});
          run(c.text).finally(() => { const t = performance.now(); const s = seen.get(c.text); if (s) s.at = t; busy = false; }); }
      }
    }
    await sleep(Math.max(20, 100 - (performance.now() - t0)));
  }
}
function pauseCam() { camera?.lock?.release?.().catch(() => {}); camera = null; camAgain = () => {}; document.body.classList.remove('camon', 'typing'); if ($('#cam')) { $('#cam').innerHTML = ''; $('#cam').className = ''; } if ($('#camBtn')) $('#camBtn').textContent = 'Camera'; }
function stopCam() { pauseCam(); stream?.getTracks().forEach(t => { t.onended = null; t.stop(); }); stream = null; }

/* Bảng từ 4 cột trở lên: trên điện thoại mỗi dòng hiện thành một thẻ, tên cột nằm trước giá trị (xem .cards trong style.css). */
const cells = (head, row) => { let n = 0; return row.replace(/<td/g, () => `<td data-h="${esc((head[n++] || '').replace(/^#/, ''))}"`); };
const table = (head, body, empty) => body.length
  ? `<div class="tablewrap${head.length > 3 ? ' cards' : ''}"><table><thead><tr>${head.map(h => `<th class="${h[0]==='#'?'n':''}">${esc(h.replace(/^#/, ''))}</th>`).join('')}</tr></thead><tbody>${(head.length > 3 ? body.map(r => cells(head, r)) : body).join('')}</tbody></table></div>`
  : `<p class="mute">${esc(empty)}</p>`;
/* Danh sách phụ: điện thoại gập lại cho gọn, máy tính hiện đủ. */
const fold = (title, html, open) => small.matches ? `<details class="fold" ${open ? 'open' : ''}><summary>${title}</summary>${html}</details>` : `<h2>${title}</h2>${html}`;
const view = html => { $('main').innerHTML = html; };
const on = (sel, fn) => document.querySelectorAll(sel).forEach(b => b.onclick = async () => {
  b.disabled = true; try { await fn(b); } catch (e) { $('#msg') ? say(e.message, 'bad') : alertBox(e.message); } finally { b.disabled = false; } });
function modal(html) { const d = document.createElement('dialog'); d.innerHTML = html; document.body.append(d); d.onclose = () => { d.remove(); focusCode(); }; d.showModal(); d.querySelectorAll('[data-x]').forEach(b => b.onclick = () => d.close()); return d; }
const alertBox = t => modal(`<p>${esc(t)}</p><button data-x class="main">Đóng</button>`);
const ask = (t, yes) => new Promise(ok => { const d = modal(`<p>${esc(t)}</p><div class="row"><button class="main" id="yes">${esc(yes)}</button><button data-x>Quay lại</button></div>`); let v = false; d.querySelector('#yes').onclick = () => { v = true; d.close(); }; d.addEventListener('close', () => ok(v)); });

/* ---- Trang ---- */
const pages = {
  async tongquan() {
    if (small.matches) return home();
    const s = await api('/summary');
    const c = (n, t, h, hot) => `<a href="#${h}" class="${hot && n ? 'hot' : ''}"><b>${n}</b>${t}</a>`;
    view(`<h1>Tổng quan</h1><div class="stats">
      ${c(s.cho_pick,'Đơn đang đóng dở','donhang/cho_pick',1)}${c(s.da_pick,'Đã đóng, chờ ship','ship')}${c(s.ship_today,'Đã ship hôm nay','ship')}
      ${c(s.ship_no_slip,'Đơn ship chưa lên phiếu','phieu',1)}${c(s.sub,'Món trong kho phụ','khophu')}${c(s.return_no_slip,'Món hoàn chờ cộng kho','phieu/hoan')}
      ${c(s.missing,'Món hoàn chưa về','doisoat',1)}${c(s.overdue,'Món hoàn quá hạn','doisoat',1)}</div>
      <h2>Mỗi ngày</h2><ol><li><a href="#pick">Pick & Pack</a>: quét mã đơn trên tờ in, quét từng món cho vào hộp, quét lại mã đơn để kết thúc.</li><li><a href="#ship">Ship</a>: quét tem trên hộp khi giao shipper.</li><li>Cuối ngày: quản lý xem <a href="#phieu">phiếu xuất trong ngày</a>, trừ kho trên KiotViet rồi chốt. Hàng chuyển vào <a href="#khophu">kho phụ</a>.</li><li>Có kiện hoàn về: quét mã đơn ở <a href="#hoan">Hàng hoàn</a>.</li></ol>
      <h2>Thứ Hai</h2><ol><li>${me.role === 'admin' ? '<a href="#nhap">Đầu tuần</a>' : 'Đầu tuần'}: quản lý nhập file Shopee. Đơn hoàn thành ra khỏi kho phụ.</li><li>Chốt <a href="#phieu/hoan">phiếu cộng hàng hoàn</a>, cộng kho trên KiotViet.</li></ol>`);
  },

  async pick() {
    let o = null;
    view(`<h1>Pick & Pack</h1>${scanBox('Quét mã đơn hoặc mã hàng')}<div id="msg" class="msg first" role="status">Quét mã đơn trên tờ in từ Shopee để bắt đầu</div><div id="extra"></div><div id="body"></div>`);
    const total = () => o.items.reduce((n, i) => n + i.picked, 0);
    const mine = c => c === o.code || (o.tracking && c === o.tracking);
    const draw = () => {
      $('#extra').innerHTML = '';
      const packing = o && o.status === 'cho_pick';
      setStep(!packing ? 'Bước 1: quét mã đơn' : o.items.length ? 'Quét món tiếp, hoặc mã đơn để xong' : 'Bước 2: quét món hàng');
      $('#body').innerHTML = !o ? '' : `<div class="card"><b class="mono">${esc(o.code)}</b>${o.tracking && o.tracking !== o.code ? ` <span class="mute mono">${esc(o.tracking)}</span>` : ''}<br>${packing ? 'Đang đóng' : 'Đã đóng xong'}: <b>${total()} món</b></div>` +
        table(['#Số món','Hàng', ...(packing ? [''] : [])], o.items.map(i => `<tr><td class="n big">${i.picked}</td><td><b class="mono">${esc(i.sku)}</b><br>${esc(i.name)}</td>${packing ? `<td class="n"><button class="warn" style="white-space:nowrap" data-minus="${i.id}">Bớt 1</button></td>` : ''}</tr>`), 'Chưa có món nào.') +
        `<div class="row packbar">${packing ? '<button class="main" id="finish">Xong đơn</button><button id="leave">Để dở, làm đơn khác</button>' : '<button id="reopen">Mở lại để sửa</button>'}</div>`;
      on('[data-minus]', async b => { o = await api('/pack/minus', {order_id:o.id, item_id:+b.dataset.minus}); draw(); say(`Đã bớt 1 món. Còn ${total()} món`); focusCode(); });
      on('#finish', finish);
      on('#leave', () => { o = null; draw(); say('Quét mã đơn khác'); focusCode(); });
      on('#reopen', async () => { o = await api('/pack/reopen', {order_id:o.id}); draw(); say('Đơn đã mở lại. Quét thêm hoặc bớt món'); focusCode(); });
    };
    const finish = async () => { o = await api('/pack/finish', {order_id:o.id}); draw(); say(`XONG ĐƠN: ${total()} món. Dán tem rồi quét đơn tiếp theo`, 'ok'); focusCode(); };
    const add = async (code, force) => { const r = await api('/pack/scan', {order:o.code, code, force}); o = r.order; draw(); say(`${r.item}${r.count > 1 ? ` (món thứ ${r.count})` : ''}. Tổng ${r.total} món`, 'ok'); };
    draw();
    bindScan(async code => {
      const up = code.toUpperCase();
      $('#extra').innerHTML = '';
      if (o && o.status === 'cho_pick') {
        if (mine(up)) { if (camera && !o.items.length) return say('Đã nhận mã đơn này. Đưa máy sang món hàng'); return finish(); }
        try { return await add(code); }
        catch (e) {
          if (camera && !o.items.length && e.message.startsWith('ĐƠN ')) return say('Đã nhận mã đơn. Đưa máy sang món hàng'); // tờ in có nhiều mã nằm cạnh nhau
          if (e.data?.unknown) {
            $('#extra').innerHTML = `<div class="row"><button id="force">Đúng là hàng này, vẫn thêm ${esc(e.data.unknown)}</button></div>`;
            on('#force', () => add(e.data.unknown, true));
          }
          throw e;
        }
      }
      o = await api('/pack/open', {code}); draw();
      o.status === 'da_pick' ? say(`Đơn này đã đóng xong ${total()} món`, 'ok') : say(o.items.length ? `Đơn đang đóng dở, có ${total()} món. Quét tiếp` : 'Quét từng món cho vào hộp. Xong thì quét lại mã đơn này', 'ok');
    });
  },

  async ship() {
    setStep('Quét tem trên hộp');
    view(`<h1>Ship</h1>${scanBox('Quét tem trên hộp')}<div id="msg" class="msg first" role="status">Quét tem trên hộp trước khi giao shipper</div><div id="body"></div>`);
    const draw = async () => {
      const d = await api('/ship/today');
      if (!$('#body')) return;
      $('#body').innerHTML = fold(`Đã đóng, chưa ship: ${d.waiting.length}`, table(['Mã đơn hàng','Mã vận đơn','Đóng lúc','Người đóng'], d.waiting.map(o => `<tr><td class="mono">${esc(o.code)}</td><td class="mono">${esc(o.tracking)}</td><td>${when(o.picked_at)}</td><td>${esc(o.picked_by)}</td></tr>`), 'Không còn hộp nào chờ giao.'), true) +
        fold(`Đã ship hôm nay: ${d.shipped.length}`, table(['Mã đơn hàng','Mã vận đơn','Ship lúc','Người quét'], d.shipped.map(o => `<tr><td class="mono">${esc(o.code)}</td><td class="mono">${esc(o.tracking)}</td><td>${when(o.shipped_at)}</td><td>${esc(o.shipped_by)}</td></tr>`), 'Chưa có đơn nào.'));
    };
    bindScan(async code => { const o = await api('/ship/scan', {code}); say(`ĐÃ SHIP ${o.code} (${o.items.reduce((n,i) => n+i.qty, 0)} món)`, 'ok'); await draw(); });
    await draw();
  },

  async hoan() {
    setStep('Quét mã đơn hoàn');
    let o = null;
    view(`<h1>Nhận hàng hoàn</h1>${scanBox('Quét mã đơn hoàn')}<div id="msg" class="msg first" role="status">Quét tem của kiện hoàn, hoặc gõ mã đơn hàng</div><div id="body"></div>`);
    const draw = () => {
      $('#body').innerHTML = !o ? '' : `<div class="card"><b class="mono">${esc(o.code)}</b>${o.tracking && o.tracking !== o.code ? ` <span class="mute mono">${esc(o.tracking)}</span>` : ''}<br>Ship ngày ${when(o.shipped_at)}</div>
        <p>Mở kiện kiểm tra. Thiếu hoặc hư món nào thì sửa số rồi bấm Lưu.</p>` +
        table(['Hàng','#Nguyên vẹn','#Hư hỏng'], o.items.map(i => { const bad = i.damaged_open, good = i.returned - i.locked - bad;
          const box = (c, v, t) => `<input type="number" inputmode="numeric" min="0" max="${i.qty - i.locked}" value="${v}" data-i="${i.id}" data-c="${c}" style="width:72px" aria-label="${t} ${esc(i.sku)}">`;
          return `<tr><td><b class="mono">${esc(i.sku)}</b><br>${esc(i.name)}<br><span class="mute">Đã giao ${i.qty}${i.locked ? `, đã lên phiếu ${i.locked}` : ''}</span></td><td class="n">${box('tot', good, 'Nguyên vẹn')}</td><td class="n">${box('hong', bad, 'Hư hỏng')}</td></tr>`; })) +
        `<div class="row"><button class="main" id="save">Lưu số vừa sửa</button><button class="warn" id="undo">Quét nhầm, gỡ ra</button></div>`;
      on('#save', async () => {
        const items = {}; document.querySelectorAll('[data-i]').forEach(x => { (items[x.dataset.i] ??= {})[x.dataset.c] = x.value; });
        o = await api('/return/set', {order_id:o.id, items}); draw(); say(`ĐÃ LƯU: ${count()}`, 'ok'); focusCode();
      });
      on('#undo', async () => { if (!await ask(`Gỡ đơn ${o.code} khỏi hàng đã nhận?`, 'Gỡ ra')) return; await api('/return/undo', {order_id:o.id}); o = null; draw(); say('Đã gỡ. Quét kiện khác'); focusCode(); });
    };
    const count = () => { const all = o.items.reduce((n,i) => n + i.returned, 0), bad = o.items.reduce((n,i) => n + i.damaged, 0); return `${all} món về${bad ? `, trong đó ${bad} hư` : ''}`; };
    bindScan(async code => {
      const r = await api('/return/receive', {code}); o = r.order; draw();
      say(r.again ? `Đơn này đã nhận trước đó: ${count()}` : `ĐÃ NHẬN ${o.code}: ${count()}`, 'ok');
    });
  },

  async khophu() {
    const d = await api('/sub'), sum = k => d.lines.reduce((n,l) => n + l[k], 0);
    view(`<h1>Kho phụ</h1><p>Hàng đã trừ trên KiotViet nhưng chưa biết kết quả giao. Hiện có <b>${sum('going') + sum('back')} món</b>: ${sum('going')} đang giao, ${sum('back')} chờ hàng hoàn về.</p>
      <div class="row noprint"><button id="p">In</button><a class="btn" href="/api/sub/xlsx">Tải Excel</a></div>
      ${table(['Hàng','#Tổng','#Đang giao','#Chờ hoàn về'], d.lines.map(l => `<tr><td><b class="mono">${esc(l.sku)}</b><br>${esc(l.name)}</td><td class="n big">${l.going + l.back}</td><td class="n">${l.going}</td><td class="n">${l.back}</td></tr>`), 'Kho phụ đang trống. Hàng vào đây khi quản lý chốt phiếu giảm kho.')}
      <h2>Theo đơn</h2>${table(['Đơn','Hàng','#SL','#Số ngày'], d.rows.map(r => `<tr class="click" data-o="${r.order_id}"><td><span class="mono">${esc(r.code)}</span><br>${r.return_state ? tag('Chờ hoàn về','wait') : tag('Đang giao')}</td><td class="mono">${esc(r.sku)}</td><td class="n">${r.remain}</td><td class="n">${r.days}</td></tr>`), 'Không có đơn nào.')}`);
    $('#p').onclick = printPage; bindRows(() => pages.khophu());
  },

  async doisoat() {
    const d = await api('/reconcile');
    const open = ['Quá hạn','Về thiếu','Chưa về'], cls = {'Quá hạn':'bad','Về thiếu':'wait','Chưa về':'wait','Đã về đủ':'ok'};
    view(`<h1>Đối soát hàng hoàn</h1><div class="row"><select id="f" aria-label="Lọc kết quả"><option value="open">Chưa về đủ</option><option value="">Tất cả</option>${Object.keys(cls).concat('Đã đền bù').map(k => `<option>${k}</option>`).join('')}</select>
      <input id="q" placeholder="Tìm mã đơn, vận đơn, mã hàng"><a class="btn" href="/api/reconcile/xlsx">Tải Excel</a></div>
      ${me.role === 'admin' ? `<form class="row" id="days"><span>Quá hạn khi chờ quá</span><input type="number" min="1" max="365" value="${d.overdue_days}" style="width:90px" aria-label="Số ngày"><span>ngày</span><button>Lưu</button></form>` : ''}
      <div id="body"></div><p class="mute">Báo một đơn sẽ hoàn ở <a href="#donhang">Đơn hàng</a>. Đơn Shopee báo hoàn hoặc hủy sau khi ship tự vào đây khi nhập file đầu tuần.</p>`);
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
      $('#body').innerHTML = (d.total > d.rows.length ? `<p class="mute">Hiện ${d.rows.length} trong ${d.total} đơn. Gõ mã để tìm đơn khác.</p>` : '') + table(['Trạng thái','Mã đơn hàng','Mã vận đơn','#Số món','Ship lúc'], d.rows.map(o => `<tr class="click" data-o="${o.id}"><td>${tag(...STATUS[o.status])} ${o.return_state ? tag(...RSTATE[o.return_state]) : ''}</td><td class="mono">${esc(o.code)}</td><td class="mono">${esc(o.tracking) || '<span class="mute">Chưa có</span>'}</td><td class="n">${o.picked ?? 0}</td><td>${when(o.shipped_at)}</td></tr>`), 'Không có đơn nào.');
      bindRows(draw);
    };
    $('#f').onchange = $('#q').oninput = () => draw().catch(e => alertBox(e.message)); await draw();
  },

  async phieu(kind = 'giao') {
    const [d, all] = await Promise.all([api('/slips/draft/' + kind), api('/slips')]);
    const hoan = kind === 'hoan', total = d.lines.reduce((n,l) => n + l.qty + l.damaged, 0);
    const first = hoan || !d.links.length ? '' : d.links[0].at.slice(0,10), old = first && first < d.today ? when(first + ' 00:00').slice(0,10) : '';
    view(`<h1>Phiếu kiểm kho</h1><div class="row noprint"><a class="btn" href="#phieu/giao" ${hoan?'':'aria-current="page" style="border-color:var(--act);color:var(--act)"'}>Giảm hàng đã giao</a><a class="btn" href="#phieu/hoan" ${hoan?'aria-current="page" style="border-color:var(--act);color:var(--act)"':''}>Cộng hàng hoàn</a></div>
      <h2>${hoan ? 'Hàng hoàn chưa lên phiếu' : 'Hàng đã ship chưa lên phiếu'}</h2>${old ? `<p class="err">Có hàng ship từ ngày ${old}, chưa chốt phiếu của ngày đó.</p>` : ''}${d.lines.length ? `<p><b>${total} món</b>, ${new Set(d.links.map(x => x.code)).size} đơn. ${hoan ? 'Cộng' : 'Trừ'} số này trên KiotViet rồi chốt phiếu.</p><div class="row noprint"><button id="p">In để kiểm tra</button><a class="btn" href="/api/slips/draft/${kind}/xlsx">Tải Excel</a></div>` : ''}${slipLines(d.lines, hoan)}
      ${d.lines.length ? `<h2>Đơn liên kết</h2>${slipLinks(d.links, hoan)}<div class="row noprint">${me.role === 'admin' ? `<button class="main" id="close">Chốt phiếu ${total} món</button>` : '<span class="mute">Quản lý mới chốt được phiếu.</span>'}</div>` : ''}
      <div class="noprint"><h2>Phiếu đã chốt</h2>${table(['Số phiếu','Loại','#Số lượng','Chốt lúc','Người chốt'], all.map(s => `<tr class="click" data-s="${s.id}"><td><a href="#xemphieu/${s.id}">${esc(s.code)}</a></td><td>${s.kind==='giao'?'Giảm hàng đã giao':'Cộng hàng hoàn'}</td><td class="n">${s.qty}</td><td>${when(s.created_at)}</td><td>${esc(s.username)}</td></tr>`), 'Chưa có phiếu nào.')}</div>`);
    drawCodes(); if ($('#p')) $('#p').onclick = printPage;
    on('#close', async () => {
      if (!await ask(`Chốt phiếu ${total} món? ${hoan ? 'Hãy chắc là đã cộng kho trên KiotViet.' : 'Hãy chắc là đã trừ kho trên KiotViet. Hàng sẽ chuyển vào kho phụ.'} Phiếu đã chốt không sửa được.`, 'Chốt phiếu')) return;
      const s = await api(`/slips/${kind}/close`, {total}).catch(async e => { await pages.phieu(kind); throw e; });
      location.hash = 'xemphieu/' + s.id;
    });
    document.querySelectorAll('[data-s]').forEach(r => r.onclick = () => location.hash = 'xemphieu/' + r.dataset.s);
  },

  async xemphieu(id) {
    const s = await api('/slips/' + id), hoan = s.kind === 'hoan';
    view(`<h1>Phiếu ${esc(s.code)}</h1><p>${hoan ? 'Cộng hàng hoàn' : 'Giảm hàng đã giao'}. Chốt lúc ${when(s.created_at)} bởi ${esc(s.username)}.</p>
      <div class="row noprint"><button id="p">In phiếu</button><a class="btn" href="/api/slips/${s.id}/xlsx">Tải Excel</a><a class="btn" href="#phieu/${s.kind}">Quay lại</a></div>${slipLines(s.lines, hoan)}<h2>Đơn liên kết</h2>${slipLinks(s.links, hoan)}`);
    drawCodes(); $('#p').onclick = printPage;
  },

  async hanghoa() {
    const admin = me.role === 'admin';
    view(`<h1>Hàng hóa</h1><div class="row"><input id="q" placeholder="Tìm mã, tên, mã vạch">${admin ? '<button id="add">Thêm hàng</button><a class="btn" href="#nhap/products">Nhập từ file KiotViet</a>' : ''}</div><div id="body"></div>`);
    let turn = 0;
    const draw = async () => {
      const t = ++turn, d = await api('/products?q=' + encodeURIComponent($('#q').value));
      if (t !== turn || !$('#body')) return;
      $('#body').innerHTML = `<p class="mute">${d.total} mã hàng, ${d.no_barcode} mã chưa có mã vạch riêng.${!d.sync.on ? '' : d.sync.ok ? ` Tự cập nhật từ KiotViet mỗi đêm, lần gần nhất ${when(d.sync.ok)}: ${d.sync.new} mã mới.` : ' Tự cập nhật từ KiotViet mỗi đêm, chưa chạy lần nào.'}</p>${d.sync.on && d.sync.error ? `<p class="err">Lần cập nhật ${when(d.sync.tried)} bị lỗi, đang dùng danh sách cũ. Phần mềm tự thử lại sau 30 phút.</p>` : ''}` + table(['Mã hàng','Tên hàng','Mã vạch',''], d.rows.map((p,i) => `<tr><td class="mono"><b>${esc(p.sku)}</b></td><td>${esc(p.name)}</td><td class="mono">${esc(p.barcode) || '<span class="mute">Chưa có</span>'}</td><td><div class="row" style="margin:0;flex-wrap:nowrap"><button data-l="${i}">In tem</button>${admin ? `<button data-e="${i}">Sửa</button>` : ''}</div></td></tr>`), 'Không có mã hàng nào.');
      document.querySelectorAll('[data-e]').forEach(b => b.onclick = () => edit(d.rows[b.dataset.e]));
      document.querySelectorAll('[data-l]').forEach(b => b.onclick = () => label(d.rows[b.dataset.l]));
    };
    const edit = p => {
      const m = modal(`<form><h2>${p ? 'Sửa hàng' : 'Thêm hàng'}</h2><label>Mã hàng<input name="sku" required value="${esc(p?.sku)}" ${p?'readonly':''}></label><label>Tên hàng<input name="name" value="${esc(p?.name)}"></label><label>Mã vạch<input name="barcode" value="${esc(p?.barcode)}"></label><p class="err"></p><div class="row"><button class="main">Lưu</button><button type="button" data-x>Hủy</button></div></form>`);
      // Máy quét gửi Enter sau mã vạch: không để nó lưu form khi đang nhập dở.
      m.querySelector('[name=barcode]').onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); m.querySelector('button.main').focus(); } };
      m.querySelector('form').onsubmit = async e => { e.preventDefault(); try { await api('/products', Object.fromEntries(new FormData(e.target))); m.close(); draw(); } catch (x) { m.querySelector('.err').textContent = x.message; } };
    };
    const label = p => {
      const m = modal(`<form><h2>In tem ${esc(p.sku)}</h2><label>Số tem<input name="n" type="number" min="1" max="500" value="1"></label><p class="mute">Tem khổ 50 x 30 mm. Hàng chưa có mã vạch sẽ được cấp mã nội bộ.</p><p class="err"></p><div class="row"><button class="main">In</button><button type="button" data-x>Hủy</button></div></form>`);
      m.querySelector('form').onsubmit = async e => { e.preventDefault(); try {
        await needBarcode().catch(() => { throw new Error('Không tải được phần in tem. Kiểm tra mạng rồi thử lại.'); });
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

  async nhap(kind = 'orders') {
    const week = kind !== 'products', k = week ? 'orders' : 'products';
    const s = week ? await api('/summary') : null;
    view(week ? `<h1>Đầu tuần</h1>
      <div class="card"><h2 style="margin-top:0">1. Nhập file đơn Shopee</h2><p class="mute">Tải file .xlsx từ Kênh Người Bán, chọn khoảng ngày đủ dài để có cả các đơn còn trong kho phụ. Phần mềm chỉ lưu mã đơn, mã vận đơn và trạng thái, không lưu tên, số điện thoại hay địa chỉ khách.</p><input type="file" accept=".xlsx,.csv" aria-label="File đơn Shopee"><div id="map"></div></div>
      <div class="card"><h2 style="margin-top:0">2. Cộng hàng hoàn vào kho</h2><p><span id="n1">${s.return_no_slip}</span> món hoàn đã quét về, chưa lên phiếu.</p><a class="btn" href="#phieu/hoan">Mở phiếu cộng hàng hoàn</a></div>
      <div class="card"><h2 style="margin-top:0">3. Xem hàng hoàn chưa về</h2><p><span id="n2">${s.missing}</span> món chưa về, trong đó <span id="n3">${s.overdue}</span> món quá hạn.</p><a class="btn" href="#doisoat">Mở đối soát</a></div>`
      : `<h1>Nhập danh sách hàng</h1><div class="card"><p class="mute">Xuất danh sách hàng hóa từ KiotViet rồi chọn file ở đây. Hàng mới được tự cập nhật mỗi đêm, chỉ cần nhập file khi muốn có hàng mới ngay trong ngày. Nhập lại không bị trùng.</p><input type="file" accept=".xlsx,.csv" aria-label="File hàng hóa"><div id="map"></div></div>`);
    const inp = $('input[type=file]'), box = $('#map');
    inp.onchange = async () => {
      const file = inp.files[0]; if (!file) return;
      const fd = () => { const f = new FormData(); f.append('file', file); return f; };
      box.innerHTML = '<p>Đang đọc file…</p>';
      try {
        const p = await api(`/import/${k}/preview`, fd());
        box.innerHTML = `<p>${p.more ? 'Hơn ' : ''}${p.count} dòng. Kiểm tra cột rồi bấm Nhập.</p>${p.fields.map(f => `<label>${esc(f.label)}${f.required?' *':''}<select data-f="${f.id}"><option value="">Không có</option>${p.head.map((h,i) => `<option value="${i}" ${i===f.col?'selected':''}>${esc(h || 'Cột ' + (i+1))}</option>`).join('')}</select>${f.sample ? `<span class="mute" style="font-weight:400">Ví dụ: ${esc(f.sample.slice(0,80))}</span>` : ''}</label>`).join('')}<button class="main">Nhập</button><div class="out"></div>`;
        const b = box.querySelector('button');
        b.onclick = async () => { b.disabled = true; const f = fd(), out = box.querySelector('.out'); box.querySelectorAll('[data-f]').forEach(x => f.append(x.dataset.f, x.value));
          out.innerHTML = '<p>Đang nhập…</p>';
          try { const r = await api('/import/' + k, f); out.innerHTML = week ? weekResult(r) : `<p><b>Đã nhập ${r.count} mã hàng.</b></p>`;
            if (week) { const x = await api('/summary'); $('#n1').textContent = x.return_no_slip; $('#n2').textContent = x.missing; $('#n3').textContent = x.overdue; } }
          catch (e) { out.innerHTML = `<p class="err">${esc(e.message)}</p>`; b.disabled = false; } };
      } catch (e) { box.innerHTML = `<p class="err">${esc(e.message)}</p>`; }
    };
  },

  async taikhoan() {
    const admin = me.role === 'admin', list = admin ? await api('/users') : [];
    view(`<h1>Tài khoản</h1><form class="card" id="pw"><h2 style="margin-top:0">Đổi mật khẩu của ${esc(me.username)}</h2><label>Mật khẩu hiện tại<input type="password" name="old" autocomplete="current-password" required></label><label>Mật khẩu mới<input type="password" name="new" minlength="8" autocomplete="new-password" required></label><p class="err"></p><button class="main">Đổi mật khẩu</button></form>
      ${admin ? `<h2>Nhân viên</h2>${table(['Tên','Quyền','Trạng thái',''], list.map(u => `<tr><td>${esc(u.username)}</td><td>${u.role==='admin'?'Quản lý':'Nhân viên'}</td><td>${u.active?tag('Đang dùng','ok'):tag('Đã khóa','bad')}</td><td>${u.active && u.username!==me.username?`<button class="warn" data-off="${u.id}">Khóa</button>`:''}</td></tr>`))}
      <form class="card" id="nu"><h2 style="margin-top:0">Thêm nhân viên hoặc đặt lại mật khẩu</h2><label>Tên đăng nhập<input name="username" autocomplete="off" required></label><label>Mật khẩu<input type="password" name="password" minlength="8" autocomplete="new-password" required></label><label>Quyền<select name="role"><option value="staff">Nhân viên: quét đóng gói, ship, hoàn</option><option value="admin">Quản lý: thêm nhập file, chốt phiếu, tài khoản</option></select></label><p class="err"></p><button class="main">Lưu</button></form>` : ''}<div class="row"><button id="out">Đăng xuất</button></div>`);
    const form = (id, path, done) => { if ($(id)) $(id).onsubmit = async e => { e.preventDefault(); const er = e.target.querySelector('.err'); try { await api(path, Object.fromEntries(new FormData(e.target))); await done(); } catch (x) { er.textContent = x.message; } }; };
    form('#pw', '/password', () => { $('#pw').reset(); alertBox('Đã đổi mật khẩu.'); }); form('#nu', '/users', () => pages.taikhoan());
    on('[data-off]', async b => { await api(`/users/${b.dataset.off}/off`, {}); pages.taikhoan(); });
    on('#out', async () => { await api('/logout', {}); me = null; login(); });
  },
};
const printPage = () => { document.body.classList.add('slip-print'); print(); document.body.classList.remove('slip-print'); };
const needBarcode = async () => { if (!window.JsBarcode) await script('/static/vendor/jsbarcode.min.js' + VER); };
// Mã vạch trên phiếu để cầm súng quét thẳng từ màn hình vào KiotViet. Chỉ máy tính mới tải và vẽ.
async function drawCodes() {
  if (!desk.matches || !$('.bc:empty')) return;
  const ok = await needBarcode().then(() => true, () => false), dpr = devicePixelRatio || 1;
  const width = Math.max(2, Math.round(2 * dpr)) / dpr; // vạch trúng điểm ảnh, súng dễ đọc
  document.querySelectorAll('.bc:empty').forEach(d => {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    try { if (!ok) throw 0; JsBarcode(svg, d.dataset.bc, {format:'CODE128', width, height:46, fontSize:14, textMargin:1, margin:0, marginLeft:10 * width, marginRight:10 * width}); d.append(svg); }
    catch { d.innerHTML = `<span class="mute">${ok ? 'Mã này không có mã vạch, hãy gõ tay' : 'Không tải được mã vạch, hãy tải lại trang'}</span>`; }
  });
}
desk.onchange = drawCodes;
const slipLines = (l, hoan) => table(['Mã hàng','Tên hàng', hoan ? '#Cộng lại' : '#Số xuất', ...(hoan ? ['#Hư hỏng'] : [])], l.map(x => `<tr><td class="mono"><b>${esc(x.sku)}</b><div class="bc" data-bc="${esc(x.barcode)}"></div></td><td>${esc(x.name)}</td><td class="n big">${x.qty}</td>${hoan ? `<td class="n">${x.damaged}</td>` : ''}</tr>`), 'Không có hàng nào chờ lên phiếu.');
const listOf = (a, t) => a.length ? `<li class="err">${a.length} ${t} <span class="mono" style="font-weight:400">${esc(a.slice(0,50).join(', '))}${a.length > 50 ? '…' : ''}</span></li>` : '';
const weekResult = r => `<p><b>File có ${r.count} đơn, khớp ${r.matched} đơn đã quét.</b></p><ul>
  <li>${r.done} đơn giao thành công, trừ ${r.done_qty} món khỏi <a href="#khophu">kho phụ</a>.</li>
  <li>${r.to_return} đơn mới báo hoàn hoặc giao không thành công, đang <a href="#doisoat">chờ hàng về</a>.</li>
  <li>${r.going} đơn chưa hoàn thành, giữ lại trong kho phụ.</li>
  ${r.cancelled ? `<li>${r.cancelled} đơn hủy trước khi ship.</li>` : ''}
  ${listOf(r.qty_diff, 'đơn có số món quét khác Shopee, hãy kiểm tra:')}${listOf(r.not_shipped, 'đơn Shopee báo đã giao nhưng chưa quét Ship:')}
  ${listOf(r.not_scanned, 'đơn Shopee báo đã giao nhưng chưa từng quét ở đây:')}${listOf(r.twice, 'đơn bị quét thành hai lần bằng hai mã khác nhau:')}</ul>
  <p class="mute">Trạng thái trong file: ${esc(Object.entries(r.statuses).map(([k,v]) => `${k} (${v})`).join('; '))}</p>`;
const slipLinks = (l, hoan) => table(['Đơn','Hàng','#SL', hoan ? 'Nhận về' : 'Ship lúc'], l.map(x => `<tr><td><b class="mono">${esc(x.code)}</b>${x.tracking && x.tracking !== x.code ? `<br><span class="mute mono">${esc(x.tracking)}</span>` : ''}</td><td class="mono">${esc(x.sku)}</td><td class="n">${x.qty}</td><td>${hoan ? (x.condition==='tot'?tag('Nguyên vẹn','ok'):tag('Hư hỏng','bad')) + '<br>' : ''}${when(x.at)}</td></tr>`));
const bindRows = again => document.querySelectorAll('[data-o]').forEach(r => { r.tabIndex = 0; r.onclick = () => orderBox(r.dataset.o, again).catch(e => alertBox(e.message)); r.onkeydown = e => { if (e.key === 'Enter') r.onclick(); }; });

async function orderBox(id, again) {
  const o = await api('/orders/' + id), admin = me.role === 'admin', shipped = o.status === 'da_ship';
  const m = modal(`<h2 style="margin-top:0">Đơn ${esc(o.code)}</h2><p>${tag(...STATUS[o.status])} ${o.return_state ? tag(...RSTATE[o.return_state]) : ''} <span class="mute mono">${esc(o.tracking)}</span></p>
    ${table(['Mã hàng','Tên hàng','#SL','#Đã về', ...(shipped ? ['SL sẽ hoàn'] : [])], o.items.map(i => `<tr><td class="mono">${esc(i.sku)}</td><td>${esc(i.name)}</td><td class="n">${i.qty}</td><td class="n">${i.returned}</td>${shipped ? `<td><input type="number" min="0" max="${i.qty}" value="${i.return_qty ?? i.qty}" data-i="${i.id}" style="width:80px" aria-label="Số lượng sẽ hoàn"></td>` : ''}</tr>`))}
    <p class="err"></p><div class="row">${shipped ? `<button class="main" data-m="cho_ve">${o.return_state==='cho_ve'?'Lưu số lượng hoàn':'Báo hoàn'}</button>${o.return_state==='cho_ve'?'<button data-m="den_bu">Đã đền bù</button>':''}${o.return_state?'<button data-m="">Gỡ báo hoàn</button>':''}${admin?'<button class="warn" data-a="/ship/undo">Gỡ ship</button>':''}` : admin && o.status !== 'huy' ? `<button class="warn" data-a="/orders/${o.id}/cancel">Hủy đơn</button>` : ''}<button data-x>Đóng</button></div>
    <h2>Lịch sử</h2>${table(['Lúc','Người','Việc','Chi tiết'], o.events.map(e => `<tr><td>${when(e.at)}</td><td>${esc(e.username)}</td><td>${esc(e.action)}</td><td class="mono">${esc(e.detail)}</td></tr>`), 'Chưa có.')}`);
  const act = async fn => { try { await fn(); m.close(); await again?.(); } catch (e) { m.querySelector('.err').textContent = e.message; } };
  m.querySelectorAll('[data-m]').forEach(b => b.onclick = () => act(() => api('/return/mark', {order_id:o.id, state:b.dataset.m || null, qty:Object.fromEntries([...m.querySelectorAll('[data-i]')].map(i => [i.dataset.i, i.value]))})));
  m.querySelectorAll('[data-a]').forEach(b => b.onclick = async () => { if (await ask(b.textContent + ' ' + o.code + '?', b.textContent)) act(() => api(b.dataset.a, {order_id:o.id})); });
}

function login() {
  stopCam(); document.querySelectorAll('dialog').forEach(d => d.close());
  $('#app').innerHTML = `<main><form class="card login">${LOGO}<h1>Kho Shopee</h1><label>Tên đăng nhập<input name="username" autocomplete="username" autocapitalize="none" required autofocus></label><label>Mật khẩu<input type="password" name="password" autocomplete="current-password" required></label><p class="err" role="alert"></p><button class="main">Đăng nhập</button></form></main>`;
  $('form').onsubmit = async e => { e.preventDefault(); try { me = await api('/login', Object.fromEntries(new FormData(e.target))); shell(); } catch (x) { $('.err').textContent = x.message; } };
}
const NAMES = {tongquan:'Tổng quan', pick:'Pick & Pack', ship:'Ship', phieu:'Phiếu kho', khophu:'Kho phụ', hoan:'Hàng hoàn', nhap:'Đầu tuần', doisoat:'Đối soát', donhang:'Đơn hàng', hanghoa:'Hàng hóa', taikhoan:'Tài khoản'};
/* Màn hình chính trên điện thoại: thứ tự nút, và số việc đang chờ (trường trong /summary) hiện ở góc nút. */
const TILES = [['pick','cho_pick','đơn đóng dở'],['ship','da_pick','hộp chờ ship'],['hoan'],['phieu','ship_no_slip','đơn chưa lên phiếu'],['khophu'],['nhap','return_no_slip','món hoàn chờ cộng kho'],['doisoat','overdue','món quá hạn'],['donhang'],['hanghoa']];
const ICONS = ['pick','ship','hoan','phieu','khophu','nhap','doisoat','donhang','hanghoa','taikhoan']; // thứ tự trong icon-1.webp
const mayOpen = k => k !== 'nhap' || me.role === 'admin';
function home() {
  const list = TILES.filter(([k]) => mayOpen(k)); if (list.length < 9) list.push(['taikhoan']);
  view(`<div class="tiles">${list.map(([k]) => `<a href="#${k}" data-t="${k}"><i style="background-position:${ICONS.indexOf(k) * 100 / (ICONS.length - 1)}% 0"></i>${NAMES[k]}</a>`).join('')}</div>`);
  api('/summary').then(s => { for (const [k, f, t] of list) { const a = $(`.tiles [data-t="${k}"]`); if (a && s[f]) { a.insertAdjacentHTML('beforeend', `<b>${s[f] > 99 ? '99+' : s[f]}</b>`); a.setAttribute('aria-label', `${NAMES[k]}, ${s[f]} ${t}`); } } }).catch(() => {});
  if (phone && camSaved()) setTimeout(() => getReader().catch(() => {}), 600); // tải sẵn bộ đọc mã, vào trang quét là dùng được ngay
}
small.addEventListener('change', () => { if (me) route(); });
function shell() {
  const nav = ['tongquan','pick','ship','phieu','khophu','hoan','nhap','doisoat','donhang','hanghoa'].filter(mayOpen);
  $('#app').innerHTML = `<header><nav>${nav.map(k => `<a href="#${k}" data-n="${k}">${NAMES[k]}</a>`).join('')}<a class="end" href="#taikhoan" data-n="taikhoan">${esc(me.username)}</a></nav>
    <div class="bar"><a id="back" href="#tongquan" aria-label="Quay lại"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 4 7 12l8 8" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/></svg></a>${LOGO}<b id="ttl"></b><a href="#taikhoan">${esc(me.username)}</a></div></header><main></main>`;
  route();
}
async function route() {
  if (!me) return;
  pauseCam(); document.querySelectorAll('dialog').forEach(d => d.close());
  let [p, arg] = location.hash.slice(1).split('/'); if (!Object.hasOwn(pages, p) || (p === 'nhap' && me.role !== 'admin')) p = 'tongquan';
  document.querySelectorAll('[data-n]').forEach(a => a.classList.toggle('on', a.dataset.n === (p === 'xemphieu' ? 'phieu' : p === 'nhap' && arg === 'products' ? 'hanghoa' : p)));
  $('#ttl').textContent = p === 'tongquan' ? 'Kho Shopee' : p === 'xemphieu' ? 'Phiếu kho' : p === 'nhap' && arg === 'products' ? 'Nhập hàng hóa' : NAMES[p];
  $('#back').href = p === 'xemphieu' ? '#phieu' : p === 'nhap' && arg === 'products' ? '#hanghoa' : '#tongquan';
  document.body.classList.toggle('home', p === 'tongquan'); document.body.classList.toggle('sub', p === 'xemphieu');
  scrollTo(0, 0);
  try { await pages[p](arg); } catch (e) { if (me) view(`<p class="err">${esc(e.message)}</p>`); }
  if (!camera && !camSaved() || !$('#cam')) stopCam(); // chuyển giữa các trang quét thì camera vẫn mở
}
addEventListener('hashchange', route);
api('/me').then(u => { me = u; shell(); }).catch(login);
