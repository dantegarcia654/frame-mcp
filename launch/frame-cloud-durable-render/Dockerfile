ARG BASE_IMAGE=registry.fly.io/frame-mcp-dante@sha256:816569cc7fd7f44fc58f8b635df58d6551da6c4720c885ba47e2cf327a9c8af4
FROM ${BASE_IMAGE}
WORKDIR /app
ARG SOURCE_COMMIT=uncommitted
LABEL org.opencontainers.image.revision=${SOURCE_COMMIT}
COPY . /tmp/frame-durable-render
RUN node /tmp/frame-durable-render/apply.cjs /app \
 && node --check src/render-jobs.mjs && node --check src/render-worker.mjs \
 && node --check src/remote-studio.js && node --check src/hosted-run.js
