#!/bin/sh
# Starts as root only to set network routes, then runs Kontrolrum as nobody:users (99:100).
# HOST_ROUTE: when the container also has its own LAN IP (macvlan), the Unraid host is unreachable over that
# interface, so send traffic for the host through the Docker bridge instead, e.g. "192.168.1.10 via 172.31.250.1".
# Replies to connections that arrived through the bridge (published ports) must also leave through the bridge,
# otherwise LAN clients get answers from the bridge address via the macvlan side and drop them.
# The routes vanish when a network is reconnected while the container runs (Unraid's rc.docker does that when
# Docker restarts), so a small root loop puts them back every ROUTE_CHECK seconds.
set -e
set_routes() {
  ip route replace $HOST_ROUTE || return 1
  GW=$(echo "$HOST_ROUTE" | awk '{for (i = 1; i <= NF; i++) if ($i == "via") print $(i + 1)}')
  DEV=$(ip -4 route get "$GW" | awk '{for (i = 1; i <= NF; i++) if ($i == "dev") print $(i + 1)}')
  SRC=$(ip -4 route get "$GW" | awk '{for (i = 1; i <= NF; i++) if ($i == "src") print $(i + 1)}')
  ip rule del from "$SRC" table 100 2>/dev/null || true
  ip rule add from "$SRC" table 100 priority 100
  ip route replace default via "$GW" dev "$DEV" table 100
}
routes_ok() {
  ip route show $(echo "$HOST_ROUTE" | awk '{print $1}') | grep -q . &&
    ip route show table 100 | grep -q "^default via $GW dev $DEV" &&
    ip rule | grep -q "from $SRC lookup 100" &&
    [ "$(ip -4 route get "$GW" | awk '{for (i = 1; i <= NF; i++) if ($i == "dev") print $(i + 1)}')" = "$DEV" ]
}
if [ -n "$HOST_ROUTE" ] && [ "$(id -u)" = "0" ]; then
  if set_routes; then
    (while sleep "${ROUTE_CHECK:-20}"; do
      routes_ok 2>/dev/null || { set_routes >/dev/null 2>&1 && echo "Netværksruter genoprettet ($HOST_ROUTE)"; } || true
    done) &
  else
    echo "Kunne ikke sætte rute: $HOST_ROUTE (mangler --cap-add NET_ADMIN?)"
  fi
fi
if [ "$(id -u)" = "0" ]; then
  chown -R "${PUID:-99}:${PGID:-100}" /data 2>/dev/null || true
  exec su-exec "${PUID:-99}:${PGID:-100}" "$@"
fi
exec "$@"
