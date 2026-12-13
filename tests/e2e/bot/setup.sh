#!/usr/bin/env bash
# Installs the real-client bot (bedrock-protocol) for tests/e2e/run.sh --bots.
#  * --ignore-scripts: raknet-native has no prebuilt binary for macOS arm64 / Node 24 and needs cmake;
#    the bots use the pure-JS RakNet (jsp-raknet) instead.
#  * jsp-raknet 2.2.0 speaks RakNet protocol 10; current Bedrock servers answer
#    "incompatible protocol version 11" — patch the constant to 11.
set -euo pipefail
cd "$(dirname "$0")"
[[ -d node_modules/bedrock-protocol ]] || npm install --no-audit --no-fund --ignore-scripts
for f in node_modules/jsp-raknet/js/Client.js node_modules/jsp-raknet/js/Server.js; do
  grep -q "const RAKNET_PROTOCOL = 11;" "$f" || sed -i.bak 's/const RAKNET_PROTOCOL = 10;/const RAKNET_PROTOCOL = 11;/' "$f"
done
grep -q "const RAKNET_PROTOCOL = 11;" node_modules/jsp-raknet/js/Client.js && echo "bot ready (jsp-raknet patched to RakNet protocol 11)"
