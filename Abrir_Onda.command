#!/bin/zsh
set -e
cd -- "$(dirname -- "$0")"
node_executable=""
for candidate in "$(command -v node 2>/dev/null)" /opt/homebrew/bin/node /usr/local/bin/node "$HOME"/.local/share/pi-node/node-v*/bin/node(N) "$HOME"/.nvm/versions/node/v*/bin/node(N); do
  if [[ -x "$candidate" ]] && "$candidate" -e 'process.exit(Number(process.versions.node.split(".")[0]) < 22 ? 1 : 0)' 2>/dev/null; then
    node_executable="$candidate"
    break
  fi
done
if [[ -z "$node_executable" ]]; then
  print 'Onda necesita Node.js 22 o posterior. Instálalo desde https://nodejs.org y vuelve a abrir esta app.'
  read -r '?Pulsa Intro para cerrar…'
  exit 1
fi
exec "$node_executable" server.mjs --open
