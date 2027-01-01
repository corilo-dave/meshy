#!/bin/sh
# Lets Meshy start with this Linux computer, and again after a crash or a power cut:
#
#   ./install.sh            set it up
#   ./install.sh --remove   undo that. Messages and settings stay
#
# It installs nothing from the internet, and Meshy stays in this folder. Meshy runs as you, and not
# as the administrator. Only the two or three steps with "sudo" need the password.
set -e
folder=$(cd "$(dirname "$0")" && pwd)
unit=/etc/systemd/system/meshy.service
entry="$HOME/.local/share/applications/meshy.desktop"

if [ "$(id -u)" = 0 ]; then
  echo "Run this as yourself, without sudo. It asks for the password when it needs it."
  exit 1
fi
if ! [ -d /run/systemd/system ]; then
  echo "This Linux has no systemd, so Meshy can't be set up to start by itself. Use ./start.sh"
  exit 1
fi
if [ "$1" = --remove ]; then
  sudo systemctl disable --now meshy.service || true
  sudo rm -f "$unit"
  sudo systemctl daemon-reload
  rm -f "$entry"
  echo "Meshy no longer starts by itself. This folder still has your messages."
  exit 0
fi
case "$folder" in
  *[\"\\%]* | *'$'*) echo "The name of this folder has a sign that does not work here. Rename it."; exit 1 ;;
esac
if ! "$folder/python/bin/python3" -c "import meshy.web" 2>/dev/null; then
  echo "Meshy can't run on this computer. It needs 64-bit Linux, and the download for its processor:"
  echo "x86_64 for most computers, arm64 for a Raspberry Pi with the 64-bit system."
  exit 1
fi
[ -f "$folder/config.toml" ] || cp "$folder/config.example.toml" "$folder/config.toml"

# Who may use a radio on a USB cable, or Bluetooth. The names differ between systems.
groups=""
for group in dialout uucp bluetooth; do
  if getent group "$group" > /dev/null; then groups="$groups $group"; fi
done

echo "Meshy is set up to start with this computer. That needs your password."
sudo tee "$unit" > /dev/null <<UNIT
[Unit]
Description=Meshy
After=network.target bluetooth.target
StartLimitIntervalSec=0

[Service]
User=$(id -un)
SupplementaryGroups=$groups
WorkingDirectory=$folder
ExecStart="$folder/start.sh"
Environment=PYTHONUNBUFFERED=1
Restart=always
RestartSec=3
KillMode=mixed
TimeoutStopSec=30

[Install]
WantedBy=multi-user.target
UNIT
sudo systemctl daemon-reload
sudo systemctl enable meshy.service
sudo systemctl restart meshy.service

if [ -n "$DISPLAY$WAYLAND_DISPLAY" ]; then
  mkdir -p "$(dirname "$entry")"
  cat > "$entry" <<ENTRY
[Desktop Entry]
Type=Application
Name=Meshy
Comment=Messages without phones and internet
Exec=xdg-open http://localhost:8080
Icon=$folder/meshy/static/icon.png
Categories=Network;
ENTRY
fi

"$folder/python/bin/python3" - "$folder" <<'WAIT'
import sys, time, tomllib
from pathlib import Path

sys.path.insert(0, sys.argv[1])
from launcher import answers

port = tomllib.loads(Path(sys.argv[1], "config.toml").read_text("utf-8")).get("web", {}).get("port", 8000)
for _ in range(120):
    if answers(port):
        sys.exit()
    time.sleep(1)
sys.exit("Meshy did not start. See what it says:  journalctl -u meshy -n 50")
WAIT

echo
echo "Meshy is running, and starts with this computer from now on."
sudo journalctl -u meshy.service -n 60 -o cat | grep -E "^  http|^Access code" | tail -n 6 || true
echo
if command -v ufw > /dev/null && sudo ufw status | grep -q "Status: active"; then
  echo "This computer has a firewall. So that phones at home can use Meshy:  sudo ufw allow 8080/tcp"
fi
