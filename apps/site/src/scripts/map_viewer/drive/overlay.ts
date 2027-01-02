/**
 * Drive mode's debug overlay: plain text over the canvas (English only: a
 * developer readout, not page UI), with every value's source behind H when
 * the URL has `details=1`. The speed and fuel for driving are on the HUD
 * (hud.ts). Styled from maps.astro (`#map-canvas .drive-overlay`).
 */
import { size2D } from '../../movement/math/vec';
import { sourceLabel } from '../../movement/placeholders';
import type { FrameStats, MovementSession } from '../../movement/session';
import type { Summary } from './stats';
import type { BuildInfo } from './drive_mode';
import type { RollingStats } from './stats';

const ms = (s: Summary, digits = 2): string =>
  `${s.mean.toFixed(digits)} mean / ${s.p95.toFixed(digits)} p95 / ${s.max.toFixed(digits)} max`;

const v3 = (v: { x: number; y: number; z: number }): string =>
  `(${v.x.toFixed(2)}, ${v.y.toFixed(2)}, ${v.z.toFixed(2)})`;

export class DriveOverlay {
  private readonly node: HTMLPreElement;
  /** Show where every value comes from (H). */
  private details = false;

  constructor(
    container: HTMLElement,
    /** Key H is on (`details=1`): say so. */
    private readonly detailsKey: boolean
  ) {
    this.node = document.createElement('pre');
    this.node.className = 'drive-overlay';
    container.append(this.node);
  }

  get detailsShown(): boolean {
    return this.details;
  }

  toggleDetails(): void {
    this.details = !this.details;
  }

  setVisible(on: boolean): void {
    this.node.hidden = !on;
  }

  showStatus(text: string): void {
    this.node.classList.remove('is-error');
    this.node.textContent = `DRIVE MODE\n${text}`;
  }

  showError(text: string): void {
    this.node.classList.add('is-error');
    this.node.textContent = `DRIVE MODE\nFailed: ${text}`;
  }

