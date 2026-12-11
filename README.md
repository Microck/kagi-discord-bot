# kagi-discord-bot

Two commands, one process, no framework:

| Command | What it does |
| --- | --- |
| `.search <query>` | Posts Kagi's Quick Answer (the overview text, no links). |
| `.img <query>` | Posts a random image with ◀️ ▶️ buttons to page through 40 more. |

Both commands accept quotes: `.search "best rust crate for http"` and
`.img "red panda"` work the same as without them.

It shells out to [kagi-cli](https://github.com/Microck/kagi-cli), so it uses
whatever Kagi plan the CLI is signed into. There is no Kagi SDK, no API client
wrapper and no database: the whole thing is about 200 lines.

## Paging images

`.img` holds the top 40 Kagi image results, shuffled, and shows one at a time
with a `3/40` counter. The ◀️ ▶️ buttons swap the image in place, wrapping
around at both ends. Only the person who ran the command can page; anyone else
gets a private nudge. Buttons stop working after 10 minutes.

Images are cached per message (up to 6) so going back is instant. Dead hosts
are skipped rather than shown as a broken image.

## Setup

1. Create an application at <https://discord.com/developers/applications>, add
   a bot, and copy its token.
2. On the **Bot** page, enable **Message Content Intent**. Without it the bot
   sees empty message content and no command ever fires.
3. Invite it with the `bot` scope and permissions `View Channels`,
   `Send Messages`, `Attach Files`, `Read Message History`.
4. Install and run:

```bash
npm install
cp .env.example .env    # fill in DISCORD_TOKEN and KAGI_SESSION_TOKEN
npm start
```

Node 20.6 or newer (the start script uses `--env-file-if-exists`). If `kagi`
is not on the service PATH, set `KAGI_BIN=/home/you/.local/bin/kagi`.

## Environment

`.env` holds two values:

```
DISCORD_TOKEN=...
KAGI_SESSION_TOKEN=...
```

The session token is what makes this work. `quick` and `--images` need a Kagi
subscriber session; there is no plain API-key fallback. Get one with
`kagi auth`, then copy the `session_token` from
`~/.config/kagi-cli/config.toml`. The `KAGI_API_KEY` alone is not enough.

Neither value is ever baked into the image. Pass them at runtime with
`--env-file` so a published image stays clean.

## Docker

```bash
docker build -t kagi-discord-bot .
docker run -d --name kagi-discord-bot \
  --restart unless-stopped \
  --env-file .env \
  kagi-discord-bot
```

The bot only makes outbound connections to Discord and Kagi, so it needs no
ports and no inbound firewall rules.

`deploy.sh` wraps the build/run/logs cycle for a box without the compose
plugin:

```bash
./deploy.sh        # deploy or update
./deploy.sh logs   # follow the logs
./deploy.sh stop   # stop and remove
```

### Why trixie and not bookworm

The native kagi binary is built against glibc 2.39. `node:22-bookworm-slim`
ships 2.36, so `kagi` dies at load time with `GLIBC_2.39 not found`. The
Dockerfile uses `node:22-trixie-slim` for that reason. Copying the binary from
a newer host instead of installing it in the image will hit the same wall.

## Notes

- Discord caps messages at 2000 characters; long overviews are split on
  paragraph breaks.
- Images are downloaded and re-uploaded (max 8 MiB), so hotlink-protected
  hosts and Discord's link previews don't matter.
- Replies never ping, even if the answer contains `@everyone`.
- Edits pass `attachments: []` so paging replaces the image rather than
  stacking a new one on the old.

## Tests

```bash
npm test
```

`test.js` drives `handleMessage` with a fake Discord message, so the command
parsing, kagi calls, reply shapes and paging logic run without a gateway. It
does hit the real kagi CLI, so it needs a signed-in session.
