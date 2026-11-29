FROM node:20-alpine AS frontend_builder

WORKDIR /frontend
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci

COPY frontend/ ./
ARG VITE_API_URL=""
ARG VITE_WS_URL=""
ARG VITE_FALLBACK_URLS=""
ENV VITE_API_URL=$VITE_API_URL \
    VITE_WS_URL=$VITE_WS_URL \
    VITE_FALLBACK_URLS=$VITE_FALLBACK_URLS

RUN npm run build

FROM nginx:alpine
RUN apk add --no-cache openssl \
    && mkdir -p /etc/nginx/ssl /etc/nginx/ssl-active /var/cache/nginx /var/log/nginx /var/www/certbot \
    && chown -R nginx:nginx /etc/nginx/ssl-active /var/cache/nginx /var/log/nginx /usr/share/nginx/html /var/www/certbot \
    && chmod 755 /etc/nginx/ssl-active

COPY --from=frontend_builder --chown=nginx:nginx /frontend/dist /usr/share/nginx/html
COPY --chown=nginx:nginx nginx/entrypoint.sh /usr/local/bin/genesis-nginx-entrypoint.sh
RUN chmod +x /usr/local/bin/genesis-nginx-entrypoint.sh

USER nginx
EXPOSE 8080 8443
ENTRYPOINT ["/usr/local/bin/genesis-nginx-entrypoint.sh"]

