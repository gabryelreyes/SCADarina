# Stage 1: bundle CodeMirror into a single ES module (see editor-build/).
# Only the bundle is copied into the final image; Node is discarded.
FROM node:24-alpine AS editor-build
WORKDIR /build
COPY editor-build/package.json editor-build/package-lock.json ./
RUN npm ci --no-fund --no-audit
COPY editor-build/entry.js ./
RUN npm run build

FROM debian:bookworm-slim

RUN apt-get update && apt-get install -y --no-install-recommends \
    curl \
    ca-certificates \
    gnupg \
    libgl1-mesa-glx \
    fonts-dejavu-core \
    python3 \
    python3-flask \
    openscad \
    && echo 'deb http://download.opensuse.org/repositories/home:/t-paul/Debian_12/ /' > /etc/apt/sources.list.d/home:t-paul.list \
    && curl -fsSL https://download.opensuse.org/repositories/home:t-paul/Debian_12/Release.key | gpg --dearmor > /etc/apt/trusted.gpg.d/home_t-paul.gpg \
    && apt-get update \
    && apt-get install -y --no-install-recommends openscad-nightly \
    && apt-get purge -y --auto-remove curl gnupg \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY app.py /app/
COPY static /app/static/
COPY --from=editor-build /build/codemirror.bundle.js /app/static/js/vendor/codemirror.bundle.js

EXPOSE 5000
CMD ["python3", "app.py"]
