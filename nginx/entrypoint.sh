#!/bin/sh
set -eu

SSL_SRC="/etc/nginx/ssl"
SSL_ACTIVE="/etc/nginx/ssl-active"

mkdir -p "$SSL_ACTIVE"

if [ -s "$SSL_SRC/fullchain.pem" ] && [ -s "$SSL_SRC/privkey.pem" ]; then
  cp "$SSL_SRC/fullchain.pem" "$SSL_ACTIVE/fullchain.pem"
  cp "$SSL_SRC/privkey.pem" "$SSL_ACTIVE/privkey.pem"
  chmod 600 "$SSL_ACTIVE/privkey.pem"
  chmod 644 "$SSL_ACTIVE/fullchain.pem"
elif [ ! -s "$SSL_ACTIVE/fullchain.pem" ] || [ ! -s "$SSL_ACTIVE/privkey.pem" ]; then
  echo "No TLS certs found in /etc/nginx/ssl — generating self-signed fallback cert for startup safety."
  openssl req -x509 -nodes -days 365 -newkey rsa:2048 \
    -keyout "$SSL_ACTIVE/privkey.pem" \
    -out "$SSL_ACTIVE/fullchain.pem" \
    -subj "/CN=genesis.local" 2>/dev/null
  chmod 600 "$SSL_ACTIVE/privkey.pem"
  chmod 644 "$SSL_ACTIVE/fullchain.pem"
fi

exec nginx -g "daemon off;"
