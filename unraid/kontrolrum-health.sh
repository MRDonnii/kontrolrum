#!/bin/bash
# Kontrolrum: hourly read-only health snapshot of the Unraid host for the Sundhed page.
# Writes /mnt/user/backup/.unraid-health.json (Kontrolrum mounts the backup share read-only at /backup).
# Reads only: zpool status, smartctl (skips disks in standby), emhttp var.ini. Changes nothing.
set -u
OUT=/mnt/user/backup/.unraid-health.json
TMP=$(mktemp)
esc() { printf '%s' "$1" | sed 's/\\/\\\\/g; s/"/\\"/g' | tr -d '\n\r\t'; }
{
  printf '{"job":"unraid-health","finished":%s' "$(date +%s)"
  st=$(grep -m1 '^mdState=' /var/local/emhttp/var.ini 2>/dev/null | cut -d'"' -f2)
  printf ',"array":"%s"' "$(esc "$st")"
  printf ',"pools":['
  first=1
  for p in $(zpool list -H -o name 2>/dev/null); do
    h=$(zpool list -H -o health "$p")
    scan=$(zpool status "$p" | sed -n 's/^ *scan: //p' | head -1)
    errs=$(zpool status "$p" | sed -n 's/^errors: //p' | head -1)
    [ $first -eq 1 ] || printf ','; first=0
    printf '{"name":"%s","health":"%s","scan":"%s","errors":"%s"}' "$(esc "$p")" "$(esc "$h")" "$(esc "$scan")" "$(esc "$errs")"
  done
  printf '],"disks":['
  first=1
  for n in $(lsblk -dno NAME,TYPE,TRAN | awk '$2=="disk" && $3!="usb" && $1 ~ /^(sd|nvme)/ {print $1}'); do
    d=/dev/$n
    if ! smartctl -n standby -i "$d" >/dev/null 2>&1; then standby=true; else standby=false; fi
    model=$(smartctl -i "$d" 2>/dev/null | grep -m1 -E 'Device Model|Model Number' | sed 's/.*:\s*//')
    health=$(smartctl -n standby -H "$d" 2>/dev/null | grep -m1 -iE 'overall-health|SMART Health Status' | sed 's/.*:\s*//')
    test=$(smartctl -n standby -l selftest "$d" 2>/dev/null | grep -m1 -iE '^ *#? *[0-9]+ +(short|extended|long)' | tr -s ' ')
    temp=$(smartctl -n standby -A "$d" 2>/dev/null | grep -m1 -iE '^Temperature:|Temperature_Celsius|Airflow_Temperature' | awk '{for(i=NF;i>0;i--) if ($i ~ /^[0-9]+$/) {print $i; exit}}')
    [ $first -eq 1 ] || printf ','; first=0
    printf '{"dev":"%s","model":"%s","health":"%s","selftest":"%s","temp":"%s","standby":%s}' "$n" "$(esc "$model")" "$(esc "$health")" "$(esc "$test")" "$(esc "${temp:-}")" "$standby"
  done
  printf '],"ok":true}\n'
} > "$TMP" && chmod 644 "$TMP" && mv "$TMP" "$OUT"
