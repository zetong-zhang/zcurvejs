#!/bin/sh
set -eu

ROOT=/srv/www/webserver/zcurvedb
CONF=/etc/nginx/snippets/orifinder.conf
MARKER='# ZCURVEDB: proxy /zcurve/ to the local Node service'
OLD_MARKER='# ZCURVEDB: proxy /zcurvedb/ to the local Node service'
GZIP_MARKER='# ZCURVEDB: compress compressible responses'
GZIP_TYPES='    gzip_types text/plain text/css text/javascript application/javascript application/json image/svg+xml application/wasm;'
STAMP=$(date +%Y%m%d-%H%M%S)
BACKUP="$ROOT/config/nginx/orifinder.conf.bak.$STAMP"
STAGED="$ROOT/config/nginx/orifinder.conf.staged"

if [ "$(id -u)" -ne 0 ]; then
  echo "run this script with sudo" >&2
  exit 1
fi

if grep -qF "$MARKER" "$CONF"; then
  echo "the ZCURVEDB nginx location already exists"
else
  cp -a "$CONF" "$BACKUP"
  if grep -qF "$OLD_MARKER" "$CONF"; then
    old_matches=$(grep -oF '/zcurvedb' "$CONF" | wc -l)
    if [ "$old_matches" -ne 4 ]; then
      echo "unexpected /zcurvedb references in $CONF; refusing to migrate automatically" >&2
      rm -f "$STAGED"
      exit 1
    fi
    sed 's#/zcurvedb#/zcurve#g' "$CONF" > "$STAGED"
    echo "migrated /zcurvedb/ to /zcurve/"
  else
    cp -a "$CONF" "$STAGED"
    printf '\n%s\n' "$MARKER" >> "$STAGED"
    cat >> "$STAGED" <<'EOF'
location = /zcurve {
    return 301 /zcurve/;
}
location /zcurve/ {
    # ZCURVEDB: compress compressible responses
    gzip on;
    gzip_proxied any;
    gzip_vary on;
    gzip_min_length 1024;
    gzip_comp_level 5;
    gzip_types text/plain text/css text/javascript application/javascript application/json image/svg+xml application/wasm;
    client_max_body_size 100m;
    proxy_pass http://127.0.0.1:6816;
    proxy_http_version 1.1;
    proxy_intercept_errors on;
    proxy_set_header Host $host;
    proxy_set_header X-Real-IP $remote_addr;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_read_timeout 900s;
}
EOF
  fi
  install -m 0644 "$STAGED" "$CONF"
  echo "backup: $BACKUP"
fi

# Existing installations predate compression. Add it to the existing location
# without rewriting the other nginx configuration.
if ! grep -qF "$GZIP_MARKER" "$CONF"; then
  cp -a "$CONF" "$BACKUP"
  awk '
    /^location \/zcurve\/ \{$/ {
      print
      found = 1
      print "    # ZCURVEDB: compress compressible responses"
      print "    gzip on;"
      print "    gzip_proxied any;"
      print "    gzip_vary on;"
      print "    gzip_min_length 1024;"
      print "    gzip_comp_level 5;"
      print "    gzip_types text/plain text/css text/javascript application/javascript application/json image/svg+xml application/wasm;"
      next
    }
    { print }
    END {
      if (!found) exit 2
    }
  ' "$CONF" > "$STAGED"
  install -m 0644 "$STAGED" "$CONF"
  echo "enabled ZCURVEDB gzip compression"
  echo "backup: $BACKUP"
fi

# Older installations may already have the block but not the textual JavaScript
# MIME type used by the application server.
if ! grep -q '^[[:space:]]*gzip_types .*text/javascript.*;$' "$CONF"; then
  cp -a "$CONF" "$BACKUP"
  sed "s#^[[:space:]]*gzip_types .*;#$GZIP_TYPES#" "$CONF" > "$STAGED"
  install -m 0644 "$STAGED" "$CONF"
  echo "updated ZCURVEDB gzip MIME types"
  echo "backup: $BACKUP"
fi

if ! nginx -t; then
  if [ -f "$BACKUP" ]; then
    install -m 0644 "$BACKUP" "$CONF"
    echo "nginx rejected the configuration; restored $BACKUP" >&2
  fi
  rm -f "$STAGED"
  exit 1
fi

rm -f "$STAGED"
nginx -s reload
echo "nginx reloaded"
