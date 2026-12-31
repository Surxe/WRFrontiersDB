// The TypeScript codec. `test_build_code.py` tests the Python one in the same way.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import * as buildCode from '../src/build_code.ts';
import {
  BuildCodec,
  BuildCodeError,
  FORMAT,
  TooNew,
  slotKey,
  type Build,
  type BuildCodesDoc,
} from '../src/build_code.ts';

interface Vectors {
  vectors: { name?: string; code: string; build: Build }[];
  encode_errors: { name: string; build: Build; error: string }[];
  decode_errors: { name?: string; code: string; error: string }[];
}

const ROOT = join(import.meta.dirname, '../../..');
const INDEX_DIR = join(
  process.env.WRFDB_DATA_DIR || join(ROOT, '../WRFrontiersDB-Data'),
  'index'
);
const PUBLISHED: [string, Build] = [
  'eDZHG01',
  {
    chassis: 'DA_Module_ChassisTyr.2',
    torso: 'DA_Module_TorsoHeike.1',
    Shoulder_L: 'DA_Module_ShoulderScorpion.0',
    'Shoulder_L.Shoulder_Weapon_0': 'DA_Module_Weapon_Scatter.0',
    Shoulder_R: 'DA_Module_ShoulderInquisitor.0',
    Ability: 'DA_Module_Ability_AmmoGenerator.1',
  },
];

const load = <T>(...file: string[]): T =>
  JSON.parse(readFileSync(join(...file), 'utf8')) as T;
const VECTORS = load<Vectors & { registry: BuildCodesDoc }>(
  import.meta.dirname,
  'vectors.json'
);

function errorOf(run: () => unknown): string {
  try {
    run();
  } catch (err) {
    if (err instanceof BuildCodeError) return err.name;
    throw err;
  }
  return 'no error';
}

function check(registry: BuildCodesDoc, vectors: Vectors): void {
  const codec = new BuildCodec(registry);
  expect(vectors.vectors.length).toBeGreaterThan(0);
  for (const v of vectors.vectors) {
    expect(codec.encode(v.build), v.code).toBe(v.code);
    expect(codec.decode(v.code), v.code).toEqual(v.build);
  }
  for (const v of vectors.encode_errors) {
    expect(
      errorOf(() => codec.encode(v.build)),
      v.name
    ).toBe(v.error);
    expect(codec.canEncode(v.build), v.name).toBe(false);
  }
  for (const v of vectors.decode_errors) {
    expect(
      errorOf(() => codec.decode(v.code)),
      v.code
    ).toBe(v.error);
  }
}

describe('vectors', () => {
  it('encode and decode', () => check(VECTORS.registry, VECTORS));

  it.skipIf(!existsSync(INDEX_DIR))('of the published registry', () => {
    const registry = load<BuildCodesDoc>(INDEX_DIR, 'build_codes.json');
    check(registry, load<Vectors>(INDEX_DIR, 'build_code_vectors.json'));
    const [code, build] = PUBLISHED;
    expect(new BuildCodec(registry).decode(code)).toEqual(build);
  });
});

// Other apps rely on these names (README); removing one breaks them.
describe('stable API', () => {
  it('has its names', () => {
    expect(Object.keys(buildCode)).toEqual(
      expect.arrayContaining([
        'FORMAT',
        'BuildCodec',
        'BuildCodeError',
        'TooNew',
        'slotKey',
      ])
    );
    expect(new TooNew('x')).toBeInstanceOf(BuildCodeError);
  });

  it('refuses another format', () => {
    const doc = { ...VECTORS.registry, format: FORMAT + 1 };
    expect(() => new BuildCodec(doc)).toThrow(BuildCodeError);
  });
});

describe('positions', () => {
  it('every one round-trips', () => {
    const positions = Array.from({ length: buildCode.END }, (_, i) => i);
    const code = positions.map(buildCode.positionToChars).join('');
    expect(buildCode.codeToPositions(code)).toEqual(positions);
  });

  it('out of range are refused', () => {
    for (const position of [-1, buildCode.END]) {
      expect(() => buildCode.positionToChars(position)).toThrow(BuildCodeError);
    }
  });
});

it('slot keys imply the torso socket', () => {
  expect(slotKey([])).toBe('chassis');
  expect(slotKey(['Root'])).toBe('torso');
  expect(slotKey(['Root', 'Shoulder_L', 'Shoulder_Weapon_0'])).toBe(
    'Shoulder_L.Shoulder_Weapon_0'
  );
});
