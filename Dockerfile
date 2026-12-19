# Dependencies are plain JavaScript, so they are installed once on the build machine's own
# platform and copied into every architecture's image: npm never runs under emulation.
# (The only native package, pdf.js's optional canvas add-on, isn't used by the server.)
FROM --platform=$BUILDPLATFORM node:22-alpine AS deps
WORKDIR /deps
COPY server/package.json server/package-lock.json ./
# The meaning-search runtime ships builds for every browser; the server needs one (16 MB, not 145)
RUN npm ci --omit=dev --omit=optional --ignore-scripts && npm cache clean --force \
 && find node_modules/onnxruntime-web/dist -type f ! -name ort.node.min.mjs ! -name ort-wasm-simd-threaded.mjs ! -name ort-wasm-simd-threaded.wasm -delete \
 && rm -rf node_modules/protobufjs node_modules/@protobufjs node_modules/flatbuffers node_modules/long node_modules/platform node_modules/guid-typescript

FROM node:22-alpine
ENV NODE_ENV=production PORT=8080 HOST=0.0.0.0 JCAM_DATA=/data JCAM_WEB=/app/web JCAM_STARTERS=/app/starters JCAM_FORMS=/app/forms JCAM_FLAVOR=docker
RUN apk upgrade --no-cache
WORKDIR /app/server
COPY server/package.json server/package-lock.json ./
COPY --from=deps /deps/node_modules ./node_modules
COPY server/server.js server/ai.js server/resources.js server/docx.js server/accounts.js server/twofactor.js server/twofactor-off.js server/stats.js server/vault.js server/form8190.js server/reminders.js server/embed.js server/research.js server/healthcheck.js ./
COPY web /app/web
# Grievance starters (.docx) added to the Grievances tab on first start
COPY starters /app/starters
# Blank PS forms (PDF) added to the Forms tab on first start
COPY forms /app/forms
# The JCAM text is never baked into the image; it is downloaded and parsed on first run.
# App files stay owned by root (read-only for the app user); only /data is writable.
RUN rm -rf /app/web/editions /app/web/lib && mkdir -p /data && chown node:node /data && chmod 700 /data
USER node
VOLUME ["/data"]
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=10s --start-period=20s CMD ["node", "healthcheck.js"]
CMD ["node", "server.js"]
