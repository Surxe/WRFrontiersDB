/**
 * Carries the body on the chassis's torso bone and turns it after the view,
 * as the game's torsos do: facing the way it goes it leans with the legs
 * (head down in a dash), turned away from that it stands up and levels out.
 * Drawing only.
 */
import * as THREE from 'three';
import { normalizeAxis, yawOf } from '../../../movement/rules/rotator';
import type { DrawnFrame } from './drawn_frame';

const UP = new THREE.Vector3(0, 0, 1);
const RIGHT = new THREE.Vector3(0, 1, 0);
/** Turned this far it no longer follows the legs' lean, degrees. */
const FREE_OF_LEAN = 100;
/** It looks down a little where it aims, radians. */
const AIM_PITCH = 0.12;

export class TorsoMount {
  /** Attach this to the `Torso` bone. */
  readonly bone = new THREE.Group();
  /** What turns: the body and its nozzles go in here. */
  readonly turning = new THREE.Group();
  /** How far it is turned from the legs, degrees. */
  private twist = 0;

  constructor() {
    this.bone.add(this.turning);
  }

  /** After the model's bones and pose were set for `frame`. */
  update({ pose, torsoYaw }: DrawnFrame): void {
    if (!pose) return;
    const body = new THREE.Quaternion(...pose.rotation);
    const forward = new THREE.Vector3(1, 0, 0).applyQuaternion(body);
    this.twist = normalizeAxis(torsoYaw - yawOf(forward));
    const carried = body.multiply(
      new THREE.Quaternion().setFromRotationMatrix(this.bone.matrix)
    );
    const leaning = new THREE.Quaternion().setFromAxisAngle(
      UP,
      THREE.MathUtils.degToRad(this.twist)
    );
    const aimed = new THREE.Quaternion()
      .setFromAxisAngle(UP, THREE.MathUtils.degToRad(torsoYaw))
      .multiply(new THREE.Quaternion().setFromAxisAngle(RIGHT, AIM_PITCH));
    const upright = carried.invert().multiply(aimed);
    const free = THREE.MathUtils.smoothstep(
      Math.abs(this.twist),
      0,
      FREE_OF_LEAN
    );
    this.turning.quaternion.copy(leaning).slerp(upright, free);
  }

  /** Its back thrusters push the way the robot goes only while it faces
   * that way. */
  get facesForward(): boolean {
    return Math.abs(this.twist) < 60;
  }
}
