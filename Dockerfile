FROM node:22-alpine
ENV NODE_ENV=production PORT=8080 HOST=0.0.0.0 JCAM_DATA=/data JCAM_WEB=/app/web JCAM_FLAVOR=docker
RUN apk upgrade --no-cache
WORKDIR /app/server
COPY server/package.json server/package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts && npm cache clean --force
COPY server/server.js server/resources.js server/docx.js ./
COPY web /app/web
# The JCAM text is never baked into the image; it is downloaded and parsed on first run.
# App files stay owned by root (read-only for the app user); only /data is writable.
RUN rm -rf /app/web/editions /app/web/lib && mkdir -p /data && chown node:node /data && chmod 700 /data
USER node
VOLUME ["/data"]
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s CMD wget -qO- --header "X-JCAM: 1" http://127.0.0.1:8080/api/health >/dev/null || exit 1
CMD ["node", "server.js"]
