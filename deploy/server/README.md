# ZCURVEDB server deployment

The live server is installed at `/srv/www/webserver/zcurvedb` and exposed at:

```
https://tubic.tju.edu.cn/zcurve/
```

The Node process listens only on `127.0.0.1:6816`. nginx terminates HTTPS and
forwards the `/zcurve/` prefix without stripping it, matching the server's
`--base-path /zcurve`. The service passes `--database-url local`, so this host
reads the complete database from its own `database/` directory instead of
proxying back to its public URL.

The `/zcurve/` nginx location also compresses text assets, JavaScript, CSS,
JSON, SVG and WebAssembly. Versioned static assets remain cacheable for one
year; API responses are generated per request and are compressed by nginx.

## Layout

```
/srv/www/webserver/zcurvedb/
  app/       application files
  database/  genome catalogue, sequence files and caches
  config/    runtime environment and nginx backups
  logs/      service output
  deploy/    service and nginx installation scripts
```

## Install

```sh
sudo /srv/www/webserver/zcurvedb/deploy/install-service.sh
sudo /srv/www/webserver/zcurvedb/deploy/install-nginx.sh
```

The nginx script appends one marked block to
`/etc/nginx/snippets/orifinder.conf`, validates the full nginx configuration,
and restores the previous file if validation fails. Its backup is stored under
`/srv/www/webserver/zcurvedb/config/nginx/`.

## Check

```sh
systemctl status zcurvedb
curl -fsS http://127.0.0.1:6816/zcurve/api/health
curl -fsS http://127.0.0.1:6816/zcurve/api/database
```
