#!/usr/bin/env bash
# Tests for the security-update helpers in ops/server/bin: linedesk-reboot-if-needed (when it reboots and when not, the
# window and its time zone, the alert after 7 days) and linedesk-updates (its JSON line). Nothing is rebooted: the
# commands it calls are stand-ins that write what they were asked.
#   bash scripts/server-updates.test.sh      (not as root: as root the scripts ignore the stand-ins)
set -uo pipefail
cd "$(dirname "$0")/.." || exit 1
bin=$PWD/ops/server/bin

failures=0
pass() { echo "ok   $1"; }
fail() { echo "FAIL $1"; failures=$((failures + 1)); }

tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
mkdir -p "$tmp/opt/app" "$tmp/state"
flag=$tmp/reboot-required
# Stand-ins: the live calls come from $tmp/calls (empty: cannot tell), a reboot and an alert are written down.
printf '#!/bin/sh\n[ -s %s/calls ] && cat %s/calls\n' "$tmp" "$tmp" >"$tmp/live-calls"
printf '#!/bin/sh\necho reboot >>%s/rebooted\n' "$tmp" >"$tmp/reboot"
printf '#!/bin/sh\necho "$1" >>%s/alerts\n' "$tmp" >"$tmp/alert"
chmod +x "$tmp/live-calls" "$tmp/reboot" "$tmp/alert"

# check <name> <want: reboot|none|refused|fails> <UTC time of the run, YYYY-mm-dd HH:MM> [VAR=value ...]
# refused: no reboot and exit 2 (a broken setting); fails: no reboot and exit 1. Both fail the unit, which sends its
# OnFailure alert.
check() {
  local name=$1 want=$2 at=$3 got status
  shift 3
  rm -f "$tmp/rebooted"
  env -i PATH="$PATH" TZ=UTC LINEDESK_APP_DIR="$tmp/opt/app" STATE_DIRECTORY="$tmp/state" LINEDESK_REBOOT_FLAG="$flag" \
    LINEDESK_LIVE_CALLS_CMD="$tmp/live-calls" LINEDESK_REBOOT_CMD="$tmp/reboot" LINEDESK_ALERT_CMD="$tmp/alert" \
    LINEDESK_APT_BUSY_CMD=false LINEDESK_REBOOT_HOLD=0 LINEDESK_NOW="$(date -u -d "$at" +%s)" "$@" \
    bash "$bin/linedesk-reboot-if-needed" >"$tmp/out" 2>&1
  status=$?
  if [ -e "$tmp/rebooted" ]; then got=reboot; elif [ "$status" = 2 ]; then got=refused
  elif [ "$status" = 1 ]; then got=fails; else got=none; fi
  if [ "$got" = "$want" ] && { [ "$status" = 0 ] || [ "$got" = refused ] || [ "$got" = fails ]; }; then pass "$name"; else
    fail "$name (wanted $want, got $got, exit $status): $(cat "$tmp/out")"
  fi
}
needed() { touch -d "$1 UTC" "$flag"; echo linux-image-6.8.0-151-generic >"$flag.pkgs"; }

echo "linedesk-reboot-if-needed"
rm -f "$flag"
echo 0 >"$tmp/calls"
check "no reboot needed: nothing happens" none "2026-11-28 04:00"
needed "2026-11-27 06:00"
check "needed, no calls, inside the window: reboots" reboot "2026-11-28 04:00"
check "at the window's start" reboot "2026-11-28 03:30"
check "at the window's end: outside" none "2026-11-28 05:00"
check "needed, outside the window" none "2026-11-28 12:00"
echo 2 >"$tmp/calls"
check "live calls: waits" none "2026-11-28 04:00"
: >"$tmp/calls"
check "cannot tell whether calls are live: waits" none "2026-11-28 04:00"
echo 'error' >"$tmp/calls"
check "a non-number from the call count: waits" none "2026-11-28 04:00"
echo 0 >"$tmp/calls"
check "apt is running: waits" none "2026-11-28 04:00" LINEDESK_APT_BUSY_CMD=true
check "window across midnight, after midnight" reboot "2026-11-28 00:15" LINEDESK_REBOOT_WINDOW=23:30-01:00
check "window across midnight, before midnight" reboot "2026-11-27 23:45" LINEDESK_REBOOT_WINDOW=23:30-01:00
check "window across midnight, outside" none "2026-11-28 01:05" LINEDESK_REBOOT_WINDOW=23:30-01:00
# 08:40 UTC is 03:40 in New York (EST, UTC-5, in November).
check "window in another time zone, inside" reboot "2026-11-28 08:40" LINEDESK_REBOOT_TZ=America/New_York
check "window in another time zone, outside there" none "2026-11-28 03:40" LINEDESK_REBOOT_TZ=America/New_York
check "the window from the server's own time zone" reboot "2026-11-28 08:40" TZ=America/New_York
check "off: never" none "2026-11-28 04:00" LINEDESK_REBOOT_WINDOW=off
for bad in 3:30-05:00 03:30 03:30-03:30 25:00-01:00 '03:30-05:00;reboot'; do
  check "window '$bad' refused" refused "2026-11-28 04:00" LINEDESK_REBOOT_WINDOW="$bad"
