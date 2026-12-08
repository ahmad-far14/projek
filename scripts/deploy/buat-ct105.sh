#!/bin/bash
# Jalankan di HOST Proxmox DEAZ (sekali): membuat CT 105 projek-demo. Tidak menyentuh CT lain.
set -euo pipefail
CTID=105
if pct status $CTID >/dev/null 2>&1; then echo "CT $CTID sudah ada – dilewati"; exit 0; fi
if ping -c1 -W1 192.168.1.115 >/dev/null 2>&1; then echo "IP 192.168.1.115 sudah dipakai – batal"; exit 1; fi
pct create $CTID local:vztmpl/debian-12-standard_12.12-1_amd64.tar.zst \
  --hostname projek-demo --cores 2 --memory 2048 --swap 512 \
  --rootfs local-lvm:10 --unprivileged 1 --features nesting=1 --onboot 1 \
  --net0 name=eth0,bridge=vmbr0,gw=192.168.1.1,ip=192.168.1.115/24,tag=600,type=veth \
  --description "Projek (demo ojek online) – menumpang di server DEAZ. Hapus: pct stop 105 && pct destroy 105"
pct start $CTID
for i in $(seq 1 30); do pct exec $CTID -- true 2>/dev/null && break; sleep 1; done
echo "CT $CTID jalan"
