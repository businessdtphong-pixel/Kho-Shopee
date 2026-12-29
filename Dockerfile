# Bản nền Alpine: ít gói hệ điều hành nên ít lỗ hổng hơn hẳn bản slim (Debian).
FROM python:3.13-alpine
# Nâng mọi gói hệ điều hành lên bản đã vá mỗi lần dựng lại.
RUN apk upgrade --no-cache
WORKDIR /srv
COPY requirements.txt .
# Cài thư viện xong thì bỏ pip, vì lúc chạy không cần.
RUN pip install --no-cache-dir -r requirements.txt && pip uninstall -y --root-user-action=ignore pip
COPY app ./app
RUN chmod -R a+rX /srv
# Thư mục dữ liệu bền. Khai VOLUME để Vibe Host gắn ổ giữ lại qua các lần triển khai.
# Giữ nguyên số 10001: dữ liệu đang có trên host thuộc về số này.
RUN adduser -S -D -H -u 10001 kho && mkdir -p /app/data && chown 10001 /app/data
VOLUME /app/data
USER 10001
# Vibe Host đưa khách vào cổng 3000.
ENV DATA_DIR=/app/data PORT=3000 PYTHONUNBUFFERED=1
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s CMD ["python","-c","import os,urllib.request as u;u.urlopen('http://127.0.0.1:'+os.environ['PORT']+'/healthz')"]
CMD ["python","app/server.py"]
