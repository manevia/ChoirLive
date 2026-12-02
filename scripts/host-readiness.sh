#!/usr/bin/env bash
# ChoirLive host inventory. Read-only: does not install, restart, or change anything.
set -u
printf '%s\n' 'ChoirLive host readiness inventory (READ ONLY)' '=========================================='
printf 'Host: '; hostname 2>/dev/null || printf '%s\n' unavailable
printf 'UTC: '; date -u +'%Y-%m-%dT%H:%M:%SZ'
printf 'Kernel: '; uname -sr 2>/dev/null || true
printf 'Architecture: '; uname -m 2>/dev/null || true
printf 'CPUs: '; if command -v nproc >/dev/null; then nproc; else printf '%s\n' unknown; fi
printf '\nMemory:\n'; if command -v free >/dev/null; then free -h; else printf '%s\n' unavailable; fi
printf '\nDisk (root filesystem):\n'; df -h / 2>/dev/null || true
printf '\nDocker:\n'
if command -v docker >/dev/null; then
 docker version --format 'Docker server: {{.Server.Version}}' 2>/dev/null || printf '%s\n' 'Docker daemon unavailable'
 printf '\nExisting container names and states:\n'
 docker ps --format '{{.Names}} | {{.Status}}' 2>/dev/null || true
else
 printf '%s\n' 'Docker not installed'
fi
printf '\nListening TCP ports 22, 80, 443, 8090 (audit existing listeners before deployment):\n'
if command -v ss >/dev/null; then
 ss -H -ltn 2>/dev/null | awk '$4 ~ /:(22|80|443|8090)$/ {print $4, $1}' || true
else
 printf '%s\n' 'ss unavailable'
fi
printf '\nUDP ports currently bound within ChoirCore planned 40000-40100 range:\n'
if command -v ss >/dev/null; then
 ss -H -lun 2>/dev/null | awk '{
   addr=$4; sub(/.*:/,"",addr);
   if (addr ~ /^[0-9]+$/ && addr>=40000 && addr<=40100) print $4
 }' || true
fi
printf '\nFirewall summary (does not demonstrate provider firewall or Internet reachability):\n'
if command -v ufw >/dev/null; then ufw status 2>/dev/null | head -35; else printf '%s\n' 'ufw not available'; fi
printf '\nIMPORTANT: This output does NOT prove port availability for future services, HTTPS, DNS, UDP reachability, ICE, or audio quality.\n'
printf '%s\n' 'Do not deploy to a CNTE/shared host until workload isolation, capacity, port use, and backup ownership are reviewed.'
