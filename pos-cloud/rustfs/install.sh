#!/usr/bin/env bash
# Installs RustFS as a systemd service on the pos-cloud server (x86_64, root).
# Safe to run again: keys and photos are kept.
set -euo pipefail
VERSION=1.1.0
SHA256=13774255d281bd54e0b8d44c63dc9e6923b64fe347eedfd23a2177733a108018
cd "$(dirname "$0")"

if [ "$(cat /usr/local/share/rustfs.version 2>/dev/null)" != "$VERSION" ]; then
  tmp=$(mktemp -d /var/tmp/rustfs.XXXXXX)
  trap 'rm -rf "$tmp"' EXIT
  curl -fsSL -o "$tmp/rustfs.zip" \
    "https://github.com/rustfs/rustfs/releases/download/$VERSION/rustfs-linux-x86_64-musl-v$VERSION.zip"
  echo "$SHA256  $tmp/rustfs.zip" | sha256sum -c -
  python3 -I - "$tmp" <<'PY'
import shutil, sys, zipfile
z = zipfile.ZipFile(sys.argv[1] + '/rustfs.zip')
name = next(n for n in z.namelist() if n.split('/')[-1] == 'rustfs')
with z.open(name) as src, open(sys.argv[1] + '/rustfs', 'wb') as dst:
    shutil.copyfileobj(src, dst)
PY
  install -m 755 "$tmp/rustfs" /usr/local/bin/rustfs
  echo "$VERSION" > /usr/local/share/rustfs.version
fi

id rustfs >/dev/null 2>&1 || useradd --system --home-dir /var/lib/rustfs --shell /usr/sbin/nologin rustfs
if [ ! -f /etc/rustfs.env ]; then
  (umask 077; cat > /etc/rustfs.env <<ENV
RUSTFS_ACCESS_KEY=$(openssl rand -hex 10)
RUSTFS_SECRET_KEY=$(openssl rand -hex 24)
RUSTFS_ADDRESS=127.0.0.1:9000
RUSTFS_CONSOLE_ENABLE=false
ENV
  )
fi
install -m 644 rustfs.service /etc/systemd/system/rustfs.service
systemctl daemon-reload
systemctl enable rustfs
systemctl restart rustfs
for _ in $(seq 20); do
  curl -fs -m 2 http://127.0.0.1:9000/health >/dev/null && { echo "RustFS $VERSION is running"; exit 0; }
  sleep 1
done
journalctl -u rustfs -n 30 --no-pager
exit 1