  showStats(
    session: MovementSession,
    summary: ReturnType<RollingStats['summary']>,
    build: BuildInfo | null,
    last: FrameStats | null,
    locked: boolean
  ): void {
    const m = session.movement;
    const robot = session.robot;
    const { jetpack, dash, glide, vault, burst } = robot;
    const floor = m.currentFloor;
    const fps = summary.frameMs.mean > 0 ? 1000 / summary.frameMs.mean : 0;
    const lines = [
      `DRIVE MODE: UE 5.4 movement + WRF's rules + exported tuning`,
      `${session.chassisId} (${session.chassisLevel.moduleId} level ${session.chassisLevel.level}) -> ${session.movementType.id}`,
      locked
        ? `WASD move, ${keyHelp(session)}, E repulsor, mouse look, T respawn, N next spawn, 1-6 one tier / 0 game blend, B hitboxes (damage), Z tap swap shoulder / hold 0.5 s shoulder-centre camera (V at once)${this.detailsKey ? ', H details (+ aim point)' : ''}, Esc release`
        : 'Click "Fly" (or press F) to capture the mouse and drive',
      '',
      `Speed     ${Math.round(size2D(m.velocity))} cm/s ground, ${Math.round(m.velocity.z)} cm/s vertical`,
      `Mode      ${m.movementMode}`,
      `Fuel      ${robot.fuel.value.toFixed(2)} / ${robot.fuel.maxValue}${robot.fuel.regenBlockers.active ? ' (no regen)' : ''}${jetpack ? `; jump costs ${jetpack.data.jumpFuelCost}` : ''}${glide ? `; jump costs ${glide.cost(false)} on the ground, ${glide.cost(true)} in the air` : ''}${dash ? `, a dash needs ${dash.startFuel}` : ''}`,
      ...(jetpack
        ? [`Jump Jet  ${jetpack.state}, gravity scale ${m.params.gravityScale}`]
        : []),
      ...(glide
        ? [
            `Glide     ${glide.state}, ${glide.airJumps} air jumps, ${glide.sinceLastAction.toFixed(2)} s since the last, gravity scale ${m.params.gravityScale}`,
          ]
        : []),
      ...(dash
        ? [
            `Dash      ${dash.state}${dash.isActive ? ` ${dash.elapsed().toFixed(2)} / ${dash.initialDuration} s` : ''}${dash.cooldownRemaining > 0 ? `, cooldown ${dash.cooldownRemaining.toFixed(2)} s` : ''}${dash.canDash ? '' : ', not enough fuel'}`,
          ]
        : []),
      ...(vault
        ? [
            `Vault     ${vault.isActive ? `active ${vault.activeTime.toFixed(2)} s, push ${Math.round(vault.lastPush)} cm/s2` : vault.state}${!vault.isActive && vault.cooldownRemaining > 0 ? `, cooldown ${vault.cooldownRemaining.toFixed(2)} s` : ''}`,
          ]
        : []),
      ...(burst
        ? [
            `Burst     ${burst.state}${burst.cooldownRemaining > 0 ? `, cooldown ${burst.cooldownRemaining.toFixed(2)} s` : ''}`,
          ]
        : []),
      ...robot.unported.map((u) => `${u.name.padEnd(9)} not ported`),
      ...(robot.repulsor
        ? [
            `Repulsor  level ${robot.repulsor.data.level}, ${(robot.repulsor.data.impulsePower / m.params.mass).toFixed(0)} cm/s back + ${(robot.repulsor.data.minVerticalImpulsePower / m.params.mass).toFixed(0)} up, fired ${robot.repulsor.fired}`,
          ]
        : []),
      `Floor     ${floor.blockingHit ? `${v3(floor.hitResult.impactNormal)} ${floor.isWalkableFloor() ? 'walkable' : 'unwalkable'}, dist ${floor.getDistanceToFloor().toFixed(2)}` : 'none'}`,
      `Tiers     ${m.properties.describe()} of 0-${session.movementType.tiers.length - 1}`,
      `Camera    ${session.torsoCamera.id} ${session.cameraRigKind === 'side' ? (session.shoulderSide === 1 ? 'right shoulder' : 'left shoulder') : 'centre'}${session.lastCamera ? `, arm ${session.lastCamera.armLength.toFixed(0)} cm${session.lastCamera.probeHit ? ' (probe hit)' : ''}` : ''}`,
      `Aim       ${session.lastAim ? `${session.lastAim.hit ? 'hit' : 'no hit'} at ${(Math.hypot(session.lastAim.point.x - m.location.x, session.lastAim.point.y - m.location.y, session.lastAim.point.z - m.location.z) / 100).toFixed(1)} m from the capsule` : 'not traced yet'}`,
      robot.meshPose
        ? (() => {
            const r = robot.meshPose.readout();
            return `Model     yaw ${r.relative.yaw.toFixed(1)} pitch ${r.relative.pitch.toFixed(1)} roll ${r.relative.roll.toFixed(1)} from the capsule; pelvis shift (${r.offset.x.toFixed(0)}, ${r.offset.y.toFixed(0)}, ${r.offset.z.toFixed(0)}) cm`;
          })()
        : 'Model     not loaded (capsule only)',
      '',
      `Frame     ${ms(summary.frameMs)} ms (${fps.toFixed(0)} fps)`,
      `Sim       ${ms(summary.simMs)} ms/frame, timestep ${session.describeTimestep()} (${last?.steps ?? 0} this frame)`,
      `Collision ${ms(summary.collisionMs, 3)} ms/frame, ${summary.queries.mean.toFixed(1)} queries/frame`,
      `          ${ms(summary.collisionMsPerStep, 3)} ms/step`,
    ];
    if (build) {
      lines.push(
        `Build     ${build.colliders.toLocaleString('en')} colliders, ${build.triangles.toLocaleString('en')} triangles, ${build.seconds.toFixed(2)} s, ${Math.round(build.bytes / 1e6)} MB`,
        `          ${build.parts}`
      );
    }
    if (!this.details) {
      if (this.detailsKey)
        lines.push('', 'H shows every value and where it comes from');
      this.node.classList.remove('is-error');
      this.node.textContent = lines.join('\n');
      return;
    }
    lines.push('', "Values (the game's only when DATA or FINDING):");
    for (const value of session.values()) {
      lines.push(
        `  ${sourceLabel(value.source).padEnd(11)} ${value.name}: ${value.value}  (${value.note})`
      );
    }
    this.node.classList.remove('is-error');
    this.node.textContent = lines.join('\n');
  }

  dispose(): void {
    this.node.remove();
  }
}

/** What Space and Left Shift do on this chassis. */
export function keyHelp(session: MovementSession): string {
  const { jetpack, dash, glide, vault, burst, unported } = session.robot;
  const space = jetpack
    ? 'Space jump (hold to fly)'
    : glide
      ? 'Space Glide Thrusters'
      : 'Space nothing';
  const shift = dash
    ? 'Left Shift dash'
    : vault
      ? 'Left Shift Pneumatic Vault (hold, with WASD)'
      : burst
        ? 'Left Shift Throttle Burst (hold, with WASD)'
        : unported.length > 0
          ? `Left Shift nothing (${unported.map((u) => u.name).join(', ')} not ported)`
          : 'Left Shift nothing';
  return `${space}, ${shift}`;
}
