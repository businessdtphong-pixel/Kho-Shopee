"""Kho Shopee: quét đóng gói, quét ship, phiếu kiểm kho, kho phụ, hàng hoàn, đối soát."""
import csv
import datetime as dt
import gzip
import hashlib
import hmac
import io
import json
import os
import re
import secrets
import sqlite3
import tempfile
import threading
import time
import unicodedata
import urllib.request
from contextlib import contextmanager
from functools import wraps

from flask import Flask, g, jsonify, request, send_file, session
from openpyxl import Workbook, load_workbook
from werkzeug.security import check_password_hash, generate_password_hash

DATA = os.environ.get("DATA_DIR", os.path.join(os.path.dirname(__file__), "..", "data"))
DB = os.path.join(DATA, "kho.db")
TZ = dt.timezone(dt.timedelta(hours=7))
MIN_PASSWORD = 8
# Chỉ là dấu vân tay SHA-256 của khóa tải sao lưu. Khóa thật nằm trên máy quản lý, không nằm trong mã.
BACKUP_KEY_SHA256 = "c06b5d9617daf059bb7bb77593e37a95ab10560fdfeb93ec0ebdd9737d17059a"

SCHEMA = """
CREATE TABLE IF NOT EXISTS users(
  id INTEGER PRIMARY KEY, username TEXT UNIQUE NOT NULL, pw TEXT NOT NULL,
  role TEXT NOT NULL CHECK(role IN('admin','staff')), active INTEGER NOT NULL DEFAULT 1);
CREATE TABLE IF NOT EXISTS settings(key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS products(
  id INTEGER PRIMARY KEY, sku TEXT UNIQUE NOT NULL, name TEXT NOT NULL DEFAULT '',
  barcode TEXT UNIQUE, stock INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS orders(
  id INTEGER PRIMARY KEY, code TEXT UNIQUE NOT NULL, tracking TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'cho_pick' CHECK(status IN('cho_pick','da_pick','da_ship','huy')),
  shopee_status TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL,
  picked_at TEXT, picked_by TEXT, shipped_at TEXT, shipped_by TEXT,
  return_state TEXT CHECK(return_state IN('cho_ve','den_bu')), return_at TEXT,
  done_at TEXT, return_scan INTEGER NOT NULL DEFAULT 0);
CREATE INDEX IF NOT EXISTS orders_tracking ON orders(tracking);
CREATE INDEX IF NOT EXISTS orders_status ON orders(status);
CREATE TABLE IF NOT EXISTS slips(
  id INTEGER PRIMARY KEY, code TEXT UNIQUE NOT NULL,
  kind TEXT NOT NULL CHECK(kind IN('giao','hoan')), created_at TEXT NOT NULL, username TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS slip_lines(
  slip_id INTEGER NOT NULL REFERENCES slips(id), sku TEXT NOT NULL, name TEXT NOT NULL,
  qty INTEGER NOT NULL, damaged INTEGER NOT NULL DEFAULT 0,
  before INTEGER NOT NULL, after INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS items(
  id INTEGER PRIMARY KEY, order_id INTEGER NOT NULL REFERENCES orders(id),
  sku TEXT NOT NULL, name TEXT NOT NULL DEFAULT '', qty INTEGER NOT NULL CHECK(qty>0),
  picked INTEGER NOT NULL DEFAULT 0, return_qty INTEGER,
  slip_id INTEGER REFERENCES slips(id), UNIQUE(order_id,sku));
CREATE INDEX IF NOT EXISTS items_slip ON items(slip_id);
CREATE TABLE IF NOT EXISTS returns(
  id INTEGER PRIMARY KEY, item_id INTEGER NOT NULL REFERENCES items(id),
  qty INTEGER NOT NULL CHECK(qty>0), condition TEXT NOT NULL CHECK(condition IN('tot','hong')),
  created_at TEXT NOT NULL, username TEXT NOT NULL, slip_id INTEGER REFERENCES slips(id));
CREATE INDEX IF NOT EXISTS returns_item ON returns(item_id);
CREATE TABLE IF NOT EXISTS events(
  id INTEGER PRIMARY KEY, at TEXT NOT NULL, username TEXT NOT NULL,
  order_id INTEGER, action TEXT NOT NULL, detail TEXT NOT NULL DEFAULT '');
CREATE INDEX IF NOT EXISTS events_order ON events(order_id);
"""


class Err(Exception):
    def __init__(self, message, status=400, **extra):
        super().__init__(message)
        self.message, self.status, self.extra = message, status, extra


def now():
    return dt.datetime.now(TZ).strftime("%Y-%m-%d %H:%M:%S")


def vn(t):
    return f"{t[11:16]} ngày {t[8:10]}/{t[5:7]}/{t[:4]}"


def today():
    return now()[:10]


def connect():
    con = sqlite3.connect(DB, timeout=15, isolation_level=None)
    con.row_factory = sqlite3.Row
    con.execute("PRAGMA foreign_keys=ON")
    return con


def db():
    if "db" not in g:
        g.db = connect()
    return g.db


@contextmanager
def write():
    """Khóa ghi ngay từ đầu, để hai người quét cùng lúc không ghi đè nhau."""
    con = db()
    con.execute("BEGIN IMMEDIATE")
    try:
        yield con
        con.execute("COMMIT")
    except BaseException:
        con.execute("ROLLBACK")
        raise


def rows(sql, *args):
    return [dict(r) for r in db().execute(sql, args)]


def one(sql, *args):
    r = db().execute(sql, args).fetchone()
    return dict(r) if r else None


def log(action, order_id=None, detail=""):
    db().execute("INSERT INTO events(at,username,order_id,action,detail) VALUES(?,?,?,?,?)",
                 (now(), g.user["username"], order_id, action, detail))


def init():
    os.makedirs(DATA, exist_ok=True)
    existed = os.path.exists(DB)
    con = connect()
    con.execute("PRAGMA journal_mode=WAL")
    con.executescript(SCHEMA)
    have = {r["name"] for r in con.execute("PRAGMA table_info(orders)")}
    for col, typ in (("done_at", "TEXT"), ("return_scan", "INTEGER NOT NULL DEFAULT 0")):
        if col not in have:
            con.execute(f"ALTER TABLE orders ADD COLUMN {col} {typ}")
    count = con.execute("SELECT (SELECT COUNT(*) FROM orders), (SELECT COUNT(*) FROM users)").fetchone()
    print(f"Mở dữ liệu có sẵn: {count[0]} đơn, {count[1]} tài khoản." if existed else "Tạo dữ liệu mới.", flush=True)
    con.execute("INSERT OR IGNORE INTO settings VALUES('overdue_days','10')")
    if not con.execute("SELECT 1 FROM users").fetchone():
        pw = os.environ.get("ADMIN_PASSWORD", "")
        if len(pw) < MIN_PASSWORD:
            # Web vẫn chạy nhưng chưa ai đăng nhập được, cho tới khi đặt biến này và triển khai lại.
            print(f"CHƯA CÓ TÀI KHOẢN ADMIN: hãy đặt ADMIN_PASSWORD (ít nhất {MIN_PASSWORD} ký tự) rồi triển khai lại.", flush=True)
        else:
            con.execute("INSERT INTO users(username,pw,role) VALUES('admin',?,'admin')", (generate_password_hash(pw),))
            print("Đã tạo tài khoản admin.", flush=True)
    con.close()
    path = os.path.join(DATA, "secret.key")
    if not os.path.exists(path):
        fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
        with os.fdopen(fd, "w") as f:
            f.write(secrets.token_hex(32))
    with open(path) as f:
        return f.read().strip()


def backup_once():
    folder = os.path.join(DATA, "backup")
    os.makedirs(folder, exist_ok=True)
    target = os.path.join(folder, f"kho-{today()}.db")
    if os.path.exists(target):
        return
    src, dst = connect(), sqlite3.connect(target + ".tmp")
    src.backup(dst)
    dst.close()
    src.close()
    os.replace(target + ".tmp", target)
    for old in sorted(f for f in os.listdir(folder) if f.endswith(".db"))[:-30]:
        os.remove(os.path.join(folder, old))


def backup_loop():
    while True:
        try:
            backup_once()
        except Exception as e:  # sao lưu lỗi không được làm dừng ứng dụng
            print("Sao lưu lỗi:", e, flush=True)
        time.sleep(3600)


