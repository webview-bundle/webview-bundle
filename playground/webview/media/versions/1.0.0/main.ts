const VIDEO_SIZE = 1401164;
const RANGE_START = 1000000;
const RANGE_SIZE = 1000;
const RANGE_END = RANGE_START + RANGE_SIZE - 1;

const video = document.getElementById('video') as HTMLVideoElement;

function check(condition: boolean, message: string): void {
  if (!condition) {
    throw new Error(message);
  }
}

async function checkRange(src: string): Promise<void> {
  const full = new Uint8Array(await (await fetch(src)).arrayBuffer());
  const response = await fetch(src, {
    headers: { Range: `bytes=${RANGE_START}-${RANGE_END}` },
  });
  const part = new Uint8Array(await response.arrayBuffer());
  const contentRange = response.headers.get('content-range');

  check(full.length === VIDEO_SIZE, `size is ${full.length}`);
  check(response.status === 206, `status is ${response.status}`);
  check(
    contentRange === `bytes ${RANGE_START}-${RANGE_END}/${VIDEO_SIZE}`,
    `content-range is ${contentRange}`
  );
  check(part.length === RANGE_SIZE, `range size is ${part.length}`);
  check(
    part.every((x, i) => x === full[RANGE_START + i]),
    'range has other bytes'
  );
}

function waitFor(event: string): Promise<void> {
  return new Promise((resolve, reject) => {
    setTimeout(() => reject(new Error(`no ${event} event`)), 8000);
    video.addEventListener(event, () => resolve(), { once: true });
    video.addEventListener('error', () => reject(new Error(`media error ${video.error?.code}`)), {
      once: true,
    });
  });
}

async function checkPlayback(src: string): Promise<void> {
  const loaded = waitFor('loadedmetadata');
  video.src = src;
  await loaded;
  // iOS loads no media data, and does not seek, before the playback starts.
  await video.play();
  // A seek past the first megabyte makes the player request a later range.
  const seeked = waitFor('seeked');
  video.currentTime = video.duration * 0.8;
  await seeked;
  await new Promise(resolve => setTimeout(resolve, 500));
  video.pause();

  check(Math.abs(video.duration - 5) < 0.5, `duration is ${video.duration}`);
  check(video.currentTime >= 4, `current time is ${video.currentTime}`);
  check(
    video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA,
    `ready state is ${video.readyState}`
  );
}

async function report(id: string, run: Promise<void>): Promise<void> {
  const element = document.getElementById(id)!;
  element.textContent = `${id}: checking`;
  try {
    await run;
    element.textContent = `${id}: passed`;
  } catch (e) {
    element.textContent = `${id}: failed (${e instanceof Error ? e.message : e})`;
  }
}

for (const [id, src] of [
  ['stored', '/video.mp4'],
  ['lz4', '/video.lz4.mp4'],
] as const) {
  document.getElementById(id)!.addEventListener('click', () => {
    void report('range', checkRange(src));
    void report('playback', checkPlayback(src));
  });
}
