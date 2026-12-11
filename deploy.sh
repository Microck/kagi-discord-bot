# No compose plugin on the box: these are the exact commands to run there.
# .env must exist next to this file (mode 600) with DISCORD_TOKEN and
# KAGI_SESSION_TOKEN.
#
#   ./deploy.sh          deploy or update
#   ./deploy.sh logs     follow the logs
#   ./deploy.sh stop     stop and remove the container
set -euo pipefail
cd "$(dirname "$0")"

case "${1:-up}" in
  up)
    docker build -q -t kagi-discord-bot:latest .
    docker rm -f kagi-discord-bot >/dev/null 2>&1 || true
    docker run -d \
      --name kagi-discord-bot \
      --restart unless-stopped \
      --env-file .env \
      kagi-discord-bot:latest
    sleep 8
    docker logs kagi-discord-bot 2>&1 | tail -5
    ;;
  logs) docker logs -f kagi-discord-bot ;;
  stop) docker rm -f kagi-discord-bot ;;
  *) echo "usage: $0 [up|logs|stop]" >&2; exit 1 ;;
esac
