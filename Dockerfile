FROM node:22-alpine
ENV NODE_ENV=production PORT=8080 HOST=0.0.0.0 JCAM_DATA=/data JCAM_WEB=/app/web
WORKDIR /app/server
COPY server/package.json server/package-lock.json* ./
RUN npm install --omit=dev && npm cache clean --force
COPY server/server.js ./
COPY web /app/web
# The JCAM text is never baked into the image; it is downloaded and parsed on first run.
RUN rm -rf /app/web/editions && mkdir -p /data && chown -R node:node /data
USER node
VOLUME ["/data"]
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s CMD wget -qO- http://127.0.0.1:8080/api/health >/dev/null || exit 1
CMD ["node", "server.js"]
