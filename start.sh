#!/bin/sh
# Starts Meshy on Linux. To have it start with the computer, run install.sh once instead.
cd "$(dirname "$0")" || exit 1
# The second one is for when the power went out in the middle of an update (launcher.py).
for python in python update/old/python; do
  if "$python/bin/python3" -c "" 2>/dev/null; then
    exec "$python/bin/python3" launcher.py "$@"
  fi
done
echo "Meshy can't start on this computer. It needs 64-bit Linux, and the download for its processor:"
echo "x86_64 for most computers, arm64 for a Raspberry Pi with the 64-bit system."
exit 1
