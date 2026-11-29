#!/bin/sh
set -eu

ROOT=/srv/www/webserver/zcurvedb
UNIT=/etc/systemd/system/zcurvedb.service

if [ "$(id -u)" -ne 0 ]; then
  echo "run this script with sudo" >&2
  exit 1
fi

test -s "$ROOT/app/build/Release/zcurvejs.node"
test -s "$ROOT/database/index.json.gz"
install -d -o tubic -g tubic "$ROOT/logs" "$ROOT/run"
install -o tubic -g tubic -m 0644 "$ROOT/deploy/config.env" "$ROOT/config.env"
install -m 0644 "$ROOT/deploy/zcurvedb.service" "$UNIT"
systemctl daemon-reload
systemctl enable zcurvedb.service
systemctl restart zcurvedb.service
systemctl --no-pager --full status zcurvedb.service
