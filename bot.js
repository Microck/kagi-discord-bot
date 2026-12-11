import { pathToFileURL } from 'node:url';
import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  Client,
  Events,
  GatewayIntentBits,
  MessageFlags,
} from 'discord.js';
import { downloadImage, imageResults, quickAnswer } from './kagi.js';

const isMain = import.meta.url === pathToFileURL(process.argv[1] ?? '').href;

const token = process.env.DISCORD_TOKEN;
if (isMain && !token) {
  console.error('Missing DISCORD_TOKEN. Copy .env.example to .env and fill it in, then `npm start`.');
  process.exit(1);
}

// How many Kagi results .img holds on to. Kagi returns hundreds; 40 is enough
// to page through without keeping a huge array around.
const IMAGE_POOL = 40;
// Buttons stop working after this. Long enough to browse, short enough that
// nobody clicks a stale button from yesterday.
const NAV_TIMEOUT_MS = 10 * 60 * 1000;
// Downloaded images are held so going back is instant, but the cache is capped
// because each entry can be several MB.
const CACHE_LIMIT = 6;

const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.MessageContent,
  ],
});

client.once(Events.ClientReady, (c) => {
  console.log(`Logged in as ${c.user.tag}`);
});

client.on(Events.MessageCreate, (message) => handleMessage(message));

// Exported so the command path can be exercised without a real gateway.
export async function handleMessage(message) {
  if (message.author.bot) return;

  const match = message.content.match(/^\.(search|img)\b\s*([\s\S]*)$/i);
  if (!match) return;

  const command = match[1].toLowerCase();
  // Strip one layer of surrounding quotes, since `.search "..."` is the
  // documented form and users will also quote multi-word queries naturally.
  const query = match[2].trim().replace(/^["'](.*)["']$/s, '$1').trim();
  if (!query) {
    await message.reply({
      content: `Usage: \`.${command} "your query"\``,
      allowedMentions: { repliedUser: false, parse: [] },
    });
    return;
  }

  // Typing indicator covers both commands; kagi can take a few seconds.
  await message.channel.sendTyping().catch(() => {});

  try {
    if (command === 'search') {
      const overview = await quickAnswer(query);
      for (const chunk of split(overview, 1900)) {
        await message.reply({ content: chunk, allowedMentions: { repliedUser: false, parse: [] } });
      }
      return;
    }

    await sendImageBrowser(message, query);
  } catch (error) {
    console.error(`.${command} "${query}" failed:`, error.message);
    await message.reply(`\`\`\`\n${truncate(error.message, 400)}\n\`\`\``).catch(() => {});
  }
}

// Posts one image plus navigation buttons, then lets the invoker page through
// the rest of the result set. Wraps around at both ends.
async function sendImageBrowser(message, query) {
  const results = await imageResults(query, IMAGE_POOL);
  const state = { results: shuffle(results), cache: new Map(), query };

  const first = await loadAt(state, 0, 1);
  const reply = await message.reply(payloadFor(state, first));

  // Tests pass a plain object without collectors; only real Discord messages
  // can hold a component collector.
  if (typeof reply?.createMessageComponentCollector !== 'function') return;

  const collector = reply.createMessageComponentCollector({ time: NAV_TIMEOUT_MS });

  collector.on('collect', async (interaction) => {
    // Anyone can look, but only the person who ran the command can page:
    // otherwise two people fight over one message.
    if (interaction.user.id !== message.author.id) {
      await interaction
        .reply({
          content: 'Run `.img` yourself to browse these.',
          flags: MessageFlags.Ephemeral,
        })
        .catch(() => {});
      return;
    }

    const step = interaction.customId === 'kagi:prev' ? -1 : 1;

    try {
      await interaction.deferUpdate();
      const next = await loadAt(state, state.index + step, step);
      await interaction.editReply(payloadFor(state, next));
    } catch (error) {
      console.error(`.img "${query}" navigation failed:`, error.message);
      await interaction
        .followUp({
          content: `\`\`\`\n${truncate(error.message, 200)}\n\`\`\``,
          flags: MessageFlags.Ephemeral,
        })
        .catch(() => {});
    }
  });

  // Drop the buttons when the window closes so the message stops looking
  // interactive. A failed edit just means the message was deleted.
  collector.on('end', () => {
    reply.edit({ components: [] }).catch(() => {});
  });
}

// Walks the result list from `target` in `direction` until one image actually
// downloads. Dead hosts and tracking pixels are skipped rather than shown.
async function loadAt(state, target, direction) {
  const total = state.results.length;

  for (let attempt = 0; attempt < total; attempt++) {
    const index = (((target + direction * attempt) % total) + total) % total;

    const cached = state.cache.get(index);
    if (cached) {
      state.index = index;
      return { index, image: cached };
    }

    try {
      const image = await downloadImage(state.results[index]);
      state.cache.set(index, image);
      if (state.cache.size > CACHE_LIMIT) {
        state.cache.delete(state.cache.keys().next().value);
      }
      state.index = index;
      return { index, image };
    } catch {
      // try the next candidate in the same direction
    }
  }

  throw new Error('Found results but none of the images could be downloaded.');
}

function payloadFor(state, { index, image }) {
  return {
    content: `${image.title ? `${image.title}\n` : ''}\`${index + 1}/${state.results.length}\``,
    files: [{ attachment: image.buffer, name: image.filename }],
    // Passing an empty attachments array removes the previous image.
    attachments: [],
    components: [navRow()],
    allowedMentions: { repliedUser: false, parse: [] },
  };
}

function navRow() {
  return new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId('kagi:prev').setEmoji('◀️').setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId('kagi:next').setEmoji('▶️').setStyle(ButtonStyle.Secondary),
  );
}

// Discord caps messages at 2000 chars. Split on paragraph boundaries where
// possible so the overview stays readable.
function split(text, size) {
  const chunks = [];
  let rest = text;
  while (rest.length > size) {
    const cut = rest.lastIndexOf('\n\n', size) > 0 ? rest.lastIndexOf('\n\n', size) : rest.lastIndexOf('\n', size);
    const end = cut > 0 ? cut : size;
    chunks.push(rest.slice(0, end).trim());
    rest = rest.slice(end).trim();
  }
  if (rest) chunks.push(rest);
  return chunks;
}

function shuffle(items) {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

function truncate(text, max) {
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

if (isMain) {
  client.login(token).catch((error) => {
    console.error(`Login failed: ${error.message}`);
    process.exit(1);
  });
}
