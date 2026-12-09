ARG BASE_IMAGE
FROM ${BASE_IMAGE}
WORKDIR /app
COPY apply.cjs baseline-sha256.json /tmp/frame-cloud-image-import/
COPY payload /tmp/frame-cloud-image-import/payload
RUN node /tmp/frame-cloud-image-import/apply.cjs /app \
 && node --check src/production-packages.js \
 && node --check src/remote-studio.js