# ---------- Tự cập nhật hàng hóa ----------
# Mỗi đêm KiotViet Master chép xong khoảng 2 giờ sáng. Phần mềm lấy danh mục từ địa chỉ HANG_HOA_URL lúc 3 giờ 40,
# lỗi thì 30 phút sau thử lại cho tới khi được. Không đặt HANG_HOA_URL thì tắt.
SYNC_URL = os.environ.get("HANG_HOA_URL", "").strip()
SYNC_FROM = "03:40"


def sync_key():
    """Khóa tự tạo, chỉ nằm trong thư mục dữ liệu. Bên cho dữ liệu chỉ giữ dấu vân tay SHA-256."""
    path = os.path.join(DATA, "hang-hoa.key")
    if not os.path.exists(path):
        fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
        with os.fdopen(fd, "w") as f:
            f.write(secrets.token_hex(32))
    with open(path) as f:
        return f.read().strip()


def sync_fetch():
    req = urllib.request.Request(SYNC_URL, headers={"X-Kho-Key": sync_key(), "Accept-Encoding": "gzip", "User-Agent": "kho"})
    with urllib.request.urlopen(req, timeout=90) as r:
        data = r.read()
    d = json.loads(gzip.decompress(data) if data[:2] == b"\x1f\x8b" else data)
    return d["at"], d["rows"]


def sync_merge(con, data):
    """Thêm hàng mới, sửa tên và mã vạch đã đổi. Không bao giờ xóa hàng. Trả về số hàng mới và số hàng đổi."""
    src, bars, twice = {}, {}, set()
    for sku, name, bc in data:
        sku, bc = str(sku).strip().upper(), str(bc or "").strip().upper()
        if not sku or len(sku) > 200:
            continue
        src[sku] = (" ".join(str(name or "").split()), bc)
        if bc and bars.setdefault(bc, sku) != sku:
            twice.add(bc)  # một mã vạch cho hai hàng: để trống, không đoán
    have = {r["sku"]: (r["name"], r["barcode"] or "") for r in con.execute("SELECT sku,name,barcode FROM products")}
    if len(src) < 0.8 * len(have):
        raise ValueError(f"danh mục lấy về chỉ có {len(src)} mã, đang có {len(have)}: giữ danh sách cũ")
    owner = {b: s for s, (_, b) in have.items() if b}
    new, changed = [], []
    for sku, (name, bc) in src.items():
        old = have.get(sku)
        if bc in twice:
            bc = ""
        if bc and owner.get(bc, sku) not in src:
            bc = ""  # mã vạch đang thuộc hàng tự thêm trong phần mềm
        if old is None:
            new.append((sku, name, bc))
        else:
            keep = old[1] if not bc and old[1] not in twice else bc  # nguồn không có mã vạch thì giữ mã đang dùng
            if (name or old[0], keep) != old:
                changed.append((sku, name or old[0], keep))
    con.executemany("UPDATE products SET barcode=NULL WHERE sku=?", [(s,) for s, _, _ in changed])
    con.executemany("INSERT INTO products(sku,name) VALUES(?,?)", [(s, n) for s, n, _ in new])
    con.executemany("UPDATE products SET name=? WHERE sku=?", [(n, s) for s, n, _ in changed])
    skipped = 0
    for s, _, b in new + changed:
        if b:
            skipped += con.execute("UPDATE OR IGNORE products SET barcode=? WHERE sku=?", (b, s)).rowcount == 0
    return len(new), len(changed), skipped


def sync_state(con):
    r = con.execute("SELECT value FROM settings WHERE key='hang_hoa'").fetchone()
    return json.loads(r["value"]) if r else {}


def sync_once():
    con = connect()
    try:
        st = sync_state(con)
        st["tried"] = now()
        try:
            at, data = sync_fetch()
            con.execute("BEGIN IMMEDIATE")
            n, c, skipped = sync_merge(con, data)
            st.update(ok=now(), source_at=at, new=n, changed=c, error="")
            if n or c:
                con.execute("INSERT INTO events(at,username,action,detail) VALUES(?,'tự động','Cập nhật hàng hóa',?)", (now(), f"{n} mã mới, {c} mã đổi"))
            print(f"Cập nhật hàng hóa: {len(data)} mã trong danh mục, {n} mã mới, {c} mã đổi, {skipped} mã vạch bỏ qua.", flush=True)
        except Exception as e:  # lỗi thì giữ nguyên danh sách cũ
            if con.in_transaction:
                con.execute("ROLLBACK")
            st["error"] = str(e)[:200]
            print("Cập nhật hàng hóa lỗi, giữ danh sách cũ:", e, flush=True)
        con.execute("INSERT INTO settings VALUES('hang_hoa',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value", (json.dumps(st),))
        if con.in_transaction:
            con.execute("COMMIT")
        return st
    finally:
        con.close()


def sync_due(st, t):
    """Đến 3 giờ 40 mà hôm nay chưa lấy được thì lấy, mỗi lần thử cách nhau 30 phút."""
    if t[11:16] < SYNC_FROM or st.get("ok", "") >= f"{t[:10]} {SYNC_FROM}":
        return False
    last = st.get("tried")
    return not last or (dt.datetime.fromisoformat(t) - dt.datetime.fromisoformat(last)).total_seconds() >= 1800


def sync_loop():
    print("Dấu vân tay khóa lấy hàng hóa:", hashlib.sha256(sync_key().encode()).hexdigest(), flush=True)
    while True:
        try:
            con = connect()
            st = sync_state(con)
            con.close()
            if sync_due(st, now()):
                sync_once()
        except Exception as e:
            print("Vòng cập nhật hàng hóa lỗi:", e, flush=True)
        time.sleep(300)


app = Flask(__name__, static_folder=None)
app.json.sort_keys = False
app.config.update(
    MAX_CONTENT_LENGTH=20 * 1024 * 1024,
    SESSION_COOKIE_HTTPONLY=True,
    SESSION_COOKIE_SAMESITE="Strict",
    SESSION_COOKIE_SECURE=os.environ.get("COOKIE_SECURE", "1") == "1",
    PERMANENT_SESSION_LIFETIME=dt.timedelta(days=14),
)


@app.teardown_appcontext
def close(_):
    con = g.pop("db", None)
    if con:
        con.close()


@app.errorhandler(Err)
def on_err(e):
    return jsonify(error=e.message, **e.extra), e.status


@app.errorhandler(413)
def too_big(_):
    return jsonify(error="File lớn hơn 20 MB."), 413


@app.after_request
def headers(r):
    r.headers["Content-Security-Policy"] = (
        "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; img-src 'self' data: blob:; media-src 'self' blob:; "
        "style-src 'self' 'unsafe-inline'; frame-ancestors 'none'")
    r.headers["X-Content-Type-Options"] = "nosniff"
    r.headers["Referrer-Policy"] = "no-referrer"
    if request.path.startswith("/api/"):
        r.headers["Cache-Control"] = "no-store"
        if r.is_json and "gzip" in request.headers.get("Accept-Encoding", "") and r.content_length and r.content_length > 1400:
            r.set_data(gzip.compress(r.get_data(), 5))
            r.headers["Content-Encoding"] = "gzip"
            r.headers["Vary"] = "Accept-Encoding, Cookie"
    return r


def body():
    d = request.get_json(silent=True)
    return d if isinstance(d, dict) else {}


def api(path, method="GET", admin=False, public=False):
    def deco(fn):
        @wraps(fn)
        def inner(*a, **k):
            # Trang web khác không gửi được header này, nên không giả lệnh được.
            if method != "GET" and request.headers.get("X-App") != "kho":
                raise Err("Yêu cầu không hợp lệ.", 403)
            if not public:
                u = one("SELECT * FROM users WHERE id=? AND active=1", session.get("uid"))
                if not u or session.get("v") != u["pw"][-12:]:
                    raise Err("Bạn cần đăng nhập.", 401)
                g.user = u
                if admin and u["role"] != "admin":
                    raise Err("Chỉ quản lý mới làm được việc này.", 403)
            out = fn(*a, **k)
            return jsonify(out) if isinstance(out, (dict, list)) else out
        return app.route("/api" + path, methods=[method], endpoint=method + path)(inner)
    return deco


# File giao diện được đọc và nén sẵn lúc khởi động. File có số phiên bản trong địa chỉ thì điện thoại giữ lại, không tải lại.
TYPES = {".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".html": "text/html; charset=utf-8", ".wasm": "application/wasm",
         ".svg": "image/svg+xml", ".webp": "image/webp", ".png": "image/png", ".txt": "text/plain; charset=utf-8"}


