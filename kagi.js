import { execFile } from 'node:child_process';

// Thin wrapper around the local `kagi` CLI. Everything is JSON by default so
// the bot never has to parse human output.

function run(args) {
  // KAGI_BIN exists because systemd/cron PATHs often miss ~/.local/bin.
  const bin = process.env.KAGI_BIN ?? 'kagi';
  return new Promise((resolve, reject) => {
    execFile(bin, args, { maxBuffer: 32 * 1024 * 1024 }, (err, stdout, stderr) => {
      if (err) {
        reject(new Error(stderr.trim() || err.message));
        return;
      }
      try {
        resolve(JSON.parse(stdout));
      } catch {
        reject(new Error(`kagi returned non-JSON: ${stdout.slice(0, 200)}`));
      }
    });
  });
}

// Quick Answer text. Kagi's markdown body is the overview; inline
// `[^2]` markers are dropped because the reference list is not sent.
export async function quickAnswer(query) {
  // `--` so a query starting with a dash is not parsed as a flag.
  const data = await run(['quick', '--format', 'json', '--', query]);
  const text = data?.message?.markdown?.trim();
  if (!text) throw new Error('Kagi returned no quick answer for that query.');
  return text
    .replace(/\[\^\d+\]/g, '') // citation markers point at references we don't send
    .replace(/^#{1,6}\s+(.+)$/gm, '**$1**') // Discord renders ### as huge headers
    .replace(/[ \t]+([.,;:!?])/g, '$1') // footnotes leave a space before punctuation
    .replace(/[ \t]{2,}/g, ' ')
    .trim();
}

// Kagi returns hundreds of image hits; the bot only needs enough to page
// through. Keeps the original ordering, the caller decides what to shuffle.
export async function imageResults(query, limit = 25) {
  const data = await run(['search', '--images', '--format', 'json', '--', query]);
  const results = (data?.data ?? []).filter((r) => r?.image_url);
  if (!results.length) throw new Error('No images found for that query.');
  return results.slice(0, limit);
}

// Downloads one image result as { buffer, filename, title }.
// Throws when the host is dead, the response is not an image, or the file is
// outside the size window, so the caller can fall through to the next result.
export async function downloadImage(result) {
  const res = await fetch(result.image_url, {
    signal: AbortSignal.timeout(15_000),
    headers: { 'user-agent': 'Mozilla/5.0 (compatible; kagi-discord-bot/1.0)' },
  });
  if (!res.ok) throw new Error(`host returned ${res.status}`);

  const type = res.headers.get('content-type') ?? '';
  if (!type.startsWith('image/')) throw new Error(`not an image (${type || 'no type'})`);

  const buffer = Buffer.from(await res.arrayBuffer());
  // 8 MiB is Discord's default per-file ceiling; tiny files are usually
  // tracking pixels or error placeholders.
  if (buffer.length < 1024) throw new Error('image too small');
  if (buffer.length > 8 * 1024 * 1024) throw new Error('image over 8 MiB');

  return {
    buffer,
    filename: `image.${extFromType(type)}`,
    title: result.title?.slice(0, 200),
  };
}

function extFromType(type) {
  if (type.includes('png')) return 'png';
  if (type.includes('webp')) return 'webp';
  if (type.includes('gif')) return 'gif';
  return 'jpg';
}
