#!/usr/bin/env bash
# CI: playwright's browsers' system libraries (apt), surviving a stalled Ubuntu mirror.
# Usage: scripts/playwright-deps.sh <package> <playwright install args...>
#   e.g. scripts/playwright-deps.sh @jobdeputy/web install-deps chromium webkit
#
# A mirror that stalled mid-download used to hang apt until the job's time ran out (four
# browser shards on 2026-12-03). apt now gives up on a stalled connection after 30 s and tries
# again itself; should a whole try still stall, it is stopped after 8 minutes and the lingering
# apt (sudo runs it outside timeout's reach) killed, so the next try gets the dpkg lock.
#
# #622: with JD_DEBS_DIR set (a folder the workflow keeps in the Actions cache), the packages
# apt downloaded are kept there, and put back where apt looks before it downloads, so a slow
# mirror costs a few packages, not all 222 MB. A mirror that was slow, not stalled, took over
# 20 minutes in 10 of 40 Web runs on 2026-12-21 and ran browser parts out of time.
# - apt does not check a package it finds already downloaded (only its size), so each kept
#   file is checked here first: its SHA-256 must be the one Ubuntu's signed list gives for that
#   package and version. One that fails (changed, damaged, or no longer the current version) is
#   dropped, and apt downloads it.
# - What apt has is kept after every run, failed ones too: a run that ran out of time on a slow
#   mirror leaves what it got for its re-run. When the kept set changed, JD_DEBS_KEY (a hash of
#   its file names) is written to GITHUB_ENV, and the workflow saves the folder under it.
set -uo pipefail
package=$1
shift
# Where apt keeps what it downloads, and the runner's list of mirrors (both real paths, but
# for the script's test).
archives="${JD_APT_ARCHIVES:-/var/cache/apt/archives}"
mirrors="${JD_APT_MIRRORS:-/etc/apt/apt-mirrors.txt}"
sources="${JD_APT_SOURCES:-/etc/apt/sources.list.d}"
debs="${JD_DEBS_DIR:-}"
debs="${debs/#\~/$HOME}"
# The kept set, as one word: a hash of its file names (a name carries the version).
kept_set() { find "$debs" -name '*.deb' 2>/dev/null | sed 's#.*/##' | sort | sha256sum | cut -c1-32; }
# #648: a package source that is not Ubuntu's can fail the whole install: apt-get update ends in
# an error when any one source does, and playwright stops there. GitHub's runners come with
# Microsoft's (packages.microsoft.com), which answered 403 on 2026-12-21: three tries failed in
# 12 seconds, a part of main's browser tests never ran, and the release was held. The browsers'
# libraries all come from Ubuntu, so apt runs without the others from the first try (left out
# only after a failed one, the failure would also count as a slow mirror and switch a good one).
# Under a name apt passes over without a word; the runner is thrown away after the job.
for other in "$sources"/*.list "$sources"/*.sources; do
  [ -f "$other" ] || continue
  grep -qE 'ubuntu\.com|apt-mirrors\.txt' "$other" && continue
  sudo mv "$other" "$other.disabled" &&
    echo "Left out ${other##*/}: not Ubuntu's, and the browsers need nothing from it"
done
restored=""
if [ -n "$debs" ] && compgen -G "$debs/*.deb" >/dev/null; then
  restored=$(kept_set)
  # The signed list of today, to check the kept files against.
  sudo timeout 120 apt-get update -q >/dev/null 2>&1 ||
    echo "::warning::apt-get update failed or stalled; kept packages are checked against the list the runner has"
  put=0
  dropped=0
  for file in "$debs"/*.deb; do
    # The file's own name for itself (apt's name for it: an epoch's colon is %3a), its
    # SHA-256, and the signed list's SHA-256 for that package and version.
    read -r name version arch <<<"$(dpkg-deb -W --showformat='${Package} ${Version} ${Architecture}' "$file" 2>/dev/null)"
    sum=$(sha256sum "$file" | cut -d' ' -f1)
    signed=$(apt-cache show "$name=$version" 2>/dev/null | awk '$1 == "SHA256:" { print $2 }')
    if [ -n "${arch:-}" ] && [ "${file##*/}" = "${name}_${version//:/%3a}_${arch}.deb" ] &&
      [ -n "$sum" ] && grep -qx "$sum" <<<"$signed" &&
      sudo cp "$file" "$archives"/; then
      put=$((put + 1))
    else
      rm -f "$file"
      dropped=$((dropped + 1))
    fi
  done
  echo "Put $put kept packages where apt looks before it downloads; dropped $dropped that Ubuntu's signed list does not vouch for (apt downloads those)."
fi
# After every run of this script: keep exactly the packages apt has now, for the next run, and
# say so to the workflow when the set changed (it then saves the folder).
keep_debs() {
  [ -n "$debs" ] || return 0
  mkdir -p "$debs" && rm -f "$debs"/*.deb
  cp "$archives"/*.deb "$debs"/ 2>/dev/null || true
  compgen -G "$debs/*.deb" >/dev/null || return 0
  now=$(kept_set)
  echo "Kept $(find "$debs" -name '*.deb' | wc -l | tr -d ' ') packages for the next run."
  if [ "$now" != "$restored" ] && [ -n "${GITHUB_ENV:-}" ]; then echo "JD_DEBS_KEY=$now" >>"$GITHUB_ENV"; fi
}
trap keep_debs EXIT
# Mirrors for the later tries, never the one the runner started with (a hosted runner's list
# starts with Azure's: going back to it for the last try would be the same slow mirror again).
first=""
[ -f "$mirrors" ] && first=$(awk 'NR == 1 { print $1 }' "$mirrors")
others=()
for mirror in https://azure.archive.ubuntu.com/ubuntu https://archive.ubuntu.com/ubuntu; do
  host=${mirror#https://}
  case "$first" in *"//${host%%/*}/"*) ;; *) others+=("$mirror") ;; esac
done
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
  # #622: a runner whose sources name a list of mirrors (mirror+file:/etc/apt/apt-mirrors.txt)
  # has no such URI to change, and the switch did nothing there (seen 2026-12-21: every try
  # went back to the same slow mirror). The list itself is rewritten to the one mirror.
  [ "$try" -lt 3 ] || continue
  # No other mirror left: the next try stays on this one.
  mirror=${others[$((try - 1))]:-}
  [ -n "$mirror" ] || continue
  echo "Switching the Ubuntu mirror to $mirror"
  for list in /etc/apt/sources.list.d/ubuntu.sources /etc/apt/sources.list; do
    [ -f "$list" ] || continue
    sudo sed -i -E "s#https?://[^[:space:]]*archive\.ubuntu\.com/ubuntu/?([[:space:]]|\$)#$mirror\1#g" "$list" ||
      echo "::warning::Could not rewrite $list"
  done
  if [ -f "$mirrors" ]; then
    printf '%s/\tpriority:1\n' "$mirror" | sudo tee "$mirrors" >/dev/null ||
      echo "::warning::Could not rewrite $mirrors"
  fi
  if grep -rqs "$mirror" /etc/apt/sources.list /etc/apt/sources.list.d/ "$mirrors"; then
    echo "Ubuntu sources now use $mirror"
  else
    echo "::warning::No Ubuntu source uses $mirror; the next try may hit the same mirror"
  fi
  sudo timeout 120 apt-get update -q ||
    echo "::warning::apt-get update failed or stalled on $mirror; trying the install anyway"
done
exit 1