def load_static():
    root, files = os.path.join(os.path.dirname(os.path.abspath(__file__)), "static"), {}
    for folder, _, names in os.walk(root):
        for n in names:
            path = os.path.join(folder, n)
            with open(path, "rb") as f:
                files[os.path.relpath(path, root).replace(os.sep, "/")] = f.read()
    ver = hashlib.sha256(b"".join(files[k] for k in sorted(files))).hexdigest()[:10]
    files["index.html"] = files["index.html"].replace(b"__V__", ver.encode())
    out = {}
    for k, data in files.items():
        ext = os.path.splitext(k)[1]
        out[k] = (data, None if ext in (".webp", ".png") else gzip.compress(data, 9, mtime=0), TYPES.get(ext, "application/octet-stream"), hashlib.sha256(data).hexdigest()[:20])
    return out, ver


STATIC, VERSION = load_static()


def send_static(name, keep=False):
    if name not in STATIC:
        raise Err("Không tìm thấy.", 404)
    data, packed, kind, tag = STATIC[name]
    zipped = packed is not None and "gzip" in request.headers.get("Accept-Encoding", "")
    r = app.response_class(packed if zipped else data, content_type=kind)
    if zipped:
        r.headers["Content-Encoding"] = "gzip"
    r.headers["Vary"] = "Accept-Encoding"
    r.headers["Cache-Control"] = "public, max-age=31536000, immutable" if keep else "no-cache"
    r.set_etag(tag + ("-gz" if zipped else ""))
    return r.make_conditional(request)


@app.get("/")
def index():
    return send_static("index.html")


@app.get("/static/<path:p>")
def static_file(p):
    return send_static(p, request.args.get("v") == VERSION or re.search(r"-\d[\d.]*\.\w+$", p) is not None)


@app.get("/healthz")
def healthz():
    db().execute("SELECT 1 FROM settings").fetchone()
    return "ok"


@app.get("/sao-luu")
def download_backup():
    """Bản sao dữ liệu tại thời điểm gọi, cho lịch tự tải hằng tuần. Cần khóa trong header X-Backup-Key."""
    given = hashlib.sha256(request.headers.get("X-Backup-Key", "").encode()).hexdigest()
    if not hmac.compare_digest(given, BACKUP_KEY_SHA256):
        raise Err("Không tìm thấy.", 404)
    fd, path = tempfile.mkstemp(suffix=".db")
    os.close(fd)
    try:
        dst = sqlite3.connect(path)
        db().backup(dst)
        dst.close()
        with open(path, "rb") as f:
            data = io.BytesIO(f.read())
    finally:
        os.remove(path)
    r = send_file(data, as_attachment=True, download_name=f"kho-{today()}.db", mimetype="application/octet-stream")
    r.headers["Cache-Control"] = "no-store"
    return r


# ---------- Đăng nhập ----------
FAILS, FAILS_LOCK = {}, threading.Lock()
DUMMY = generate_password_hash("x")


@api("/login", "POST", public=True)
def login():
    d = body()
    name, pw = str(d.get("username", "")).strip().lower(), str(d.get("password", ""))
    t = time.time()
    with FAILS_LOCK:
        recent = [x for x in FAILS.get(name, []) if t - x < 600]
        if len(recent) >= 8:
            raise Err("Sai mật khẩu quá nhiều lần. Hãy thử lại sau 10 phút.", 429)
        if len(FAILS) > 5000:
            FAILS.clear()
        FAILS[name] = recent + [t]
    u = one("SELECT * FROM users WHERE username=? AND active=1", name)
    if not check_password_hash(u["pw"] if u else DUMMY, pw) or not u:
        raise Err("Sai tên hoặc mật khẩu.", 401)
    with FAILS_LOCK:
        FAILS.pop(name, None)
    session.clear()
    session.permanent = True
    session["uid"], session["v"] = u["id"], u["pw"][-12:]
    return {"username": u["username"], "role": u["role"]}


@api("/logout", "POST", public=True)
def logout():
    session.clear()
    return {"ok": True}


@api("/me")
def me():
    return {"username": g.user["username"], "role": g.user["role"]}


@api("/password", "POST")
def password():
    d = body()
    if not check_password_hash(g.user["pw"], str(d.get("old", ""))):
        raise Err("Mật khẩu hiện tại không đúng.")
    pw = str(d.get("new", ""))
    if len(pw) < MIN_PASSWORD:
        raise Err(f"Mật khẩu mới cần ít nhất {MIN_PASSWORD} ký tự.")
    h = generate_password_hash(pw)
    with write() as con:
        con.execute("UPDATE users SET pw=? WHERE id=?", (h, g.user["id"]))
    session["v"] = h[-12:]
    return {"ok": True}


@api("/users", admin=True)
def users():
    return rows("SELECT id,username,role,active FROM users ORDER BY username")


@api("/users", "POST", admin=True)
def save_user():
    d = body()
    name = str(d.get("username", "")).strip().lower()
    pw, role = str(d.get("password", "")), d.get("role")
    if not name or role not in ("admin", "staff"):
        raise Err("Hãy nhập tên và chọn quyền.")
    if len(pw) < MIN_PASSWORD:
        raise Err(f"Mật khẩu cần ít nhất {MIN_PASSWORD} ký tự.")
    if name == g.user["username"]:
        raise Err("Hãy đổi mật khẩu của chính bạn ở mục Đổi mật khẩu.")
    with write() as con:
        con.execute("""INSERT INTO users(username,pw,role) VALUES(?,?,?)
          ON CONFLICT(username) DO UPDATE SET pw=excluded.pw, role=excluded.role, active=1""",
                    (name, generate_password_hash(pw), role))
        log("Lưu tài khoản", detail=name)
    return {"ok": True}


@api("/users/<int:uid>/off", "POST", admin=True)
def user_off(uid):
    if uid == g.user["id"]:
        raise Err("Bạn không thể khóa chính mình.")
    with write() as con:
        con.execute("UPDATE users SET active=0 WHERE id=?", (uid,))
        log("Khóa tài khoản", detail=str(uid))
    return {"ok": True}


# ---------- Tìm đơn và mã hàng ----------
def norm(s):
    s = str(s or "").strip().upper()
    if len(s) > 200:
        raise Err("Mã quá dài.")
    return s


def scan_code():
    c = norm(body().get("code"))
    if not c:
        raise Err("Chưa có mã.")
    return c


def find_order(code):
    found = rows("SELECT * FROM orders WHERE code=? OR tracking=?", code, code)
    if len(found) > 1:
        raise Err(f"Mã {code} khớp nhiều đơn. Hãy nhập mã đơn hàng thay cho mã vận đơn.", 409)
    return found[0] if found else None


def need_order(oid):
    o = one("SELECT * FROM orders WHERE id=?", oid)
    if not o:
        raise Err("Không tìm thấy đơn.", 404)
    return o


ITEMS = """SELECT i.*, COALESCE(p.barcode,'') barcode,
  COALESCE((SELECT SUM(qty) FROM returns r WHERE r.item_id=i.id),0) returned,
  COALESCE((SELECT SUM(qty) FROM returns r WHERE r.item_id=i.id AND r.condition='hong'),0) damaged,
  COALESCE((SELECT SUM(qty) FROM returns r WHERE r.item_id=i.id AND r.slip_id IS NOT NULL),0) locked,
  COALESCE((SELECT SUM(qty) FROM returns r WHERE r.item_id=i.id AND r.slip_id IS NULL AND r.condition='hong'),0) damaged_open
  FROM items i LEFT JOIN products p ON p.sku=i.sku"""


def full(oid, events=False):
    o = need_order(oid)
    o["items"] = rows(ITEMS + " WHERE i.order_id=? ORDER BY i.id", oid)
    if events:
        o["events"] = rows("SELECT at,username,action,detail FROM events WHERE order_id=? ORDER BY id DESC", oid)
    return o


# ---------- Đóng gói (pick và pack) ----------
SHOPEE_ID = re.compile(r"\d{6}(?=[A-Z0-9]*[A-Z])[A-Z0-9]{8}")
ORDER_CODE = re.compile(r"[A-Z0-9][A-Z0-9_-]{7,39}")


def like_order(code):
    return bool(SHOPEE_ID.fullmatch(code)) or code.startswith("SPX")


