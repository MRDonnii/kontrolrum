FROM node:22-alpine
ENV NODE_ENV=production PORT=8470 DATA_DIR=/data TZ=Europe/Copenhagen
RUN apk add --no-cache tzdata iproute2 su-exec
WORKDIR /app
COPY package.json LICENSE THIRD-PARTY-NOTICES.md ./
COPY server ./server
COPY seed ./seed
COPY public ./public
COPY docker-entrypoint.sh /usr/local/bin/docker-entrypoint.sh
RUN chmod -R a+rX /app && chmod 755 /usr/local/bin/docker-entrypoint.sh
VOLUME /data
EXPOSE 8470 80
HEALTHCHECK --interval=60s --timeout=5s CMD wget -qO- http://127.0.0.1:8470/healthz >/dev/null || exit 1
ENTRYPOINT ["/usr/local/bin/docker-entrypoint.sh"]
CMD ["node", "server/index.js"]
