/**
 * Build codes: a robot build <-> a short string, for `/models?a=<code>` links.
 *
 * `wrfdb_build_codes/build_code.py` is the same codec in Python; keep the two alike, function
 * by function. Both are tested against `tests/vectors.json`. The format is in this package's
 * README.
 *
 * No dependencies: it runs in Node and in the browser. What other sites and apps may rely on
 * is `FORMAT`, `BuildCodec` (`encode`, `decode`, `canEncode`), `BuildCodeError`, `TooNew` and
 * `slotKey`; the other exports are internal and may change.
 */

/** The `format` of the registry this codec reads. */
export const FORMAT = 1;

/** The 62 one-character positions. */
export const DIRECT =
  '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';
/** The 64 symbols allowed after a width marker. */
export const FULL = DIRECT + '-_';
export const TIER2_MARKER = '-';
export const TIER3_MARKER = '_';
/** First position of the two- and three-character tiers, and one past the last. */
export const TIER2 = 62;
export const TIER3 = 62 + 64;
export const END = 62 + 64 + 64 * 64;

export const CHASSIS_KEY = 'chassis';
export const TORSO_KEY = 'torso';
/** The chassis socket holding the torso; implied in slot keys (`Shoulder_L`, not `Root.Shoulder_L`). */
export const TORSO_SOCKET = 'Root';

/** Slot key -> Module id, for every filled slot. */
export type Build = Record<string, string>;

export interface SocketEntry {
  required: boolean;
  candidates: string[];
}

export interface ModuleEntry {
  /** [socket name, socket type id] */
  sockets: [string, string][];
}

/** The registry. */
export interface BuildCodesDoc {
  format: number;
  root_socket: string;
  sockets: Record<string, SocketEntry>;
  modules: Record<string, ModuleEntry>;
}

/** A build that can't be encoded, or a string that isn't a build code. */
export class BuildCodeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'BuildCodeError';
  }
}

/** The code uses a module this copy of the data doesn't have yet. */
export class TooNew extends BuildCodeError {
  constructor(message: string) {
    super(message);
    this.name = 'TooNew';
  }
}

/** Slot key for a socket path from the chassis (the Site's `slotKeyForPath`). */
export function slotKey(path: readonly string[]): string {
  if (path.length === 0) return CHASSIS_KEY;
  if (path[0] === TORSO_SOCKET) {
    return path.length === 1 ? TORSO_KEY : path.slice(1).join('.');
  }
  return path.join('.');
}

export function positionToChars(position: number): string {
  if (position < 0) throw new BuildCodeError(`negative position ${position}`);
  if (position < TIER2) return DIRECT[position];
  if (position < TIER3) return TIER2_MARKER + FULL[position - TIER2];
  if (position < END) {
    const rest = position - TIER3;
    return TIER3_MARKER + FULL[Math.floor(rest / 64)] + FULL[rest % 64];
  }
  throw new BuildCodeError(
    `position ${position} is past the last three-character position (${END - 1})`
  );
}

export function codeToPositions(code: string): number[] {
  const positions: number[] = [];
  let i = 0;
  const at = (j: number): string => {
    if (j >= code.length) {
      throw new BuildCodeError(
        `build code ${JSON.stringify(code)} ends inside a position`
      );
    }
    return code[j];
  };
  while (i < code.length) {
    const char = code[i];
    if (char === TIER2_MARKER) {
      positions.push(TIER2 + indexIn(FULL, at(i + 1)));
      i += 2;
    } else if (char === TIER3_MARKER) {
      positions.push(
        TIER3 + indexIn(FULL, at(i + 1)) * 64 + indexIn(FULL, at(i + 2))
      );
      i += 3;
    } else {
      positions.push(indexIn(DIRECT, char));
      i += 1;
    }
  }
  return positions;
}

function indexIn(symbols: string, char: string): number {
  const index = symbols.indexOf(char);
  if (index < 0) {
    throw new BuildCodeError(
      `invalid build code character ${JSON.stringify(char)}`
    );
  }
  return index;
}

/** Encode and decode builds against one registry. */
export class BuildCodec {
  readonly root: string;
  readonly sockets: Record<string, SocketEntry>;
  readonly modules: Record<string, ModuleEntry>;
  readonly positions: Map<string, Map<string, number>>;

  constructor(doc: BuildCodesDoc) {
    if (doc.format !== FORMAT) {
      throw new BuildCodeError(
        `build codes format ${JSON.stringify(doc.format)} is not ${FORMAT}; use a matching codec`
      );
    }
    this.root = doc.root_socket;
    this.sockets = doc.sockets;
    this.modules = doc.modules;
    this.positions = new Map(
      Object.entries(doc.sockets).map(([socket, st]) => [
        socket,
        new Map(st.candidates.map((moduleId, i) => [moduleId, i])),
      ])
    );
  }

  canEncode(build: Build): boolean {
    try {
      this.encode(build);
    } catch (err) {
      if (err instanceof BuildCodeError) return false;
      throw err;
    }
    return true;
  }

  /** The code for a resolved build. Throws BuildCodeError if it can't be encoded. */
  encode(build: Build): string {
    const positions: number[] = [];
    const required: boolean[] = [];
    const visited = new Set<string>();

    const walk = (socket: string, path: string[]): void => {
      const key = slotKey(path);
      const st = this.sockets[socket];
      const moduleId = Object.hasOwn(build, key) ? build[key] : undefined;
      visited.add(key);
      required.push(st.required);
      if (moduleId === undefined) {
        if (st.required) {
          throw new BuildCodeError(
            `required slot ${key} is empty; resolve the build before encoding`
          );
        }
        positions.push(0);
        return;
      }
      const position = this.positions.get(socket)?.get(moduleId);
      if (position === undefined) {
        throw new BuildCodeError(
          `${moduleId} is not a build-code option for slot ${key}`
        );
      }
      positions.push(position + (st.required ? 0 : 1));
      for (const [name, sub] of this.modules[moduleId].sockets) {
        walk(sub, [...path, name]);
      }
    };

    walk(this.root, []);
    const stray = Object.keys(build)
      .filter((key) => !visited.has(key))
      .sort();
    if (stray.length > 0) {
      throw new BuildCodeError(
        `slots not in the build's tree: ${stray.join(', ')}`
      );
    }
    while (positions.at(-1) === 0 && !required[positions.length - 1]) {
      positions.pop();
    }
    return positions.map(positionToChars).join('');
  }

  /** The build a code stands for. Throws TooNew or BuildCodeError. */
  decode(code: string): Build {
    const positions = codeToPositions(code);
    const build: Build = {};
    let cursor = 0;

    const walk = (socket: string, path: string[]): void => {
      const key = slotKey(path);
      const st = this.sockets[socket];
      let position: number;
      if (cursor < positions.length) {
        position = positions[cursor];
        cursor += 1;
      } else if (st.required) {
        throw new BuildCodeError(
          `build code ${JSON.stringify(code)} ends before required slot ${key}`
        );
      } else {
        return;
      }
      if (!st.required) {
        if (position === 0) return;
        position -= 1;
      }
      if (position >= st.candidates.length) {
        throw new TooNew(
          `build code ${JSON.stringify(code)} uses a newer option for slot ${key} than this data has`
        );
      }
      const moduleId = st.candidates[position];
      build[key] = moduleId;
      for (const [name, sub] of this.modules[moduleId].sockets) {
        walk(sub, [...path, name]);
      }
    };

    walk(this.root, []);
    if (cursor < positions.length) {
      throw new BuildCodeError(
        `build code ${JSON.stringify(code)} has characters past the end of the build`
      );
    }
    return build;
  }
}