def known_product(code):
    p = one("SELECT sku,name FROM products WHERE barcode=?", code) or one("SELECT sku,name FROM products WHERE sku=?", code)
    if not p and re.fullmatch(r"KHO\d{6,}", code):  # tem nội bộ đã dán, sau đó KiotViet mới có mã vạch
        p = one("SELECT sku,name FROM products WHERE id=?", int(code[3:]))
    return p


def order_code(v):
    """Mã đơn không cần có sẵn: đơn được tạo ngay từ tờ in, không cần file Shopee."""
    c = norm(v)
    if not c:
        raise Err("Chưa có mã.")
    if not c.isascii():
        raise Err("Mã có dấu tiếng Việt: hãy tắt Unikey rồi quét lại.")
    if not find_order(c):
        p = known_product(c)
        if p:
            raise Err(f"ĐÂY LÀ MÃ HÀNG {p['sku']}. Hãy quét mã đơn trước.", 409)
        if not ORDER_CODE.fullmatch(c):
            raise Err(f"Mã {c} không giống mã đơn. Hãy quét mã vạch của mã vận đơn hoặc mã đơn hàng.", 409)
    return c


def packable(o):
    if o["status"] == "huy":
        raise Err(f"Đơn {o['code']} đã hủy. Không đóng gói.", 409)
    if o["status"] == "da_ship":
        raise Err(f"Đơn {o['code']} đã ship lúc {vn(o['shipped_at'])}.", 409)


def packing(oid):
    o = need_order(oid)
    packable(o)
    if o["status"] == "da_pick":
        raise Err(f"Đơn {o['code']} đã đóng xong. Bấm Mở lại để sửa.", 409)
    return o


@api("/pack/open", "POST")
def pack_open():
    c = order_code(body().get("code"))
    o = find_order(c)
    if not o:  # chưa ghi gì, đợi món đầu tiên, để quét nhầm không tạo đơn rác
        return {"id": None, "code": c, "tracking": "" if SHOPEE_ID.fullmatch(c) else c, "status": "cho_pick", "items": []}
    packable(o)
    return full(o["id"])


@api("/pack/scan", "POST")
def pack_scan():
    code, d = scan_code(), body()
    with write() as con:
        oc = order_code(d.get("order"))
        o = find_order(oc)
        if o:
            packing(o["id"])
        p = known_product(code)
        if not p:
            if find_order(code) or like_order(code):
                raise Err(f"ĐƠN {oc} CHƯA XONG. Quét lại mã đơn này để kết thúc, rồi mới quét đơn khác.", 409)
            if not code.isascii():
                raise Err("Mã có dấu tiếng Việt: hãy tắt Unikey rồi quét lại.", 409)
            if d.get("force") is not True:
                raise Err(f"MÃ LẠ: {code} chưa có trong Hàng hóa. Món này chưa được ghi.", 409, unknown=code)
            con.execute("INSERT INTO products(sku) VALUES(?)", (code,))
            log("Thêm mã lạ", o["id"] if o else None, code)
            p = {"sku": code, "name": ""}
        if o:
            oid = o["id"]
        else:
            oid = con.execute("INSERT INTO orders(code,tracking,created_at) VALUES(?,?,?)",
                              (oc, "" if SHOPEE_ID.fullmatch(oc) else oc, now())).lastrowid
            log("Mở đơn", oid)
        con.execute("""INSERT INTO items(order_id,sku,name,qty,picked) VALUES(?,?,?,1,1)
          ON CONFLICT(order_id,sku) DO UPDATE SET picked=picked+1,qty=MAX(qty,picked+1)""", (oid, p["sku"], p["name"]))
        log("Quét món", oid, p["sku"])
    r = full(oid)
    return {"order": r, "item": p["sku"], "count": next(i["picked"] for i in r["items"] if i["sku"] == p["sku"]),
            "total": sum(i["picked"] for i in r["items"])}


@api("/pack/minus", "POST")
def pack_minus():
    d = body()
    with write() as con:
        o = packing(d.get("order_id"))
        it = one("SELECT * FROM items WHERE id=? AND order_id=?", d.get("item_id"), o["id"])
        if not it:
            raise Err("Món này không còn trong đơn.", 409)
        if it["picked"] <= 1:
            con.execute("DELETE FROM items WHERE id=?", (it["id"],))
        else:
            con.execute("UPDATE items SET picked=picked-1,qty=picked-1 WHERE id=?", (it["id"],))
        log("Bớt món", o["id"], it["sku"])
    return full(o["id"])


@api("/pack/finish", "POST")
def pack_finish():
    oid = body().get("order_id")
    with write() as con:
        o = packing(oid) if oid else None
        if not o or not one("SELECT 1 FROM items WHERE order_id=? AND picked>0", oid):
            raise Err("Đơn chưa có món nào. Hãy quét từng món đóng vào hộp.", 409)
        con.execute("DELETE FROM items WHERE order_id=? AND picked=0", (oid,))
        con.execute("UPDATE items SET qty=picked WHERE order_id=?", (oid,))
        con.execute("UPDATE orders SET status='da_pick',picked_at=?,picked_by=? WHERE id=?", (now(), g.user["username"], oid))
        log("Đóng xong", oid)
    return full(oid)


@api("/pack/reopen", "POST")
def pack_reopen():
    oid = body().get("order_id")
    with write() as con:
        packable(need_order(oid))
        con.execute("UPDATE orders SET status='cho_pick',picked_at=NULL,picked_by=NULL WHERE id=?", (oid,))
        log("Mở lại đơn", oid)
    return full(oid)


# ---------- Ship ----------
@api("/ship/scan", "POST")
def ship_scan():
    code = scan_code()
    with write() as con:
        o = find_order(code)
        if not o:
            raise Err(f"CHƯA ĐÓNG GÓI: không có đơn nào mang mã {code}. Hãy quét đúng mã đã quét lúc đóng gói.", 404)
        if o["status"] == "huy":
            raise Err(f"ĐƠN ĐÃ HỦY: {o['code']}. Giữ hàng lại, không giao.", 409)
        if o["status"] == "da_ship":
            raise Err(f"QUÉT TRÙNG: {o['code']} đã ship lúc {vn(o['shipped_at'])}.", 409)
        if o["status"] != "da_pick":
            raise Err(f"CHƯA ĐÓNG XONG: {o['code']} còn đang đóng dở. Vào Pick & Pack quét lại mã đơn để kết thúc.", 409)
        con.execute("UPDATE orders SET status='da_ship',shipped_at=?,shipped_by=? WHERE id=?",
                    (now(), g.user["username"], o["id"]))
        log("Ship", o["id"])
    return full(o["id"])


@api("/ship/undo", "POST", admin=True)
def ship_undo():
    oid = body().get("order_id")
    with write() as con:
        o = need_order(oid)
        if o["status"] != "da_ship":
            raise Err("Đơn này chưa ship.")
        if one("SELECT 1 FROM items WHERE order_id=? AND slip_id IS NOT NULL", oid):
            raise Err("Đơn đã nằm trong phiếu giảm kho, không gỡ ship được.", 409)
        if one("SELECT 1 FROM returns r JOIN items i ON i.id=r.item_id WHERE i.order_id=?", oid):
            raise Err("Đơn đã có hàng hoàn, không gỡ ship được.", 409)
        con.execute("""UPDATE orders SET status='da_pick',shipped_at=NULL,shipped_by=NULL,
          return_state=NULL,return_at=NULL,return_scan=0,done_at=NULL WHERE id=?""", (oid,))
        con.execute("UPDATE items SET return_qty=NULL WHERE order_id=?", (oid,))
        log("Gỡ ship", oid)
    return full(oid)


@api("/ship/today")
def ship_today():
    return {
        "shipped": rows("""SELECT id,code,tracking,shipped_at,shipped_by FROM orders
          WHERE status='da_ship' AND shipped_at>=? ORDER BY shipped_at DESC""", today()),
        "waiting": rows("SELECT id,code,tracking,picked_at,picked_by FROM orders WHERE status='da_pick' ORDER BY picked_at"),
    }


# ---------- Hàng hoàn ----------
def shipped_order(o):
    if o["status"] != "da_ship":
        raise Err(f"Đơn {o['code']} chưa ship nên không thể nhận hoàn.", 409)


