#!/usr/bin/env bash
# Setup script for Claude Code cloud environments. Set the environment's setup
# script to `bash scripts/cloud-setup.sh`. Installs the repo toolchain so sessions
# can run `pnpm verify` and `pnpm synth`, plus the AWS CLI for the dev account.
#
# It runs before the environment's variables and network secrets exist, so it
# makes no AWS calls. AWS access comes from the environment's AWS SigV4 network
# secret (see docs/runbooks/cloud-sessions.md): the proxy signs each request, and the session only
# holds placeholder keys.
set -euo pipefail

SUDO=""
if [ "$(id -u)" -ne 0 ] && command -v sudo >/dev/null; then SUDO="sudo"; fi

# Leftovers from earlier key-file setups would override the placeholder keys.
rm -f ~/.aws/credentials ~/.aws/config

# AWS CLI v2, for the machine's CPU. A failed download must not block the session.
if ! command -v aws >/dev/null; then
  case "$(uname -m)" in aarch64 | arm64) arch=aarch64 ;; *) arch=x86_64 ;; esac
  tmp=$(mktemp -d)
  if curl -fsSL "https://awscli.amazonaws.com/awscli-exe-linux-${arch}.zip" -o "$tmp/aws.zip" &&
    unzip -q "$tmp/aws.zip" -d "$tmp" && $SUDO "$tmp/aws/install" --update >/dev/null; then
    :
  else
    echo "WARN: AWS CLI install failed; AWS commands will not work in this session" >&2
  fi
  rm -rf "$tmp"
fi

# Repo toolchain: Node 22, pnpm via corepack, dependencies.
node -v | grep -q '^v22\.' || echo "WARN: the repo wants Node 22, found $(node -v)" >&2
npm install -g corepack@latest >/dev/null
corepack enable pnpm
pnpm install --frozen-lockfile

echo "cloud setup done: $(aws --version 2>/dev/null | cut -d' ' -f1) node $(node -v) pnpm $(pnpm -v)"
