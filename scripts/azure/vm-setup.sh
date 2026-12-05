#!/usr/bin/env bash
# First-time host setup on the Azure VM (Ubuntu 24.04): swap for the 1 GB VM, Docker Engine + compose plugin.
set -euo pipefail
if ! swapon --show | grep -q swapfile; then
  sudo fallocate -l 4G /swapfile && sudo chmod 600 /swapfile && sudo mkswap /swapfile >/dev/null && sudo swapon /swapfile
  echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab >/dev/null
fi
if ! command -v docker >/dev/null; then
  sudo apt-get update -qq
  sudo DEBIAN_FRONTEND=noninteractive apt-get install -y -qq docker.io docker-compose-v2 docker-buildx >/dev/null
  sudo usermod -aG docker "$USER"
fi
sudo systemctl enable --now docker >/dev/null
sudo docker --version; sudo docker compose version; free -h | tail -2