@api("/return/receive", "POST")
def return_receive():
    """Quét mã đơn hoàn một lần là nhận đủ cả kiện, nguyên vẹn. Thiếu hoặc hư thì sửa số ngay sau đó."""
    code = scan_code()
    with write() as con:
        o = find_order(code)
        if not o:
            raise Err(f"KHÔNG TÌM THẤY {code}. Thử gõ mã đơn hàng, hoặc nhập file Shopee đầu tuần rồi quét lại. "
                      "Đơn giao trước khi dùng phần mềm thì không có ở đây.", 404)
        shipped_order(o)
        oid = o["id"]
        again = bool(one("SELECT 1 FROM returns r JOIN items i ON i.id=r.item_id WHERE i.order_id=?", oid))
        if not again:
            for it in rows("SELECT id,COALESCE(return_qty,qty) n FROM items WHERE order_id=?", oid):
                if it["n"]:
                    con.execute("INSERT INTO returns(item_id,qty,condition,created_at,username) VALUES(?,?,'tot',?,?)",
                                (it["id"], it["n"], now(), g.user["username"]))
            if not o["return_state"]:
                con.execute("UPDATE orders SET return_state='cho_ve',return_at=?,return_scan=1 WHERE id=?", (now(), oid))
            elif o["return_state"] == "den_bu":
                con.execute("UPDATE orders SET return_state='cho_ve' WHERE id=?", (oid,))
            log("Nhận kiện hoàn", oid)
    return {"order": full(oid), "again": again}


@api("/return/set", "POST")
def return_set():
    """Sửa số món về. items: {item_id: {tot, hong}}, chỉ tính phần chưa lên phiếu."""
    d = body()
    oid, want = d.get("order_id"), d.get("items")
    if not isinstance(want, dict):
        raise Err("Yêu cầu không hợp lệ.")
    with write() as con:
        shipped_order(need_order(oid))
        for it in rows(ITEMS + " WHERE i.order_id=?", oid):
            w = want.get(str(it["id"]))
            if not isinstance(w, dict):
                continue
            n = {c: whole(w.get(c, 0), "Số món") for c in ("tot", "hong")}
            if min(n.values()) < 0:
                raise Err("Số món không được âm.")
            if sum(n.values()) + it["locked"] > it["qty"]:
                raise Err(f"{it['sku']}: đơn chỉ giao {it['qty']} món" + (f", đã lên phiếu {it['locked']}." if it["locked"] else "."), 409)
            con.execute("DELETE FROM returns WHERE item_id=? AND slip_id IS NULL", (it["id"],))
            for c, q in n.items():
                if q:
                    con.execute("INSERT INTO returns(item_id,qty,condition,created_at,username) VALUES(?,?,?,?,?)",
                                (it["id"], q, c, now(), g.user["username"]))
        log("Sửa số món hoàn", oid)
    return full(oid)


@api("/return/undo", "POST")
def return_undo():
    oid = body().get("order_id")
    with write() as con:
        o = need_order(oid)
        if one("SELECT 1 FROM returns r JOIN items i ON i.id=r.item_id WHERE i.order_id=? AND r.slip_id IS NOT NULL", oid):
            raise Err("Đơn đã nằm trong phiếu cộng hàng hoàn, không gỡ được.", 409)
        con.execute("DELETE FROM returns WHERE item_id IN(SELECT id FROM items WHERE order_id=?)", (oid,))
        if o["return_scan"]:  # Shopee chưa báo hoàn, chỉ do quét: trả đơn về như trước khi quét
            con.execute("UPDATE orders SET return_state=NULL,return_at=NULL,return_scan=0 WHERE id=?", (oid,))
        log("Gỡ nhận hoàn", oid)
    return full(oid)


@api("/return/mark", "POST")
def return_mark():
    """Báo đơn sẽ hoàn, đã được đền bù, hoặc gỡ báo hoàn. qty: {item_id: số lượng hoàn}."""
    d = body()
    oid, state, qty = d.get("order_id"), d.get("state"), d.get("qty") or {}
    if state not in ("cho_ve", "den_bu", None):
        raise Err("Trạng thái không hợp lệ.")
    with write() as con:
        shipped_order(need_order(oid))
        if state is None and one("SELECT 1 FROM returns r JOIN items i ON i.id=r.item_id WHERE i.order_id=?", oid):
            raise Err("Đơn đã nhận hàng hoàn, không gỡ báo hoàn được.", 409)
        con.execute("UPDATE orders SET return_state=?, return_scan=0, return_at=CASE WHEN ? IS NULL THEN NULL ELSE COALESCE(return_at,?) END WHERE id=?",
                    (state, state, now(), oid))
        for it in rows("SELECT id,qty FROM items WHERE order_id=?", oid):
            if state is None:
                con.execute("UPDATE items SET return_qty=NULL WHERE id=?", (it["id"],))
            elif str(it["id"]) in qty:
                try:
                    n = int(qty[str(it["id"])])
                except (TypeError, ValueError):
                    raise Err("Số lượng hoàn phải là số nguyên.")
                if not 0 <= n <= it["qty"]:
                    raise Err("Số lượng hoàn phải từ 0 đến số đã giao.")
                con.execute("UPDATE items SET return_qty=? WHERE id=?", (n, it["id"]))
        log({"cho_ve": "Báo hoàn", "den_bu": "Đã đền bù"}.get(state, "Gỡ báo hoàn"), oid)
    return full(oid)


# ---------- Kho phụ ----------
# Vào kho phụ: khi chốt phiếu giảm kho. Ra kho phụ: Shopee báo hoàn thành, hàng hoàn đã quét về, hoặc đã đền bù.
SUB = """SELECT * FROM (SELECT o.id order_id,o.code,o.tracking,o.shipped_at,o.return_state,o.shopee_status,i.sku,
    COALESCE(NULLIF(p.name,''),i.name) name,
    MAX(0,CASE WHEN o.return_state='cho_ve' THEN COALESCE(i.return_qty,i.qty) ELSE i.qty END
      - COALESCE((SELECT SUM(qty) FROM returns r WHERE r.item_id=i.id),0)) remain
  FROM items i JOIN orders o ON o.id=i.order_id LEFT JOIN products p ON p.sku=i.sku
  WHERE o.status='da_ship' AND i.slip_id IS NOT NULL
    AND (o.return_state='cho_ve' OR (o.return_state IS NULL AND o.done_at IS NULL))) WHERE remain>0"""


def sub_rows():
    base = dt.date.fromisoformat(today())
    out = rows(SUB + " ORDER BY shipped_at,order_id")
    for r in out:
        r["days"] = (base - dt.date.fromisoformat(r["shipped_at"][:10])).days
    return out


def sub_lines(data):
    by = {}
    for r in data:
        x = by.setdefault(r["sku"], {"sku": r["sku"], "name": r["name"], "going": 0, "back": 0, "orders": 0})
        x["back" if r["return_state"] else "going"] += r["remain"]
        x["orders"] += 1
    return sorted(by.values(), key=lambda x: x["sku"])


@api("/sub")
def sub():
    data = sub_rows()
    return {"lines": sub_lines(data), "rows": data}


@api("/sub/xlsx")
def sub_xlsx():
    data = sub_rows()
    return xlsx([
        ("Kho phụ", ["Mã hàng", "Tên hàng", "Tổng", "Đang giao", "Chờ hàng hoàn về", "Số đơn"],
         [[l["sku"], l["name"], l["going"] + l["back"], l["going"], l["back"], l["orders"]] for l in sub_lines(data)]),
        ("Theo đơn", ["Mã đơn hàng", "Mã vận đơn", "Mã hàng", "Số lượng", "Ngày ship", "Số ngày", "Tình trạng", "Trạng thái Shopee"],
         [[r["code"], r["tracking"], r["sku"], r["remain"], r["shipped_at"], r["days"],
           "Chờ hàng hoàn về" if r["return_state"] else "Đang giao", r["shopee_status"]] for r in data]),
    ], f"kho-phu-{today()}.xlsx")


# ---------- Đối soát ----------
def reconcile_rows():
    limit = int(one("SELECT value FROM settings WHERE key='overdue_days'")["value"])
    out = []
    base = dt.date.fromisoformat(today())
    for r in rows("""SELECT o.id order_id,o.code,o.tracking,o.shipped_at,o.return_state,o.return_at,
        i.sku,i.name,i.qty,COALESCE(i.return_qty,i.qty) expected,
        COALESCE((SELECT SUM(qty) FROM returns r WHERE r.item_id=i.id),0) returned
        FROM orders o JOIN items i ON i.order_id=o.id WHERE o.return_state IS NOT NULL ORDER BY o.return_at"""):
        r["missing"] = max(0, r["expected"] - r["returned"])
        r["days"] = (base - dt.date.fromisoformat(r["return_at"][:10])).days
        if r["return_state"] == "den_bu":
            r["result"] = "Đã đền bù"
        elif r["missing"] == 0:
            if not r["expected"] and not r["returned"]:
                continue
            r["result"] = "Đã về đủ"
        elif r["days"] > limit:
            r["result"] = "Quá hạn"
        else:
            r["result"] = "Về thiếu" if r["returned"] else "Chưa về"
        out.append(r)
    return out


