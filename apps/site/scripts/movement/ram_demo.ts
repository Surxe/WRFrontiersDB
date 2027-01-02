/**
 * Writes the ram bot prototype's demo run (tests/movement/support/
 * ram_demo.ts) to where drive mode plays it from (`cinematic=demo`), and
 * says what happens in it.
 *
 *   npx tsx scripts/movement/ram_demo.ts
 */
import fs from 'node:fs';
import path from 'node:path';
import { readTimeline } from '../../src/scripts/map_viewer/drive/ram/cinematic/timeline';
import { shotList } from '../../src/scripts/map_viewer/drive/ram/cinematic/shot_list';
import { demoRun } from '../../tests/movement/support/ram_demo';

const OUT = path.resolve(
  import.meta.dirname,
  '../../src/scripts/map_viewer/drive/ram/cinematic/demo_run.json'
);

const run = demoRun();
fs.writeFileSync(OUT, `${JSON.stringify(run)}\n`);
const timeline = readTimeline(run);
const s = (t: number): string => `${t.toFixed(2)} s`;
process.stdout.write(
  [
    `${OUT}: ${run.frames.length} frames, ${Math.round(fs.statSync(OUT).size / 1000)} kB`,
    `cast ${timeline.casts.map(s).join(', ')}`,
    ...run.ram.hits.map(
      (hit, i) =>
        `hit ${s(timeline.hits[i].time)}: dummy ${hit.enemy + 1} at ${Math.round(hit.speed * 0.036)} km/h, ${Math.round(hit.strength * 100)} % of its HP${hit.killed ? ', destroyed' : ''}`
    ),
    ...shotList(timeline).map(
      (shot) => `${shot.kind.padEnd(9)} ${s(shot.from)} to ${s(shot.to)}`
    ),
    '',
  ].join('\n')
);
