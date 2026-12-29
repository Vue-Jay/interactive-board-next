FROM node:24-alpine AS web
WORKDIR /build
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY tsconfig*.json vite.config.ts index.html ./
COPY src ./src
COPY public ./public
ARG VITE_LEKTRUS_KEEP_TRIAL_ORIGIN=false
RUN VITE_LEKTRUS_BACKEND=selfhost VITE_LEKTRUS_API_ORIGIN= VITE_LEKTRUS_KEEP_TRIAL_ORIGIN=$VITE_LEKTRUS_KEEP_TRIAL_ORIGIN npm run build

FROM caddy:2.10.2-alpine AS proxy

FROM python:3.12.10-slim
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 LEKTRUS_ASSETS_DIR=/data/assets HOME=/home/lektrus
ENV LEKTRUS_DEPLOYMENT_ORIGINS=https://lektrus.ru,https://www.lektrus.ru,https://lectrus.ru,https://www.lectrus.ru,https://lektrus-vuejay.msk1.amvera.tech
ENV LEKTRUS_PUBLIC_ORIGIN=https://lektrus.ru LEKTRUS_ANDROID_RELEASE_DIR=/data/android-releases
# Release defaults: initialize the versioned schema and enable the native
# writer for newly created boards. Existing Legacy boards are not migrated.
# To pause new native creation, set LEKTRUS_INK_VNEXT_PAUSE_NEW_BOARDS=true
# without disabling the gateway for already migrated/native boards.
ENV LEKTRUS_APPLY_SCHEMA=true LEKTRUS_INK_VNEXT_NEW_BOARDS=true LEKTRUS_INK_VNEXT_INSTALL_SCHEMA=true
# Trial-only default: the Publisher passes VITE_LEKTRUS_KEEP_TRIAL_ORIGIN=true
# for lectrus.ru. Pause vNext creation there; keep the native gateway enabled
# for existing vNext boards. A normal release build keeps its original default.
ARG VITE_LEKTRUS_KEEP_TRIAL_ORIGIN=false
ENV LEKTRUS_INK_VNEXT_PAUSE_NEW_BOARDS=${VITE_LEKTRUS_KEEP_TRIAL_ORIGIN}
# Only an authenticated administrator with a fresh version-bound clearance
# can migrate an individual compatible board. No automatic inventory migration.
# Operators can pause new cutovers with an explicit false runtime override.
ENV LEKTRUS_ADMIN_MIGRATION_ENABLED=true
WORKDIR /srv/lektrus
COPY server/requirements.txt .
RUN apt-get update \
    && apt-get install -y --no-install-recommends gosu \
    && rm -rf /var/lib/apt/lists/* \
    && pip install --no-cache-dir -r requirements.txt \
    && useradd --create-home --uid 10001 lektrus \
    && mkdir -p /data
COPY server/*.py ./
COPY server/sql ./sql
# Explicit native release installer; ordinary schema application stays unchanged.
COPY server/experimental_sql ./experimental_sql
COPY --from=web /build/dist /srv/web
COPY --from=proxy /usr/bin/caddy /usr/bin/caddy
COPY deploy/amvera/Caddyfile deploy/amvera/start.sh ./
EXPOSE 8080
ENTRYPOINT ["/bin/bash", "/srv/lektrus/start.sh"]