@api("/reconcile")
def reconcile():
    return {"rows": reconcile_rows(), "overdue_days": int(one("SELECT value FROM settings WHERE key='overdue_days'")["value"])}


@api("/settings", "POST", admin=True)
def settings():
    try:
        n = int(body().get("overdue_days"))
    except (TypeError, ValueError):
        raise Err("Số ngày phải là số nguyên.")
    if not 1 <= n <= 365:
        raise Err("Số ngày phải từ 1 đến 365.")
    with write() as con:
        con.execute("UPDATE settings SET value=? WHERE key='overdue_days'", (str(n),))
    return {"ok": True}


@api("/summary")
def summary():
    c = {r["status"]: r["n"] for r in rows("SELECT status,COUNT(*) n FROM orders GROUP BY status")}
    rec = [r for r in reconcile_rows() if r["result"] in ("Chưa về", "Về thiếu", "Quá hạn")]
    return {
        "cho_pick": c.get("cho_pick", 0), "da_pick": c.get("da_pick", 0),
        "ship_today": one("SELECT COUNT(*) n FROM orders WHERE status='da_ship' AND shipped_at>=?", today())["n"],
        "sub": sum(r["remain"] for r in sub_rows()),
        "missing": sum(r["missing"] for r in rec),
        "overdue": sum(r["missing"] for r in rec if r["result"] == "Quá hạn"),
        "ship_no_slip": one("""SELECT COUNT(DISTINCT o.id) n FROM orders o JOIN items i ON i.order_id=o.id
          WHERE o.status='da_ship' AND i.slip_id IS NULL""")["n"],
        "return_no_slip": one("SELECT COALESCE(SUM(qty),0) n FROM returns WHERE slip_id IS NULL")["n"],
    }


# ---------- Danh sách đơn ----------
@api("/orders")
def orders():
    q, status = norm(request.args.get("q")), request.args.get("status", "")
    where, args = ["1=1"], []
    if status:
        where.append("o.status=?")
        args.append(status)
    if q:
        like = "%" + q.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_") + "%"
        where.append(r"""(o.code LIKE ? ESCAPE '\' OR o.tracking LIKE ? ESCAPE '\'
          OR EXISTS(SELECT 1 FROM items i WHERE i.order_id=o.id AND i.sku LIKE ? ESCAPE '\'))""")
        args += [like] * 3
    w = " AND ".join(where)
    return {
        "total": one(f"SELECT COUNT(*) n FROM orders o WHERE {w}", *args)["n"],
        "rows": rows(f"""SELECT o.*,(SELECT SUM(qty) FROM items i WHERE i.order_id=o.id) qty,
          (SELECT SUM(picked) FROM items i WHERE i.order_id=o.id) picked
          FROM orders o WHERE {w} ORDER BY o.id DESC LIMIT 200""", *args),
    }


@api("/orders/<int:oid>")
def order(oid):
    return full(oid, events=True)


@api("/orders/<int:oid>/cancel", "POST", admin=True)
def cancel(oid):
    with write() as con:
        o = need_order(oid)
        if o["status"] == "da_ship":
            raise Err("Đơn đã ship. Hãy dùng Báo hoàn.", 409)
        con.execute("UPDATE orders SET status='huy' WHERE id=?", (oid,))
        log("Hủy đơn", oid)
    return full(oid, events=True)


# ---------- Phiếu kiểm kho ----------
# Mã để súng quét vào KiotViet: mã vạch của KiotViet, chưa có thì mã hàng. Mã nội bộ KHO… KiotViet không biết.
SCAN = "COALESCE(NULLIF(p.barcode,printf('KHO%06d',p.id)),{})"


def draft(kind):
    if kind == "giao":
        return rows(f"""SELECT i.sku,COALESCE(NULLIF(MAX(p.name),''),MAX(i.name)) name,SUM(i.qty) qty,0 damaged,COUNT(DISTINCT o.id) orders,
          MAX({SCAN.format("i.sku")}) barcode
          FROM items i JOIN orders o ON o.id=i.order_id LEFT JOIN products p ON p.sku=i.sku
          WHERE o.status='da_ship' AND i.slip_id IS NULL GROUP BY i.sku ORDER BY i.sku""")
    if kind == "hoan":
        good = "SUM(CASE WHEN r.condition='tot' THEN r.qty ELSE 0 END)"
        return rows(f"""SELECT i.sku,COALESCE(NULLIF(MAX(p.name),''),MAX(i.name)) name,{good} qty,
          SUM(CASE WHEN r.condition='hong' THEN r.qty ELSE 0 END) damaged,
          COUNT(DISTINCT i.order_id) orders,MAX({SCAN.format('i.sku')}) barcode
          FROM returns r JOIN items i ON i.id=r.item_id LEFT JOIN products p ON p.sku=i.sku
          WHERE r.slip_id IS NULL GROUP BY i.sku ORDER BY i.sku""")
    raise Err("Loại phiếu không hợp lệ.", 404)


GIAO_LINKS = """SELECT o.code,o.tracking,i.sku,i.qty,'' condition,o.shipped_at at
  FROM items i JOIN orders o ON o.id=i.order_id"""
HOAN_LINKS = """SELECT o.code,o.tracking,i.sku,r.qty,r.condition,r.created_at at,o.shipped_at
  FROM returns r JOIN items i ON i.id=r.item_id JOIN orders o ON o.id=i.order_id"""


def links(kind, sid):
    if kind == "giao":
        w = "i.slip_id=?" if sid else "o.status='da_ship' AND i.slip_id IS NULL"
        return rows(f"{GIAO_LINKS} WHERE {w} ORDER BY o.shipped_at", *([sid] if sid else []))
    w = "r.slip_id=?" if sid else "r.slip_id IS NULL"
    return rows(f"{HOAN_LINKS} WHERE {w} ORDER BY r.id", *([sid] if sid else []))


@api("/slips/draft/<kind>")
def slip_draft(kind):
    return slip_draft_data(kind)


def slip_draft_data(kind):
    return {"lines": draft(kind), "links": links(kind, None), "today": today()}


@api("/slips")
def slips():
    return rows("""SELECT s.*,(SELECT SUM(qty) FROM slip_lines l WHERE l.slip_id=s.id) qty
      FROM slips s ORDER BY s.id DESC LIMIT 200""")


@api("/slips/<kind>/close", "POST", admin=True)
def slip_close(kind):
    seen = body().get("total")
    with write() as con:
        lines = draft(kind)
        if not lines:
            raise Err("Chưa có hàng nào để lên phiếu.")
        if sum(l["qty"] + l["damaged"] for l in lines) != seen:
            raise Err("Có người vừa quét thêm. Hãy xem lại phiếu rồi chốt.", 409, reload=True)
        base = ("GH-" if kind == "giao" else "HH-") + dt.datetime.now(TZ).strftime("%y%m%d")
        code, n = base, 1
        while one("SELECT 1 FROM slips WHERE code=?", code):
            n += 1
            code = f"{base}-{n}"
        sid = con.execute("INSERT INTO slips(code,kind,created_at,username) VALUES(?,?,?,?)",
                          (code, kind, now(), g.user["username"])).lastrowid
        for l in lines:
            # Tồn thật nằm trên KiotViet, phiếu chỉ ghi số cần trừ hoặc cộng.
            con.execute("INSERT INTO slip_lines VALUES(?,?,?,?,?,0,0)", (sid, l["sku"], l["name"], l["qty"], l["damaged"]))
        if kind == "giao":
            con.execute("""UPDATE items SET slip_id=? WHERE slip_id IS NULL
              AND order_id IN(SELECT id FROM orders WHERE status='da_ship')""", (sid,))
        else:
            con.execute("UPDATE returns SET slip_id=? WHERE slip_id IS NULL", (sid,))
        log("Chốt phiếu", detail=code)
    return {"id": sid, "code": code}


def need_slip(sid):
    s = one("SELECT * FROM slips WHERE id=?", sid)
    if not s:
        raise Err("Không tìm thấy phiếu.", 404)
    s["lines"] = rows(f"""SELECT l.*,{SCAN.format("l.sku")} barcode FROM slip_lines l
      LEFT JOIN products p ON p.sku=l.sku WHERE l.slip_id=? ORDER BY l.sku""", sid)
    s["links"] = links(s["kind"], sid)
    return s


