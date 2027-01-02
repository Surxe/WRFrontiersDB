/**
 * Renders the ram bot prototype's demo cinematic to a video file, a frame at
 * a time, so that it is smooth whatever the machine. It draws on the real
 * graphics card (several pages at once: not while it is in use) and needs
 * ffmpeg and a running dev server.
 *
 *   npx tsx scripts/movement/ram_film.ts --url http://localhost:4377/ --out film.mp4
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { chromium, type Browser } from 'playwright';
import type { DriveHooks } from '../../src/scripts/map_viewer/drive/drive_mode';

declare global {
  interface Window {
    __wrfDrive?: DriveHooks;
  }
}

const QUERY =
  'maps?map=Terminus&mode=Spearhead&drive=1&chassis=Tyr&legs=1&cinematic=demo';
/** Glow and thrust ease over time: each part starts this much early, s. */
const WARM_UP = 0.8;

const { values } = parseArgs({
  options: {
    url: { type: 'string', default: 'http://localhost:4321/' },
    out: { type: 'string', default: 'ram-film.mp4' },
    width: { type: 'string', default: '1920' },
    height: { type: 'string', default: '1080' },
    fps: { type: 'string', default: '60' },
    pages: { type: 'string', default: '3' },
  },
});
const width = Number(values.width);
const height = Number(values.height);
const fps = Number(values.fps);
const pages = Number(values.pages);

/** Renders every frame of one part of the film; returns the film's frame
 * count. */
async function renderPart(
  browser: Browser,
  dir: string,
  part: number
): Promise<number> {
  const page = await browser.newPage({ viewport: { width, height } });
  page.on('pageerror', (err) => process.stderr.write(`${err.message}\n`));
  await page.goto(new URL(QUERY, values.url).href);
  await page.waitForFunction(
    () => window.__wrfDrive?.ram()?.cinematic() != null,
    null,
    { timeout: 60_000 }
  );
  await page.addStyleTag({
    content: `#map-canvas { position: fixed !important; inset: 0 !important;
      width: 100vw !important; height: 100vh !important; z-index: 99999;
      border: 0 !important; border-radius: 0 !important; }
      .ram-cinematic-bar, astro-dev-toolbar { display: none !important; }`,
  });
  // The foliage loads after the map.
  await page.waitForLoadState('networkidle');
  const length = await page.evaluate(() => {
    const ram = window.__wrfDrive!.ram()!;
    ram.pause(true);
    ram.show(0);
    return ram.cinematic()!.length;
  });
  const count = Math.floor(length * fps);
  const from = Math.floor((count * part) / pages);
  const to = Math.floor((count * (part + 1)) / pages);
  for (let i = Math.max(0, from - WARM_UP * fps); i < to; i++) {
    await page.evaluate(async (played) => {
      window.__wrfDrive!.ram()!.show(played);
      await new Promise((done) =>
        requestAnimationFrame(() => requestAnimationFrame(done))
      );
    }, i / fps);
    if (i >= from)
      await page.screenshot({
        path: path.join(dir, `${String(i).padStart(5, '0')}.jpg`),
        type: 'jpeg',
        quality: 97,
      });
  }
  const mismatch = await page.evaluate(
    () => window.__wrfDrive!.ram()!.cinematic()!.mismatch
  );
  if (mismatch) throw new Error(`replay differs: ${JSON.stringify(mismatch)}`);
  await page.close();
  return count;
}

async function main(): Promise<void> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ram-film-'));
  const env = Object.fromEntries(
    Object.entries(process.env).filter(
      ([key]) => key !== 'DISPLAY' && key !== 'WAYLAND_DISPLAY'
    )
  );
  const browsers = await Promise.all(
    Array.from({ length: pages }, () =>
      chromium.launch({
        channel: 'chromium',
        args: [
          '--use-angle=vulkan',
          '--enable-features=Vulkan',
          '--ignore-gpu-blocklist',
        ],
        env,
      })
    )
  );
  try {
    const [count] = await Promise.all(
      browsers.map((browser, part) => renderPart(browser, dir, part))
    );
    const drawn = fs.readdirSync(dir).length;
    if (drawn !== count) throw new Error(`${drawn} of ${count} frames drawn`);
    execFileSync(
      'ffmpeg',
      // prettier-ignore
      ['-y', '-loglevel', 'error', '-framerate', String(fps),
        '-i', path.join(dir, '%05d.jpg'),
        '-c:v', 'libx264', '-preset', 'slow', '-crf', '17',
        '-pix_fmt', 'yuv420p', '-movflags', '+faststart', values.out],
      { stdio: 'inherit' }
    );
    process.stdout.write(
      `${path.resolve(values.out)}: ${count} frames, ${(count / fps).toFixed(1)} s, ${(fs.statSync(values.out).size / 1e6).toFixed(1)} MB\n`
    );
  } finally {
    await Promise.all(browsers.map((browser) => browser.close()));
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

main().catch((err: unknown) => {
  console.error(err);
  process.exit(1);
});
