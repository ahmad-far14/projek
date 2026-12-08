#!/bin/bash
# Jalankan DI DALAM CT 103: bash /root/pasang-nginx-ct103.sh <stempel>
# Hanya MENAMBAH situs projek-demo; situs lain tidak diubah. Gagal nginx -t = situs baru dicabut, tanpa reload.
set -euo pipefail
STAMP=${1:?stempel}
tar -czf /root/cadangan-nginx-sebelum-projek-$STAMP.tgz -C /etc nginx
cp /root/nginx-projek-demo.conf /etc/nginx/sites-available/projek-demo
ln -sf /etc/nginx/sites-available/projek-demo /etc/nginx/sites-enabled/projek-demo
if nginx -t 2>&1; then systemctl reload nginx; echo "nginx di-reload"; else
  rm -f /etc/nginx/sites-enabled/projek-demo; echo "nginx -t GAGAL – situs projek-demo dicabut, tidak ada reload"; exit 1; fi