@api("/slips/<int:sid>")
def slip(sid):
    return need_slip(sid)


def safe(v):
    """Chữ bắt đầu bằng = + - @ không được biến thành công thức Excel."""
    return "'" + v if isinstance(v, str) and v[:1] in "=+-@" and v else v


def xlsx(sheets, filename):
    wb = Workbook()
    wb.remove(wb.active)
    for title, head, data in sheets:
        ws = wb.create_sheet(title)
        ws.append(head)
        for r in data:
            ws.append([safe(v) for v in r])
        ws.freeze_panes = "A2"
        for i, h in enumerate(head):
            ws.cell(1, i + 1).font = ws.cell(1, i + 1).font.copy(bold=True)
            width = max([len(str(h))] + [len(str(r[i] or "")) for r in data[:500]])
            ws.column_dimensions[ws.cell(1, i + 1).column_letter].width = min(60, width + 3)
    f = io.BytesIO()
    wb.save(f)
    f.seek(0)
    return send_file(f, as_attachment=True, download_name=filename,
                     mimetype="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")


COND = {"tot": "Nguyên vẹn", "hong": "Hư hỏng", "": ""}


def slip_book(s, name):
    return xlsx([
        ("Phiếu", ["Mã hàng", "Tên hàng", "Số lượng", "Hư hỏng"],
         [[l["sku"], l["name"], l["qty"], l["damaged"]] for l in s["lines"]]),
        ("Đơn liên kết", ["Mã đơn hàng", "Mã vận đơn", "Mã hàng", "Số lượng", "Tình trạng", "Thời gian"],
         [[l["code"], l["tracking"], l["sku"], l["qty"], COND[l["condition"]], l["at"]] for l in s["links"]]),
    ], f"{name}.xlsx")


@api("/slips/<int:sid>/xlsx")
def slip_xlsx(sid):
    s = need_slip(sid)
    return slip_book(s, s["code"])


@api("/slips/draft/<kind>/xlsx")
def slip_draft_xlsx(kind):
    return slip_book(slip_draft_data(kind), f"xem-truoc-{'xuat' if kind == 'giao' else 'hoan'}-{today()}")


@api("/reconcile/xlsx")
def reconcile_xlsx():
    return xlsx([("Đối soát", ["Mã đơn hàng", "Mã vận đơn", "Mã hàng", "Tên hàng", "SL giao", "SL hoàn", "Đã về",
                              "Còn thiếu", "Số ngày chờ", "Kết quả", "Ngày ship", "Ngày báo hoàn"],
                  [[r["code"], r["tracking"], r["sku"], r["name"], r["qty"], r["expected"], r["returned"],
                    r["missing"], r["days"], r["result"], r["shipped_at"], r["return_at"]] for r in reconcile_rows()])],
                f"doi-soat-{today()}.xlsx")


# ---------- Hàng hóa ----------
@api("/products")
def products():
    q = str(request.args.get("q", "")).strip()
    return {"total": one("SELECT COUNT(*) n FROM products")["n"],
            "sync": {**sync_state(db()), "on": bool(SYNC_URL)},
            "no_barcode": one("SELECT COUNT(*) n FROM products WHERE barcode IS NULL")["n"],
            "rows": rows("""SELECT * FROM products WHERE instr(upper(sku),upper(?))>0 OR instr(lower(name),lower(?))>0
              OR barcode=? ORDER BY sku LIMIT 200""", q, q, norm(q))}


@api("/products", "POST", admin=True)
def save_product():
    d = body()
    sku, bc = norm(d.get("sku")), norm(d.get("barcode")) or None
    if not sku:
        raise Err("Hãy nhập mã hàng.")
    with write() as con:
        clash = one("SELECT sku FROM products WHERE barcode=? AND sku<>?", bc, sku)
        if clash:
            raise Err(f"Mã vạch này đang dùng cho {clash['sku']}.", 409)
        con.execute("""INSERT INTO products(sku,name,barcode) VALUES(?,?,?)
          ON CONFLICT(sku) DO UPDATE SET name=excluded.name,barcode=excluded.barcode""",
                    (sku, str(d.get("name", "")).strip(), bc))
        log("Sửa hàng hóa", detail=sku)
    return {"ok": True}


@api("/products/<int:pid>/label", "POST")
def product_label(pid):
    """Trả mã để in tem. Hàng chưa có mã vạch được cấp mã nội bộ."""
    with write() as con:
        p = one("SELECT * FROM products WHERE id=?", pid)
        if not p:
            raise Err("Không tìm thấy hàng.", 404)
        if not p["barcode"]:
            p["barcode"] = f"KHO{pid:06d}"
            con.execute("UPDATE products SET barcode=? WHERE id=?", (p["barcode"], pid))
    return p


# ---------- Nhập file ----------
def key(s):
    s = unicodedata.normalize("NFD", str(s or "").lower().replace("đ", "d"))
    return "".join(c for c in s if c.isalnum())


FIELDS = {
    "orders": [
        ("code", "Mã đơn hàng", True, ["Mã đơn hàng", "Order ID", "Mã đơn"]),
        ("status", "Trạng thái đơn", True, ["Trạng Thái Đơn Hàng", "Order Status"]),
        ("tracking", "Mã vận đơn", True, ["Mã vận đơn", "Tracking Number", "Tracking Number*"]),
        ("ret", "Trạng thái trả hàng, hoàn tiền", False, ["Trạng thái Trả hàng/Hoàn tiền", "Return / Refund Status"]),
        ("qty", "Số lượng", False, ["Số lượng", "Quantity"]),
        ("ret_qty", "Số lượng khách trả", False, ["Số lượng sản phẩm được hoàn trả", "Returned quantity"]),
        ("sku", "Mã hàng (SKU phân loại)", False, ["SKU phân loại hàng", "Variation SKU", "SKU phân loại", "SKU Reference No."]),
        ("sku2", "SKU sản phẩm (dùng khi SKU phân loại trống)", False, ["SKU sản phẩm", "Parent SKU"]),
    ],
    "products": [
        ("sku", "Mã hàng", True, ["Mã hàng", "SKU", "Mã sản phẩm"]),
        ("name", "Tên hàng", False, ["Tên hàng", "Tên sản phẩm", "Tên"]),
        ("barcode", "Mã vạch", False, ["Mã vạch", "Barcode"]),
    ],
}


def cell(v):
    if v is None:
        return ""
    if isinstance(v, float) and v.is_integer():
        v = int(v)
    return str(v).strip()


PREVIEW = 300


def read_table(f, limit=None):
    data, name = f.read(), (f.filename or "").lower()
    try:
        if name.endswith(".csv"):
            text = data.decode("utf-8-sig")
            table = list(csv.reader(io.StringIO(text), csv.Sniffer().sniff(text[:4000], ",;\t")))
        elif name.endswith(".xlsx"):
            ws = load_workbook(io.BytesIO(data), data_only=True, read_only=True).worksheets[0]
            ws.reset_dimensions()  # có file ghi sai kích thước bảng
            table = list(ws.iter_rows(values_only=True, max_row=limit))
        else:
            raise Err("Chỉ nhận file .xlsx hoặc .csv.")
    except Err:
        raise
    except Exception:
        raise Err("Không đọc được file. Hãy mở bằng Excel rồi lưu lại dạng .xlsx.")
    table = [[cell(v) for v in r] for r in table]
    table = [r for r in table if any(r)]
    if len(table) < 2:
        raise Err("File không có dòng dữ liệu nào.")
    known = {key(a) for fs in FIELDS.values() for f_ in fs for a in f_[3]}
    head = max(range(min(10, len(table))), key=lambda i: sum(key(c) in known for c in table[i]))
    return table[head], table[head + 1:]


def whole(v, label):
    s = str(v).replace(",", "").strip()
    if re.fullmatch(r"-?\d{1,3}(\.\d{3})+", s):  # 1.250 kiểu Việt Nam là 1250
        s = s.replace(".", "")
    try:
        x = float(s or 0)
        if x != int(x):
            raise ValueError
        return int(x)
    except (ValueError, OverflowError):
        raise Err(f"{label} không phải số nguyên: {v}")


