FROM python:3.13-slim
WORKDIR /srv
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY app ./app
RUN chmod -R a+rX /srv
# Thư mục dữ liệu bền. Khai VOLUME để Vibe Host gắn ổ giữ lại qua các lần triển khai.
RUN useradd -r -u 10001 kho && mkdir -p /app/data && chown kho /app/data
VOLUME /app/data
USER kho
# Vibe Host đưa khách vào cổng 3000.
ENV DATA_DIR=/app/data PORT=3000 PYTHONUNBUFFERED=1
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s CMD ["python","-c","import os,urllib.request as u;u.urlopen('http://127.0.0.1:'+os.environ['PORT']+'/healthz')"]
CMD ["python","app/server.py"]
