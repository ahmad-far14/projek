#!/bin/bash
# Jalankan DI DALAM CT 105: bash /root/pasang-ct105.sh <stempel>
# Butuh /root/node.tar.gz (Node 24 linux-x64) & /root/projek-rilis.tgz (server + app/dist).
set -euo pipefail
export PATH=/opt/node-v24/bin:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin
STAMP=${1:?stempel}
APP=/opt/projek
# Node 24 terpisah di /opt
if [ -f /root/node.tar.gz ]; then
  rm -rf /opt/node-v24 && mkdir -p /opt/node-v24 && tar --no-same-owner -xzf /root/node.tar.gz -C /opt/node-v24 --strip-components=1
  ln -sf /opt/node-v24/bin/node /usr/local/bin/node; ln -sf /opt/node-v24/bin/npm /usr/local/bin/npm
fi
node -v
id projek >/dev/null 2>&1 || useradd --system --home /var/lib/projek --shell /usr/sbin/nologin projek
mkdir -p /var/lib/projek && chown projek:projek /var/lib/projek && chmod 750 /var/lib/projek
# Cadangan versi lama (tanpa node_modules) lalu pasang
if [ -d $APP ]; then tar -czf /root/projek-lama-$STAMP.tgz --exclude=node_modules -C $APP . ; fi
APK_LAMA=""; [ -f $APP/app/dist/unduh/projek.apk ] && cp $APP/app/dist/unduh/projek.apk /root/projek.apk.simpan && APK_LAMA=1
rm -rf $APP.baru && mkdir -p $APP.baru && tar --no-same-owner -xzf /root/projek-rilis.tgz -C $APP.baru
(cd $APP.baru/server && npm ci --omit=dev --no-audit --no-fund)
[ -n "$APK_LAMA" ] && mkdir -p $APP.baru/app/dist/unduh && cp /root/projek.apk.simpan $APP.baru/app/dist/unduh/projek.apk
rm -rf $APP.lama; [ -d $APP ] && mv $APP $APP.lama; mv $APP.baru $APP
# Rahasia dibuat sekali, acak, hanya root yang bisa baca
if [ ! -f /etc/projek.env ]; then
  umask 077
  cat > /etc/projek.env <<ENV
NODE_ENV=production
PORT=4000
DATA_DIR=/var/lib/projek
JWT_SECRET=$(node -e "console.log(require('crypto').randomBytes(48).toString('hex'))")
PUBLIC_URL=https://projek.deazschool.com
TZ_OFFSET_MIN=420
SEED=1
SIMULATOR=1
DEMO_LOGIN=1
ALLOW_SIMULATION=1
EXPOSE_OTP=1
ROUTING_URL=https://router.project-osrm.org
ENV
  chmod 600 /etc/projek.env
fi
cat > /etc/systemd/system/projek.service <<UNIT
[Unit]
Description=Projek (demo ojek online)
After=network-online.target
Wants=network-online.target
[Service]
User=projek
WorkingDirectory=$APP/server
EnvironmentFile=/etc/projek.env
Environment=STATIC_DIR=$APP/app/dist
ExecStart=/opt/node-v24/bin/node --disable-warning=ExperimentalWarning src/index.js
Restart=always
RestartSec=3
MemoryMax=1500M
[Install]
WantedBy=multi-user.target
UNIT
systemctl daemon-reload
systemctl enable projek >/dev/null 2>&1
systemctl restart projek
sehat() { node -e "fetch('http://127.0.0.1:4000/api/health').then(r=>r.text()).then(t=>{console.log(t);process.exit(t.includes('\"ok\":true')?0:1)}).catch(()=>process.exit(1))"; }
for i in $(seq 1 30); do sehat >/dev/null 2>&1 && break; sleep 1; done
if sehat; then echo "Projek jalan ($STAMP)";
else
  echo "GAGAL – pulihkan versi lama"; journalctl -u projek -n 30 --no-pager
  if [ -d $APP.lama ]; then rm -rf $APP; mv $APP.lama $APP; systemctl restart projek; fi
  exit 1
fi
