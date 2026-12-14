#!/bin/sh
# Start the cerebro app on this computer (macOS: double-click; Linux: run it). Needs Python 3 or Node.
cd "$(dirname "$0")" || exit 1
if command -v python3 >/dev/null 2>&1; then exec python3 serve.py "$@"; fi
if command -v node >/dev/null 2>&1; then exec node serve.mjs "$@"; fi
echo "cerebro needs Python 3 or Node on this computer to start. Neither was found."