@api("/import/<kind>/preview", "POST", admin=True)
def import_preview(kind):
    if kind not in FIELDS or "file" not in request.files:
        raise Err("Hãy chọn file.")
    head, data = read_table(request.files["file"], PREVIEW)  # xem trước chỉ cần vài trăm dòng đầu
    keys = [key(h) for h in head]
    fields = []
    for fid, label, req, aliases in FIELDS[kind]:
        col = next((keys.index(key(a)) for a in aliases if key(a) in keys), None)
        fields.append({"id": fid, "label": label, "required": req, "col": col,
                       "sample": next((r[col] for r in data if col < len(r) and r[col]), "") if col is not None else ""})
    # Chỉ trả tên cột, không trả tên, số điện thoại hay địa chỉ khách.
    return {"head": head, "count": len(data), "more": PREVIEW - 10 <= len(data) <= PREVIEW, "fields": fields}


@api("/import/<kind>", "POST", admin=True)
def import_run(kind):
    if kind not in FIELDS or "file" not in request.files:
        raise Err("Hãy chọn file.")
    _, data = read_table(request.files["file"])
    cols = {}
    for fid, label, req, _a in FIELDS[kind]:
        v = request.form.get(fid, "")
        cols[fid] = int(v) if v.isdigit() else None
        if req and cols[fid] is None:
            raise Err(f"Hãy chọn cột cho {label}.")

    def get(r, fid):
        c = cols[fid]
        return r[c] if c is not None and c < len(r) else ""

    return import_orders(data, get) if kind == "orders" else import_products(data, get)


def kind_of(status, ret):
    """Xếp trạng thái Shopee vào: huy, hoan, xong, dang (đang giao, đã giao nhưng khách còn trả được), cho (chưa giao)."""
    k, r = key(status), key(ret)
    if k.startswith("dahuy") or k in ("cancelled", "canceled", "huy"):
        return "huy"
    refused = any(x in r for x in ("tuchoi", "huy", "khong", "reject", "cancel"))
    if (r and not refused) or any(k.startswith(x) for x in ("giaokhongthanhcong", "giaohangkhongthanhcong", "giaothatbai", "trahang", "dangtra", "datra", "danghoan", "dahoan")):
        return "hoan"
    if k.startswith("hoanthanh") or k == "completed":
        return "xong"
    if any(k.startswith(x) for x in ("danggiao", "dagiao", "danhanduoc", "nguoimuaxacnhan", "shipped", "shipping", "delivered", "toreceive")):
        return "dang"
    return "cho"


def import_orders(data, get):
    """File đầu tuần: chỉ đối chiếu với đơn đã quét, không tạo đơn mới."""
    grouped, skipped = {}, 0
    for r in data:
        code = norm(get(r, "code"))
        if not code:
            skipped += 1
            continue
        o = grouped.setdefault(code, {"tracking": [], "status": "", "ret": "", "items": {}, "qty": 0})
        t = norm(get(r, "tracking"))
        if t and t not in o["tracking"]:
            o["tracking"].append(t)
        o["status"] = o["status"] or get(r, "status")
        o["ret"] = o["ret"] or get(r, "ret")
        q, back = whole(get(r, "qty"), f"Số lượng của đơn {code}"), whole(get(r, "ret_qty"), f"Số lượng hoàn của đơn {code}")
        o["qty"] += q
        it = o["items"].setdefault(norm(get(r, "sku")) or norm(get(r, "sku2")), [0, 0])
        it[0] += q
        it[1] += back
    res = {"count": len(grouped), "matched": 0, "done": 0, "done_qty": 0, "going": 0, "to_return": 0, "cancelled": 0,
           "not_shipped": [], "not_scanned": [], "twice": [], "qty_diff": [], "statuses": {}, "skipped": skipped}
    with write() as con:
        for code, n in grouped.items():
            kind = kind_of(n["status"], n["ret"])
            label = n["status"][:80] or "(trống)"
            res["statuses"][label] = res["statuses"].get(label, 0) + 1
            marks = [code, *n["tracking"]]
            q = ",".join("?" * len(marks))
            found = rows(f"SELECT * FROM orders WHERE code IN({q}) OR tracking IN({q})", *marks, *marks)
            if not found:
                if kind in ("xong", "dang", "hoan"):
                    res["not_scanned"].append(code)
                continue
            res["matched"] += 1
            if len(found) == 1:  # quét bằng mã nào cũng được, file bù mã còn lại
                con.execute("UPDATE orders SET code=?,tracking=COALESCE(NULLIF(?,''),NULLIF(tracking,code),'') WHERE id=?",
                            (code, n["tracking"][0] if n["tracking"] else "", found[0]["id"]))
            elif len(found) > max(1, len(n["tracking"])):
                res["twice"].append(code)
            got = sum(one("SELECT COALESCE(SUM(picked),0) n FROM items WHERE order_id=?", o["id"])["n"] for o in found)
            if n["qty"] and got != n["qty"] and kind != "huy":
                res["qty_diff"].append(f"{code} (quét {got}, Shopee {n['qty']})")
            for old in found:
                oid = old["id"]
                con.execute("UPDATE orders SET shopee_status=? WHERE id=?", (n["status"], oid))
                if old["status"] != "da_ship":
                    if kind == "huy":
                        if old["status"] != "huy":
                            con.execute("UPDATE orders SET status='huy' WHERE id=?", (oid,))
                            log("Hủy đơn", oid, "Theo file Shopee")
                            res["cancelled"] += 1
                    elif kind in ("xong", "dang", "hoan"):
                        res["not_shipped"].append(code)
                elif kind in ("huy", "hoan"):
                    con.execute("UPDATE orders SET return_scan=0 WHERE id=?", (oid,))
                    mine = rows("SELECT id,sku,qty FROM items WHERE order_id=?", oid)
                    if len(found) == 1 and any(v[1] for v in n["items"].values()) and all(i["sku"] in n["items"] for i in mine):
                        for i in mine:  # khách chỉ trả một phần
                            con.execute("UPDATE items SET return_qty=? WHERE id=?", (min(i["qty"], n["items"][i["sku"]][1]), i["id"]))
                    if not old["return_state"]:
                        con.execute("UPDATE orders SET return_state='cho_ve',return_at=? WHERE id=?", (now(), oid))
                        log("Báo hoàn", oid, "Theo file Shopee")
                        res["to_return"] += 1
                elif kind == "xong":
                    if not old["done_at"]:
                        con.execute("UPDATE orders SET done_at=? WHERE id=?", (now(), oid))
                        if not old["return_state"]:
                            log("Giao thành công", oid, "Theo file Shopee")
                            res["done"] += 1
                            res["done_qty"] += one("SELECT COALESCE(SUM(qty),0) n FROM items WHERE order_id=? AND slip_id IS NOT NULL", oid)["n"]
                elif not old["return_state"]:
                    res["going"] += 1
        log("Nhập file đầu tuần", detail=f"{res['matched']} đơn khớp, {res['done']} giao thành công, {res['to_return']} hoàn")
    return res


def import_products(data, get):
    count, bars = 0, {}
    with write() as con:
        for r in data:
            sku = norm(get(r, "sku"))
            if not sku:
                continue
            bc = norm(get(r, "barcode")) or None
            if bc and bars.setdefault(bc, sku) != sku:
                raise Err(f"Mã vạch {bc} dùng cho cả {bars[bc]} và {sku}. Chưa nhập dòng nào.")
            clash = one("SELECT sku FROM products WHERE barcode=? AND sku<>?", bc, sku)
            if clash:
                raise Err(f"Mã vạch {bc} đang dùng cho {clash['sku']}. Chưa nhập dòng nào.")
            con.execute("INSERT OR IGNORE INTO products(sku) VALUES(?)", (sku,))
            if get(r, "name"):
                con.execute("UPDATE products SET name=? WHERE sku=?", (get(r, "name"), sku))
            if bc:
                con.execute("UPDATE products SET barcode=? WHERE sku=?", (bc, sku))
            count += 1
        log("Nhập file hàng hóa", detail=f"{count} dòng")
    return {"count": count}


app.secret_key = init()

if __name__ == "__main__":
    from waitress import serve
    threading.Thread(target=backup_loop, daemon=True).start()
    if SYNC_URL:
        threading.Thread(target=sync_loop, daemon=True).start()
    port = int(os.environ.get("PORT", "3000"))
    print(f"Kho Shopee đang chạy ở cổng {port}, dữ liệu ở {DATA}", flush=True)
    serve(app, host=os.environ.get("HOST", "0.0.0.0"), port=port, threads=8)
