/** The ram bot prototype's session (scaffold: passes straight through). */
import type { InputState } from '../input/input_state';
import {
  MovementSession,
  type FrameStats,
  type SessionOptions,
} from '../session';

export class RamSession {
  readonly session: MovementSession;

  constructor(options: SessionOptions) {
    this.session = new MovementSession(options);
  }

  update(frameSeconds: number, input: InputState): FrameStats {
    return this.session.update(frameSeconds, input);
  }
}
