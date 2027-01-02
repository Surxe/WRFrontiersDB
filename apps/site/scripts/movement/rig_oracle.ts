/**
 * Regenerates UE's poses for tests/movement/leg_rig.ts
 * (reference/rigs/ue_poses.json), and checks the leg rigs' port against
 * them. Run it when a patch changes the rigs:
 *
 *   npx tsx scripts/movement/rig_oracle.ts --ue <UE 5.4.4> \
 *     --project /srv/dev/repos/wrf-movement-ref --exports <export dir>
 *
 * --ue       the engine's folder (the one that holds Engine/)
 * --project  the local project with the RigRef commandlet, already built
 *            (its README has the build command)
 * --exports  holds the Exporter's CR_*_Chassis.json files
 *            (WRFrontiersDB-CUE4Parse) of the same patch as the
 *            WRFrontiersDB-Data checkout
 * --only     one rig's id: the others' kept poses stay as they are
 *
 * UE runs the rigs rebuilt from the export; the port runs the same frames.
 * Any missing file, or a port further from UE than the test allows, stops
 * it before ue_poses.json is written. UE's output stays in a temporary
 * folder then, named in the error.
 */
import { spawnSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { parseArgs } from 'util';
import type { Transform } from '../../src/scripts/movement/math/transform';
import type { Vec3 } from '../../src/scripts/movement/math/vec';
import {
  KEPT_FRAMES,
  legRig,
  modelOf,
  onePerRig,
  rigFrames,
  UE_POSES,
  UE_TOLERANCE,
  type UePoses,
} from '../../tests/movement/support/rig_frames';

const ueVector = ({ x, y, z }: Vec3) => ({ X: x, Y: y, Z: z });

const ueTransform = ({ Rotation: q, Translation, Scale3D }: Transform) => ({
  Rotation: { X: q[0], Y: q[1], Z: q[2], W: q[3] },
  Translation: ueVector(Translation),
  Scale3D: ueVector(Scale3D),
});

/** A property as UE's JSON has it. */
function ueValue(value: unknown): unknown {
  if (typeof value !== 'object' || value === null) return value;
  if ('Rotation' in value) return ueTransform(value as Transform);
  if ('pitch' in value) {
    const { pitch, yaw, roll } = value as Record<string, number>;
    return { Pitch: pitch, Yaw: yaw, Roll: roll };
  }
  return ueVector(value as Vec3);
}

function existing(file: string, what: string): string {
  if (!fs.existsSync(file)) throw new Error(`${what} not found: ${file}`);
  return path.resolve(file);
}

/** The rigs, the model's bones and the frames, for the commandlet. */
function writeJobs(exportDir: string, file: string): void {
  const exported = new Map(
    fs
      .readdirSync(exportDir, { recursive: true, encoding: 'utf8' })
      .filter((name) => /CR_[^/]*_Chassis\.json$/.test(name))
      .map((name) => [path.basename(name, '.json'), path.join(exportDir, name)])
  );
  const rigs = wanted();
  const missing = rigs.filter(({ rigId }) => !exported.has(rigId));
  if (missing.length > 0)
    throw new Error(
      `no export in ${exportDir} for ${missing.map((c) => c.rigId).join(', ')}`
    );
  const jobs = rigs.map((chassis) => {
    const rig = legRig(chassis);
    return {
      id: chassis.rigId,
      rig: exported.get(chassis.rigId),
      bones: modelOf(chassis.chassisId).bones.map(({ name }, i) => ({
        name,
        transform: ueTransform(rig.referencePose[i]),
      })),
      frames: rigFrames(rig, chassis).map(({ dt, properties }) => ({
        dt,
        properties: Object.fromEntries(
          Object.entries(properties).map(([k, v]) => [k, ueValue(v)])
        ),
      })),
    };
  });
  fs.writeFileSync(file, JSON.stringify(jobs));
}

/** Run the RigRef commandlet: one <rig id>.json per job in `out`. */
function runUe(editor: string, project: string, jobs: string, out: string) {
  const log = path.join(out, 'ue.log');
  const fd = fs.openSync(log, 'w');
  const { status, signal, error } = spawnSync(
    editor,
    [
      project,
      '-run=RigRef',
      `-jobs=${jobs}`,
      `-out=${out}`,
      ...['-nullrhi', '-unattended', '-nosplash', '-nopause', '-stdout'],
    ],
    { stdio: ['ignore', fd, fd] }
  );
  fs.closeSync(fd);
  if (error) throw error;
  if (status !== 0)
    throw new Error(`UE failed (${signal ?? `exit ${status}`}), see ${log}`);
}

interface RigCheck {
  poses: UePoses[string];
  position: number;
  rotation: number;
}

/** Compare every bone of every frame, and keep some of UE's frames. */
function checkRig(
  chassis: ReturnType<typeof onePerRig>[number],
  out: string
): RigCheck {
  const file = existing(
    path.join(out, `${chassis.rigId}.json`),
    "UE's pose for a rig"
  );
  const ue = JSON.parse(fs.readFileSync(file, 'utf8')) as {
    elements: string[];
    frames: number[][][];
  };
  const rig = legRig(chassis);
  const names = modelOf(chassis.chassisId)
    .bones.map(({ name }) => name)
    .filter((name) => ue.elements.includes(`1:${name}`));
  const at = names.map((name) => ue.elements.indexOf(`1:${name}`));
  const frames = rigFrames(rig, chassis);
  if (names.length === 0 || ue.frames.length !== frames.length)
    throw new Error(
      `${file}: ${names.length} of the model's bones, ${ue.frames.length} of ${frames.length} frames`
    );
  let position = 0;
  let rotation = 0;
  frames.forEach(({ dt, properties }, frame) => {
    rig.evaluate(properties, dt);
    names.forEach((name, i) => {
      const [x, y, z, ...q] = ue.frames[frame][at[i]];
      const { Translation: p, Rotation } = rig.posedBone(name)!;
      position = Math.max(position, Math.hypot(p.x - x, p.y - y, p.z - z));
      const apart = (sign: number) =>
        Math.hypot(...Rotation.map((v, k) => v - sign * q[k]));
      rotation = Math.max(rotation, Math.min(apart(1), apart(-1)));
    });
  });
  const round = (v: number, i: number) => Number(v.toFixed(i < 3 ? 4 : 6));
  return {
    poses: {
      bones: names,
      frames: KEPT_FRAMES.map((frame) =>
        at.flatMap((i) => ue.frames[frame][i].slice(0, 7).map(round))
      ),
    },
    position,
    rotation,
  };
}

/** Write ue_poses.json, unless the port is off on any rig. */
function importPoses(out: string): void {
  const checks = wanted().map(
    (chassis) => [chassis.rigId, checkRig(chassis, out)] as const
  );
  const show = ({ position, rotation }: RigCheck) =>
    `${position.toExponential(1)} cm, ${rotation.toExponential(1)} in rotation`;
  // Negated, so that NaN is off too.
  const off = checks.filter(
    ([, { position, rotation }]) =>
      !(position < UE_TOLERANCE.position && rotation < UE_TOLERANCE.rotation)
  );
  if (off.length > 0)
    throw new Error(
      `the port is not close to UE (${out}), ue_poses.json is unchanged:\n` +
        off.map(([id, check]) => `  ${id}: ${show(check)}`).join('\n')
    );
  fs.mkdirSync(path.dirname(UE_POSES), { recursive: true });
  fs.writeFileSync(
    UE_POSES,
    JSON.stringify({
      ...(only
        ? (JSON.parse(fs.readFileSync(UE_POSES, 'utf8')) as UePoses)
        : {}),
      ...Object.fromEntries(checks.map(([id, { poses }]) => [id, poses])),
    }) + '\n'
  );
  const worst = (key: 'position' | 'rotation') =>
    Math.max(...checks.map(([, check]) => check[key]));
  console.warn(
    `${checks.length} rigs, every frame: the port is within ${worst('position').toExponential(1)} cm and ${worst('rotation').toExponential(1)} in rotation of UE`
  );
}

/** The rigs to run: all, or --only's. */
function wanted(): ReturnType<typeof onePerRig> {
  const rigs = onePerRig().filter(({ rigId }) => !only || rigId === only);
  if (rigs.length === 0) throw new Error(`no rig ${only}`);
  return rigs;
}

const { ue, project, exports, only } = parseArgs({
  options: {
    ue: { type: 'string' },
    project: { type: 'string' },
    exports: { type: 'string' },
    only: { type: 'string' },
  },
}).values;
if (!ue || !project || !exports)
  throw new Error(
    'usage: rig_oracle.ts --ue <engine> --project <wrf-movement-ref> --exports <dir> [--only <rig>]'
  );
const editor = existing(
  path.join(ue, 'Engine/Binaries/Linux/UnrealEditor-Cmd'),
  'UE editor'
);
const uproject = existing(
  path.join(project, 'WrfMoveRef/WrfMoveRef.uproject'),
  'UE project'
);
const exportDir = existing(exports, 'rig export folder');

const work = fs.mkdtempSync(path.join(os.tmpdir(), 'rig-oracle-'));
const jobs = path.join(work, 'jobs.json');
writeJobs(exportDir, jobs);
runUe(editor, uproject, jobs, work);
importPoses(work);
fs.rmSync(work, { recursive: true });
