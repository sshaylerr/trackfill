#!/bin/bash
# Safari's engine for checks: older WebKitGTK builds, each in an Ubuntu root of its own under /opt/wk-<name>. Needs root, debootstrap and xvfb, and a few minutes each.
#   tools/webkit/setup.sh jammy     WebKit 2.36, about iOS 15.4
#   tools/webkit/setup.sh kinetic   WebKit 2.38, about iOS 16.0
#   tools/webkit/setup.sh lunar     WebKit 2.40, about iOS 16.4
# The current one runs on Ubuntu 24.04 itself: apt-get install gir1.2-webkit2-4.1 python3-gi python3-gi-cairo xvfb xauth
# Never delete a root before unmounting its proc, dev/shm and dev.
set -e
N=$1; R=/opt/wk-$N; M=http://archive.ubuntu.com/ubuntu; [ "$N" = jammy ] || M=http://old-releases.ubuntu.com/ubuntu; [ -e "$R/.done" ] && exit 0
debootstrap --variant=minbase --keyring=/usr/share/keyrings/ubuntu-archive-keyring.gpg "$N" "$R" "$M"
echo "deb $M $N main universe" > "$R/etc/apt/sources.list"; cp /etc/resolv.conf "$R/etc/resolv.conf" || true
[ -n "$http_proxy" ] && echo "Acquire::http::Proxy \"$http_proxy\";" > "$R/etc/apt/apt.conf.d/99proxy"
mount -t proc proc "$R/proc" || true; mount --bind /dev "$R/dev" || true
chroot "$R" /bin/sh -c 'export DEBIAN_FRONTEND=noninteractive; apt-get update && (apt-get install -y --no-install-recommends gir1.2-webkit2-4.1 || apt-get install -y --no-install-recommends gir1.2-webkit2-4.0) && apt-get install -y --no-install-recommends python3-gi python3-gi-cairo xvfb xauth fonts-dejavu-core'
touch "$R/.done"
