// Smoke test: drives handleMessage with a fake Discord message so the command
// parsing, kagi calls and reply shapes are exercised without a gateway.
// Run with: node --env-file-if-exists=.env test.js
import { handleMessage } from './bot.js';

let failures = 0;
const check = (name, ok, extra = '') => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${extra ? ` (${extra})` : ''}`);
  if (!ok) failures++;
};

function fakeMessage(content, { replyResult = {} } = {}) {
  const replies = [];
  return {
    message: {
      content,
      author: { bot: false, id: 'user-1' },
      channel: { sendTyping: async () => {} },
      reply: async (payload) => {
        replies.push(typeof payload === 'string' ? { content: payload } : payload);
        return replyResult;
      },
    },
    replies,
  };
}

// Non-commands are ignored
{
  const { message, replies } = fakeMessage('hello there');
  await handleMessage(message);
  check('ignores plain chat', replies.length === 0);
}

// Missing query prints usage
{
  const { message, replies } = fakeMessage('.search');
  await handleMessage(message);
  check('usage on empty query', replies.length === 1 && replies[0].content.includes('Usage'));
}

// .search returns the overview, no links, within Discord's limit
{
  const { message, replies } = fakeMessage('.search "what is the capital of iceland"');
  await handleMessage(message);
  const text = replies.map((r) => r.content).join('\n');
  check('.search replies', replies.length >= 1);
  check('.search stays under 2000 chars/msg', replies.every((r) => r.content.length <= 2000));
  check('.search is an overview', /Reykjav/i.test(text));
  check('.search has no bare links', !/https?:\/\//.test(text), text.slice(0, 60));
}

// .img posts one image with nav buttons and a position counter
{
  const { message, replies } = fakeMessage('.img cat');
  await handleMessage(message);
  const file = replies[0]?.files?.[0];
  check('.img replies', replies.length === 1);
  check('.img attaches a file', Boolean(file?.attachment?.length));
  check('.img has an image extension', /\.(jpg|png|gif|webp)$/.test(file?.name ?? ''), file?.name);
  check('.img shows position', /^`?\d+\/\d+`?/m.test(replies[0]?.content ?? '') || /\d+\/\d+/.test(replies[0]?.content ?? ''), replies[0]?.content?.slice(0, 40));
  check('.img has two nav buttons', replies[0]?.components?.[0]?.components?.length === 2);
}

// Paging advances the counter and stays on the same message (edits, not new replies)
{
  const edits = [];
  let handler;
  const replyResult = {
    createMessageComponentCollector: ({ time }) => {
      check('collector gets a timeout', typeof time === 'number' && time > 0);
      return {
        on: (event, fn) => {
          if (event === 'collect') handler = fn;
        },
      };
    },
    edit: async (payload) => {
      edits.push(payload);
    },
  };

  const { message, replies } = fakeMessage('.img cat', { replyResult });
  await handleMessage(message);
  const start = replies[0].content.match(/(\d+)\/(\d+)/);
  check('.img starting position', Boolean(start), replies[0]?.content?.slice(0, 40));

  const interactions = [];
  const fakeInteraction = (customId, userID = 'user-1') => ({
    customId,
    user: { id: userID },
    deferred: false,
    deferUpdate: async () => {
      interactions.push('defer');
    },
    editReply: async (payload) => {
      edits.push(payload);
    },
    reply: async (payload) => {
      interactions.push({ denied: payload.flags === 64 || payload.ephemeral === true });
    },
    followUp: async () => {},
  });

  // A different user is refused without touching the image
  await handler(fakeInteraction('kagi:next', 'intruder'));
  check('stranger cannot page', interactions.some((i) => i?.denied === true));
  check('stranger does not edit the image', edits.length === 0);

  // The invoker can page forward
  await handler(fakeInteraction('kagi:next'));
  check('next edits the same message', edits.length === 1);
  const after = edits[0].content.match(/(\d+)\/(\d+)/);
  check('next advances the counter', after && Number(after[1]) !== Number(start[1]), `${start?.[1]} -> ${after?.[1]}`);
  check('next keeps an image attached', Boolean(edits[0].files?.[0]?.attachment?.length), String(edits[0].files?.[0]?.attachment?.length));
  check('next clears the previous attachment', Array.isArray(edits[0].attachments) && edits[0].attachments.length === 0);

  // Paging back returns to where it started
  await handler(fakeInteraction('kagi:prev'));
  const back = edits[1].content.match(/(\d+)\/(\d+)/);
  check('prev returns to the start', back && back[1] === start[1], `${after?.[1]} -> ${back?.[1]}`);
}

// Errors surface to the channel instead of crashing
{
  const { message, replies } = fakeMessage('.img zzqqxxvv-this-cannot-exist-99123');
  await handleMessage(message);
  check('survives a bad query', replies.length === 1);
}

console.log(failures ? `\n${failures} failure(s)` : '\nall good');
process.exit(failures ? 1 : 0);
