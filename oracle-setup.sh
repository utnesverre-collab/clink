#!/bin/bash
# Paste into "Initialization script" when creating the Oracle Cloud machine (Ubuntu).
# Change the next line to your GitHub username first.
GITHUB_USER=YOUR_GITHUB_NAME

set -eux
apt-get update
DEBIAN_FRONTEND=noninteractive apt-get install -y docker.io docker-compose-v2 git curl

# Oracle's Ubuntu blocks web traffic on the machine itself
iptables -I INPUT -p tcp -m multiport --dports 80,443 -j ACCEPT
command -v netfilter-persistent >/dev/null && netfilter-persistent save

git clone --depth 1 "https://github.com/$GITHUB_USER/clink" /opt/clink
cd /opt/clink

# A free address with https, made from the machine's public IP
HOST="$(curl -4 -fsS https://api.ipify.org | tr . -).sslip.io"
DBPASS="$(openssl rand -hex 24)"

cat > Caddyfile <<EOF
$HOST {
  reverse_proxy clink:4800
}
EOF

cat > compose.yaml <<EOF
services:
  db:
    image: postgres:16
    restart: always
    environment: { POSTGRES_PASSWORD: "$DBPASS", POSTGRES_DB: clink }
    volumes: [db:/var/lib/postgresql/data]
    healthcheck: { test: ["CMD-SHELL", "pg_isready -U postgres -d clink"], interval: 5s, retries: 30 }
  clink:
    build: .
    restart: always
    depends_on: { db: { condition: service_healthy } }
    environment:
      DATABASE_URL: "postgres://postgres:$DBPASS@db:5432/clink"
      PUBLIC_URL: "https://$HOST"
      TRUST_PROXY: "1"
      MAX_FILE_MB: "25"
    volumes: [files:/data]
  web:
    image: caddy:2
    restart: always
    ports: ["80:80", "443:443"]
    volumes: ["./Caddyfile:/etc/caddy/Caddyfile:ro", "caddy:/data"]
volumes: { db: {}, files: {}, caddy: {} }
EOF
chmod 600 compose.yaml

docker compose up -d --build
echo "Clink is at https://$HOST"
