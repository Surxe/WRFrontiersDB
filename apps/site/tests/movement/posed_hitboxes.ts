/**
 * Drive mode's hitboxes on the posed bones (map_viewer/drive/robot_model.ts):
 * UE puts each physics body on its bone's component-space transform
 * (USkeletalMeshComponent::UpdateKinematicBonesToAnim,
 * findings/hitbox-bones-2027-01-01.md). Checked against the port's own
 * transforms, on the drawn vertices.
 */
import { Matrix4, Mesh, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { RobotModel } from '../../src/scripts/map_viewer/drive/robot_model';
import {
  poseHitboxes,
  poseMatrix,
} from '../../src/scripts/map_viewer/drive/robot_pose';
import {
  PosedSkeleton,
  transformMatrix,
} from '../../src/scripts/map_viewer/drive/skinned_meshes';
import { rotatorQuaternion } from '../../src/scripts/movement/math/rotator_quat';
import {
  transformPosition,
  type Transform,
} from '../../src/scripts/movement/math/transform';
import { vec } from '../../src/scripts/movement/math/vec';
import { hitboxPrimitives } from '../../src/scripts/robot/model/hitbox';
import { boneWorlds } from '../../src/scripts/robot/model/math';
import type { ModuleModel } from '../../src/types/model';
import { legRig, modelOf, onePerRig, rigFrames } from './support/rig_frames';

const id = (name: string) => `BP_Module_${name}_Chassis.0`;
/** Two legs, four, the wheels, and a root bone off the origin (Artemis,
 * 10 cm) and scaled (Anansi, 0.9). */
const CHASSIS = ['Loki', 'Kumo', 'Kernel', 'Helios', 'Artemis', 'Anansi'];

/** A chassis drawn, its rig, and poses of it on the move. */
function setup(name: string, shown = true) {
  const chassis = onePerRig().find((c) => c.chassisId === id(name))!;
  const model = modelOf(chassis.chassisId);
  const rig = legRig(chassis);
  const poses = rigFrames(rig, chassis).map(({ properties, dt }) =>
    rig.evaluate(properties, dt)
  );
  const robot = new RobotModel(model, shown);
  return { model, rig, robot, poses };
}

/** The drawn hitboxes' centres, in the model's space. */
function drawnCentres(robot: RobotModel): Vector3[] {
  const posed = robot.group.children[0];
  const hitboxes = posed.children.find((c) => c.type === 'Group')!;
  robot.group.updateMatrixWorld(true);
  const toModel = posed.matrixWorld.clone().invert();
  return hitboxes.children.map((child) => {
    const { geometry, matrixWorld } = child as Mesh;
    geometry.computeBoundingBox();
    return geometry
      .boundingBox!.getCenter(new Vector3())
      .applyMatrix4(matrixWorld)
      .applyMatrix4(toModel);
  });
}

/** Where the bodies are on `bones`. Every chassis has capsules only. */
function bodies(model: ModuleModel, bones: readonly Transform[]) {
  expect(model.boxes.length + model.spheres.length).toBe(0);
  return model.capsules.map(({ bone, center }) => {
    const { x, y, z } = transformPosition(bones[bone], vec(...center));
    return new Vector3(x, y, z);
  });
}

const furthest = (a: Vector3[], b: Vector3[]) => {
  expect(a.length).toBe(b.length);
  expect(a.length).toBeGreaterThan(0);
  return Math.max(...a.map((p, i) => p.distanceTo(b[i])));
};

describe.each(CHASSIS)('the drawn hitboxes of %s', (name) => {
  const { model, rig, robot, poses } = setup(name);
  // Where they start, before they get bones: as on the robot pages.
  const rigid = drawnCentres(robot);
  robot.useBones(rig.referencePose);

  it('stand as on the robot pages without bones', () => {
    const page = hitboxPrimitives(model, new Matrix4()).map(({ m }) =>
      new Vector3().setFromMatrixPosition(m)
    );
    expect(furthest(rigid, page)).toBeLessThan(1e-2);
  });

  it("stand on the rig's reference pose before the first frame", () => {
    expect(
      furthest(drawnCentres(robot), bodies(model, rig.referencePose))
    ).toBeLessThan(1e-2);
  });

  it('follow their bones, frame by frame', () => {
    let moved = 0;
    for (const pose of poses) {
      robot.setBones(pose);
      const want = bodies(model, pose);
      expect(furthest(drawnCentres(robot), want)).toBeLessThan(1e-2);
      moved = Math.max(moved, furthest(want, bodies(model, rig.referencePose)));
    }
    expect(moved).toBeGreaterThan(50);
  });
});

describe('the drawn hitboxes', () => {
  it('turn with their bones, at their own size', () => {
    const { model, rig, robot, poses } = setup('Anansi');
    robot.useBones(rig.referencePose);
    robot.setBones(poses[43]);
    const posed = robot.group.children[0];
    const meshes = posed.children.find((c) => c.type === 'Group')!.children;
    model.capsules.forEach((cap, i) => {
      // Every drawn vertex is on the capsule's surface, in the body's frame.
      const prim = poseHitboxes(
        model,
        { location: vec(0, 0, 0), rotation: [0, 0, 0, 1] },
        poses[43].map(transformMatrix)
      )[i];
      const toBody = prim.m.clone().invert().multiply(meshes[i].matrix);
      const at = (meshes[i] as Mesh).geometry.getAttribute('position');
      for (let v = 0; v < at.count; v++) {
        const p = new Vector3().fromBufferAttribute(at, v).applyMatrix4(toBody);
        const along = Math.max(0, Math.abs(p.z) - cap.length / 2);
        expect(Math.hypot(p.x, p.y, along)).toBeCloseTo(cap.radius, 1);
      }
    });
  });

  it('are where the bones are when shown later', () => {
    const { model, rig, robot, poses } = setup('Loki', false);
    robot.useBones(rig.referencePose);
    robot.setBones(poses[43]);
    robot.setHitboxes(true);
    const want = bodies(model, poses[43]);
    expect(furthest(drawnCentres(robot), want)).toBeLessThan(1e-2);
  });

  it('are not moved while hidden', () => {
    const { rig, robot, poses } = setup('Loki', false);
    robot.useBones(rig.referencePose);
    const before = drawnCentres(robot);
    robot.setBones(poses[43]);
    expect(furthest(drawnCentres(robot), before)).toBe(0);
  });

  it('do not change shape, count or place for legs=0', () => {
    const { robot } = setup('Loki');
    const before = drawnCentres(robot);
    robot.setBones([]);
    expect(furthest(drawnCentres(robot), before)).toBe(0);
  });
});

describe('hitboxPrimitives', () => {
  it('takes the reference pose with the root at the origin by default', () => {
    // The robot pages': Artemis's root is 10 cm up, and is left out.
    const model = modelOf(id('Artemis'));
    const world = new Matrix4().makeTranslation(1, 2, 3);
    const given = hitboxPrimitives(model, world);
    expect(given).toEqual(
      hitboxPrimitives(model, world, boneWorlds(model.bones, true))
    );
    expect(given).not.toEqual(
      hitboxPrimitives(model, world, boneWorlds(model.bones))
    );
  });

  it('carries the posed bones with the mesh pose', () => {
    const { model, rig, poses } = setup('Kumo');
    const skeleton = new PosedSkeleton(rig.referencePose);
    skeleton.pose(poses[85]);
    const pose = {
      location: vec(100, -50, 300),
      rotation: rotatorQuaternion(-12, 70, 5),
    };
    const m = poseMatrix(pose);
    const placed = poseHitboxes(model, pose, skeleton.worlds).map((prim) =>
      new Vector3().setFromMatrixPosition(prim.m)
    );
    const want = bodies(model, poses[85]).map((p) => p.applyMatrix4(m));
    expect(furthest(placed, want)).toBeLessThan(1e-6);
  });
});
