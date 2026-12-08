#!/usr/bin/env bash
# CI: playwright's browsers' system libraries (apt), surviving a stalled Ubuntu mirror.
# Usage: scripts/playwright-deps.sh <package> <playwright install args...>
#   e.g. scripts/playwright-deps.sh @jobdeputy/web install-deps chromium webkit
#
# A mirror that stalled mid-download used to hang apt until the job's time ran out (four
# browser shards on 2026-12-03). apt now gives up on a stalled connection after 30 s and tries
# again itself; should a whole try still stall, it is stopped after 8 minutes and the lingering
# apt (sudo runs it outside timeout's reach) killed, so the next try gets the dpkg lock.
set -uo pipefail
package=$1
shift

echo 'Acquire::http::Timeout "30"; Acquire::https::Timeout "30"; Acquire::Retries "3";' |
  sudo tee /etc/apt/apt.conf.d/99-ci-network >/dev/null

for try in 1 2 3; do
  timeout --kill-after=30 480 pnpm --filter "$package" exec playwright "$@" && exit 0
  echo "::warning::Installing the system libraries failed or stalled (try $try of 3)"
  sudo pkill -KILL -x apt-get || true
  sudo pkill -KILL -x apt || true
  # Wait for the lock to be free, then finish anything dpkg had begun.
  for _ in $(seq 1 30); do
    sudo fuser /var/lib/dpkg/lock-frontend >/dev/null 2>&1 || break
    sleep 2
  done
  sudo dpkg --configure -a || true
  # The runner's own Region mirror (us-east-1.ec2.archive.ubuntu.com) stalled on every try on
  # 2026-12-08, so each later try uses another mirror: Azure's, then the main archive (the last
  # try has none left to switch to). HTTPS, as the runner's own source. Only Ubuntu archive URIs
  # change (each URI in a deb822 `URIs:` line, or a sources.list line); other repositories stay.
  # The runner is thrown away after the job, so the switch is not undone.
  [ "$try" -lt 3 ] || continue
  case $try in
    1) mirror=https://azure.archive.ubuntu.com/ubuntu ;;
    2) mirror=https://archive.ubuntu.com/ubuntu ;;
  esac
  echo "Switching the Ubuntu mirror to $mirror"
  for list in /etc/apt/sources.list.d/ubuntu.sources /etc/apt/sources.list; do
    [ -f "$list" ] || continue
    sudo sed -i -E "s#https?://[^[:space:]]*archive\.ubuntu\.com/ubuntu/?([[:space:]]|\$)#$mirror\1#g" "$list" ||
      echo "::warning::Could not rewrite $list"
  done
  if grep -rqs "$mirror" /etc/apt/sources.list /etc/apt/sources.list.d/; then
    echo "Ubuntu sources now use $mirror"
  else
    echo "::warning::No Ubuntu source uses $mirror; the next try may hit the same mirror"
  fi
  sudo timeout 120 apt-get update -q ||
    echo "::warning::apt-get update failed or stalled on $mirror; trying the install anyway"
done
exit 1