done
check "an unknown time zone: refused" refused "2026-11-28 04:00" LINEDESK_REBOOT_TZ=Mars/Olympus
grep -q 'not a time zone' "$tmp/out" && pass "says why" || fail "says why: $(cat "$tmp/out")"
# A deploy holds the receiver's lock: no reboot until it is done.
: >"$tmp/opt/deploy.lock"
flock "$tmp/opt/deploy.lock" sleep 3 &
sleep 0.3
check "a deploy is running: waits" none "2026-11-28 04:00"
wait
check "the deploy is done" reboot "2026-11-28 04:00"

ln -sf /dev/null "$tmp/opt/deploy.lock"
check "the deploy lock is a link: refused" fails "2026-11-28 04:00"
rm -f "$tmp/opt/deploy.lock"
mkfifo "$tmp/opt/deploy.lock"
check "the deploy lock is a FIFO: refused" fails "2026-11-28 04:00"
rm -f "$tmp/opt/deploy.lock"

echo "alert after 7 days"
rm -f "$tmp/alerts" "$tmp/state/alerted"
needed "2026-11-20 06:00"
echo 1 >"$tmp/calls"
check "6 days: no alert yet" none "2026-11-26 12:00"
[ ! -e "$tmp/alerts" ] && pass "no alert before 7 days" || fail "no alert before 7 days"
check "7 days: an alert" none "2026-11-27 12:00"
[ "$(grep -c . "$tmp/alerts" 2>/dev/null)" = 1 ] && pass "one alert" || fail "one alert"
check "later the same day" none "2026-11-27 20:00"
[ "$(grep -c . "$tmp/alerts")" = 1 ] && pass "still one alert that day" || fail "still one alert that day"
check "the next day" none "2026-11-28 12:30"
[ "$(grep -c . "$tmp/alerts")" = 2 ] && pass "one more the next day" || fail "one more the next day"
rm -f "$flag"
check "rebooted: done" none "2026-11-28 13:00"
[ ! -e "$tmp/state/alerted" ] && pass "the alert state is reset" || fail "the alert state is reset"

echo "linedesk-live-calls"
out=$(env -i PATH="$PATH" LINEDESK_NO_CALLS=1 LINEDESK_APP_DIR="$tmp/none" bash "$bin/linedesk-live-calls"); status=$?
[ "$status" = 0 ] && [ "$out" = 0 ] && pass "no calls on this server: 0" || fail "no calls on this server: exit $status, '$out'"
env -i PATH="$PATH" LINEDESK_APP_DIR="$tmp/none" bash "$bin/linedesk-live-calls" >/dev/null 2>&1
[ "$?" = 1 ] && pass "a stack it cannot ask: cannot tell" || fail "a stack it cannot ask: cannot tell"

echo "linedesk-updates"
mkdir -p "$tmp/boot"
touch "$tmp/boot/vmlinuz-6.8.0-99-generic" "$tmp/boot/vmlinuz-6.8.0-151-generic" "$tmp/boot/vmlinuz-6.8.0-149-generic"
needed "2026-11-26 06:11"
touch -d '2026-11-28 06:00 UTC' "$tmp/stamp"
line=$(LINEDESK_REBOOT_FLAG="$flag" LINEDESK_UNATTENDED_STAMP="$tmp/stamp" LINEDESK_BOOT_DIR="$tmp/boot" bash "$bin/linedesk-updates")
if python3 -I -c '
import json, sys
d = json.loads(sys.argv[1])
want = {"host", "security_upgradable", "upgradable", "reboot_required", "reboot_required_since", "unattended_last_run",
        "kernel_running", "kernel_newest_installed", "uptime_s"}
assert set(d) == want, set(d) ^ want
assert d["reboot_required"] is True and d["reboot_required_since"] == int(sys.argv[2]), d
assert d["unattended_last_run"] == int(sys.argv[3]), d
assert d["kernel_newest_installed"] == "6.8.0-151-generic", d
assert isinstance(d["security_upgradable"], int) and isinstance(d["upgradable"], int) and d["uptime_s"] > 0, d
assert d["security_upgradable"] <= d["upgradable"], d
' "$line" "$(stat -c %Y "$flag")" "$(stat -c %Y "$tmp/stamp")"; then pass "one JSON line with every field"; else
  fail "one JSON line with every field: $line"
fi
[ "$(grep -c . <<<"$line")" = 1 ] && pass "exactly one line" || fail "exactly one line"
rm -f "$flag" "$tmp/stamp"
line=$(LINEDESK_REBOOT_FLAG="$flag" LINEDESK_UNATTENDED_STAMP="$tmp/stamp" LINEDESK_UNATTENDED_LOG="$tmp/none" \
  LINEDESK_BOOT_DIR="$tmp/boot" bash "$bin/linedesk-updates")
grep -q '"reboot_required":false,"reboot_required_since":null,"unattended_last_run":null' <<<"$line" &&
  pass "no reboot needed, never ran: false and nulls" || fail "no reboot needed, never ran: $line"

[ "$failures" = 0 ] || { echo "$failures failed"; exit 1; }
echo "all passed"
