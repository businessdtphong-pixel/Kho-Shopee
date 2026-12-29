"""Tải bản sao dữ liệu Kho Shopee về máy và kiểm tra file dùng được.

Chạy: python tai_sao_luu.py <địa chỉ web> <thư mục lưu>
Thư mục lưu phải có sẵn khoa-tai.txt. Giữ 26 bản gần nhất.
"""
import datetime as dt
import glob
import os
import sqlite3
import sys
import urllib.request

sys.stdout.reconfigure(encoding="utf-8")
url, folder = sys.argv[1].rstrip("/"), sys.argv[2]
if not url.startswith("https://") and not url.startswith("http://127.0.0.1"):
    sys.exit("Địa chỉ phải là https.")
with open(os.path.join(folder, "khoa-tai.txt")) as f:
    key = f.read().strip()


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *a):  # không gửi khóa sang địa chỉ khác
        return None


req = urllib.request.Request(url + "/sao-luu", headers={"X-Backup-Key": key})
with urllib.request.build_opener(NoRedirect).open(req, timeout=120) as r:
    data = r.read()
target = os.path.join(folder, f"kho-{dt.datetime.now():%Y-%m-%d-%H%M}.db")
tmp = target + ".tmp"
with open(tmp, "wb") as f:
    f.write(data)
con = sqlite3.connect(tmp)
try:
    ok = con.execute("PRAGMA integrity_check").fetchone()[0]
    count = {t: con.execute(f"SELECT COUNT(*) FROM {t}").fetchone()[0]
             for t in ("orders", "items", "products", "slips", "returns", "users")}
finally:
    con.close()
if ok != "ok":
    sys.exit(f"FILE HỎNG, giữ lại để xem: {tmp} ({ok})")
for ext in ("-wal", "-shm"):
    if os.path.exists(tmp + ext):
        os.remove(tmp + ext)
os.replace(tmp, target)
for old in sorted(glob.glob(os.path.join(folder, "kho-*.db")))[:-26]:
    os.remove(old)
print(f"ĐÃ LƯU {target} ({len(data) / 1024:.0f} KB). Đơn {count['orders']}, dòng hàng {count['items']}, "
      f"mã hàng {count['products']}, phiếu {count['slips']}, lượt hoàn {count['returns']}, tài khoản {count['users']}.")
