#!/usr/bin/env bash
# CI: playwright's browsers' system libraries (apt), surviving a stalled Ubuntu mirror.
# Usage: scripts/playwright-deps.sh <package> <playwright install args...>
#   e.g. scripts/playwright-deps.sh @jobdeputy/web install-deps chromium webkit
#
# A mirror that stalled mid-download used to hang apt until the job's time ran out (four
# browser shards on 2026-12-03). apt now gives up on a stalled connection after 30 s and tries
# again itself; should a whole try still stall, it is stopped (`limit`) and the lingering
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
# The kept set, as one word: a hash of its file names (a name carries the version). `complete`
# is an empty file that says an install that worked left the set: nothing is missing from it.
kept_set() { find "$debs" \( -name '*.deb' -o -name complete \) 2>/dev/null | sed 's#.*/##' | sort | sha256sum | cut -c1-32; }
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
# Fails when any list could not be read. Without the option apt-get only warns, and exits 0. A
# mirror that takes over a minute for its lists is a slow one: the whole step takes 40 s.
updated=""
update_lists() {
  sudo timeout 60 apt-get -o APT::Update::Error-Mode=any update -q && updated=1
}
switched=0
switch_mirror() {
  # The runner's own Region mirror (us-east-1.ec2.archive.ubuntu.com) stalled on every try on
  # 2026-12-08, so each later try uses another mirror: Azure's, then the main archive (the last
  # try has none left to switch to). HTTPS, as the runner's own source. Only Ubuntu archive URIs
  # change (each URI in a deb822 `URIs:` line, or a sources.list line); other repositories stay.
  # The runner is thrown away after the job, so the switch is not undone.
  # #622: a runner whose sources name a list of mirrors (mirror+file:/etc/apt/apt-mirrors.txt)
  # has no such URI to change, and the switch did nothing there (seen 2026-12-21: every try
  # went back to the same slow mirror). The list itself is rewritten to the one mirror.
  # No other mirror left: stay on this one.
  local mirror=${others[$switched]:-}
  if [ -z "$mirror" ]; then
    # A later try takes them in turn again: one that did not answer may be back by then.
    switched=0
    return 0
  fi
  switched=$((switched + 1))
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
  update_lists && return 0
  # A mirror that stalls here stalls the install too: on to the next, while there is one.
  echo "::warning::apt-get update failed or stalled on $mirror"
  switch_mirror
}
# The runner's own sources, to go back to: apt names the lists it has after them.
own=$(mktemp -d)
sources_files=(/etc/apt/sources.list.d/ubuntu.sources /etc/apt/sources.list "$mirrors")
keep_sources() { for i in 0 1 2; do [ ! -f "${sources_files[$i]}" ] || cp "${sources_files[$i]}" "$own/$i"; done; }
restore_sources() { for i in 0 1 2; do [ ! -f "$own/$i" ] || sudo cp "$own/$i" "${sources_files[$i]}"; done; }
# How long the first try may take. Kept packages are not downloaded again: the step then took 40 s
# at the median and 126 s at most (97 installs, 2026-12-24).
limit=480
put=0
dropped=0
installed=""
restored=""
if [ -n "$debs" ] && compgen -G "$debs/*.deb" >/dev/null; then
  restored=$(kept_set)
  # The signed list of today, to check the kept files against.
  # #1097: a mirror that stalls here stalls the install too, so the next one is taken at once
  # (on 2026-12-24 the first try spent 8 more minutes on it, and the tests ran out of time).
  if ! update_lists >/dev/null; then
    echo "::warning::apt-get update failed or stalled on the runner's own mirror"
    keep_sources
    switch_mirror
    if [ -z "$updated" ]; then
      # No mirror answered: the kept packages can still be checked against the runner's own lists.
      # The first try is on its own mirror then, and the later ones take the others in turn.
      restore_sources
    elif [ -n "$first" ]; then
      # The runner's own may be back by the second try. For that one: then the one that answered.
      others+=("${first%/}" "${others[$((switched - 1))]}")
    fi
  fi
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
  # Only with next to nothing to download: a set a failed run left may lack most packages, and
  # `install` downloads the browsers as well. Without a list of today, what is new is not known.
  if [ -n "$updated" ] && [ "$1" = install-deps ] && [ -f "$debs/complete" ] && [ "$put" -gt $((dropped * 9)) ]; then
    limit=180
  fi
fi
# After every run of this script: keep exactly the packages apt has now, for the next run, and
# say so to the workflow when the set changed (it then saves the folder).
keep_debs() {
  [ -n "$debs" ] || return 0
  mkdir -p "$debs" && rm -f "$debs"/*.deb
  cp "$archives"/*.deb "$debs"/ 2>/dev/null || true
  compgen -G "$debs/*.deb" >/dev/null || return 0
  # Not by the exit status: a cancelled run can end here with 0.
  if [ -n "$installed" ]; then
    touch "$debs/complete"
  elif [ "$dropped" -gt 0 ]; then
    rm -f "$debs/complete"
  fi
  # With the run's id and attempt, as a saved entry cannot be written again: a set a failed run saved last
  # would stay the newest. The parts of one run still save one entry.
  now=$(kept_set)
  echo "Kept $(find "$debs" -name '*.deb' | wc -l | tr -d ' ') packages for the next run."
  if [ "$now" != "$restored" ] && [ -n "${GITHUB_ENV:-}" ]; then echo "JD_DEBS_KEY=$now${GITHUB_RUN_ID:+-$GITHUB_RUN_ID-${GITHUB_RUN_ATTEMPT:-1}}" >>"$GITHUB_ENV"; fi
}
trap keep_debs EXIT

for try in 1 2 3; do
  timeout --kill-after=30 "$limit" pnpm --filter "$package" exec playwright "$@" && installed=1 && exit 0
  echo "::warning::Installing the system libraries failed or stalled (try $try of 3)"
  sudo pkill -KILL -x apt-get || true
  sudo pkill -KILL -x apt || true
  # Wait for the lock to be free, then finish anything dpkg had begun.
  for _ in $(seq 1 30); do
    sudo fuser /var/lib/dpkg/lock-frontend >/dev/null 2>&1 || break
    sleep 2
  done
  sudo dpkg --configure -a || true
  limit=480
  [ "$try" -lt 3 ] && switch_mirror
done
exit 1
