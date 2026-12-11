# kagi-discord-bot

Two commands, one process, no command framework:

| Command | What it does |
| --- | --- |
| `.search <query>` | Posts Kagi's Quick Answer (the overview text, no links). |
| `.img <query>` | Posts a random image with ◀️ ▶️ buttons to page through 40 more. |

Both commands accept quotes. `.search "best rust crate for http"` and
`.img "red panda"` behave the same as unquoted ones.

It shells out to [kagi-cli](https://github.com/Microck/kagi-cli) and uses
whatever Kagi plan that CLI is signed into. Two files, no Kagi SDK, no
database, no build step.

## Paging images

`.img` holds the top 40 Kagi image results, shuffled, and shows one at a time
with a `3/40` counter. The ◀️ ▶️ buttons swap the image in place and wrap
around at both ends. Only the person who ran the command can page. Anyone else
who clicks gets a private nudge and the image stays put. Buttons stop working
after 10 minutes.

Images are cached per message, up to 6, so going back is instant. Dead hosts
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

Node 20.6 or newer. The start script passes `--env-file-if-exists`. If `kagi`
is not on the service PATH, set `KAGI_BIN=/home/you/.local/bin/kagi`.

## Environment

`.env` holds two values:

```
DISCORD_TOKEN=...
KAGI_SESSION_TOKEN=...
```

Both commands need a Kagi subscriber session. `quick` and `--images` have no
plain API-key fallback, so `KAGI_API_KEY` alone will not work. Run `kagi auth`
to sign in, then copy the `session_token` out of
`~/.config/kagi-cli/config.toml`.

Pass these at runtime with `--env-file` and the image stays free of secrets.

## Docker

```bash
docker build -t kagi-discord-bot .
docker run -d --name kagi-discord-bot \
  --restart unless-stopped \
  --env-file .env \
  kagi-discord-bot
```

The bot only dials out to Discord and Kagi, so it opens no ports and needs no
inbound firewall rules.

`deploy.sh` wraps the build, run and logs cycle for a box without the compose
plugin:

```bash
./deploy.sh        # deploy or update
./deploy.sh logs   # follow the logs
./deploy.sh stop   # stop and remove
```

### Why trixie and not bookworm

The native kagi binary is built against glibc 2.39. `node:22-bookworm-slim`
ships 2.36, so `kagi` dies at load time with `GLIBC_2.39 not found`. The
Dockerfile uses `node:22-trixie-slim`. Copying the binary from a newer host
instead of installing it in the image hits the same wall.

## Notes

- Discord caps messages at 2000 characters. Long overviews split on paragraph
  breaks.
- The bot downloads each image and re-uploads it, max 8 MiB, so hotlink
  protection and Discord's link previews do not matter.
- Replies never ping, even when the answer contains `@everyone`.
- Edits pass `attachments: []`, which replaces the old image instead of
  stacking a new one on top.

## Tests

```bash
npm test
```

`test.js` drives `handleMessage` with a fake Discord message. Command parsing,
the kagi calls, reply shapes and paging logic all run without a gateway. It
does call the real kagi CLI, so it needs a signed-in session.
