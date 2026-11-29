# Civic Issue Reporter -- one container serving the Flask API *and* the
# static front-end (see backend/app/__init__.py:_register_frontend).
#   docker build -t civic-issue-reporter .
#   docker run -p 5000:5000 --env-file backend/.env civic-issue-reporter

# --- Stage 1: build the React login app -> front-end/react/dist ---------------
FROM node:22-alpine AS frontend
WORKDIR /build/react
COPY front-end/react/package.json front-end/react/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY front-end/react/ ./
RUN npm run build

# --- Stage 2: Python runtime ------------------------------------------------------
FROM python:3.12-slim
ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    APP_ENV=production \
    PORT=5000
WORKDIR /app

COPY backend/requirements.txt backend/requirements.txt
COPY database/orm/requirements.txt database/orm/requirements.txt
RUN pip install -r backend/requirements.txt -r database/orm/requirements.txt

# Same layout as the repo: backend/app/db.py imports ../database/orm, and
# FRONTEND_DIR defaults to ../front-end.
COPY database/orm/ database/orm/
COPY backend/ backend/
COPY front-end/ front-end/
COPY --from=frontend /build/react/dist front-end/react/dist
# Only the built login app is served; drop its sources from the image.
RUN rm -rf front-end/react/src front-end/react/node_modules \
    && useradd --create-home --uid 10001 app \
    && mkdir -p backend/uploads && chown -R app backend/uploads
USER app

WORKDIR /app/backend
EXPOSE 5000
# Render (and most hosts) inject $PORT. 2 workers x 4 threads is plenty for
# a free 512 MB instance.
CMD ["sh", "-c", "exec gunicorn --bind 0.0.0.0:${PORT} --workers 2 --threads 4 --timeout 60 --access-logfile - 'app:create_app()'"]
