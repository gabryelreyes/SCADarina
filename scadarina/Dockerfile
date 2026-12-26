# Stage 1: bundle CodeMirror into a single ES module (see editor-build/).
# Only the bundle is copied into the final image; Node is discarded.
FROM node:24-alpine AS editor-build
WORKDIR /build
COPY editor-build/package.json editor-build/package-lock.json ./
RUN npm ci --no-fund --no-audit
COPY editor-build/entry.js ./
RUN npm run build

# Stage 2: fetch scadformat, the formatter behind "Format code". Its project only
# publishes an x86-64 Linux binary; on other platforms the image is built without
# it and the app says so when formatting is asked for.
FROM alpine:3 AS formatter
ARG SCADFORMAT_VERSION=v0.10
ARG SCADFORMAT_SHA256=d66bb65668dc2a90d5e7856a8829008f83b44365b8a46e6d2c6bed579db4ff86
RUN mkdir /out \
    && if [ "$(apk --print-arch)" = "x86_64" ]; then \
         wget -q -O /tmp/scadformat.zip "https://github.com/hugheaves/scadformat/releases/download/${SCADFORMAT_VERSION}/linux.zip" \
         && echo "${SCADFORMAT_SHA256}  /tmp/scadformat.zip" | sha256sum -c - \
         && unzip -q /tmp/scadformat.zip scadformat -d /out \
         && chmod 755 /out/scadformat; \
       else \
         echo "no scadformat binary for $(apk --print-arch): the image is built without the formatter"; \
       fi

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
COPY --from=formatter /out/ /usr/local/bin/

EXPOSE 5000
CMD ["python3", "app.py"]
