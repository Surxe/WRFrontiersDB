/** A turntable for the ram bot's model (src/pages/ram-preview.astro).
 * Throwaway, with the prototype. */
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import type { ModuleModel } from '../../../../../types/model';
import { vec, type Vec3 } from '../../../../movement/math/vec';
import { addModel } from '../../../../model_viewer/render/scene';
import { boneWorlds } from '../../../../robot/model/math';
import { Stage, toUeSpace } from '../../../../viewer3d/stage';
import type { RamVisualHit, RamVisualState } from '../ram_visual';
import { createRamVisual } from './index';
import { posedBones, POSES, type PoseName } from './preview_poses';

const MODELS = '/WRFrontiersDB-Data/current/Models/BP_Module_';
const GREY = 0x9aa0a6;
/** Where the factory Fury stands, to the left. */
const FURY_Y = -1150;
const HIT = vec(640, 30, 990);

type Settings = Omit<RamVisualState, 'hits'>;

const load = async (part: string): Promise<ModuleModel> =>
  (await fetch(`${MODELS}${part}.0.json`)).json() as Promise<ModuleModel>;

interface Parts {
  legs: ModuleModel;
  fury: { chassis: ModuleModel; torso: ModuleModel; shoulders: ModuleModel[] };
}

class Preview extends Stage {
  readonly state: Settings = {
    active: false,
    activeLeft: 1,
    cooldownLeft: 0,
    charge: 0,
  };
  /** Steps only by step() when false, for scripts. */
  running = true;
  private hits: RamVisualHit[] = [];
  private readonly visual = createRamVisual();
  private readonly ram = new THREE.Group();
  private readonly fury = new THREE.Group();
  private readonly holders: { bone: number; holder: THREE.Group }[] = [];
  private readonly orbit: OrbitControls;
  private last = performance.now();

  constructor(
    container: HTMLElement,
    private readonly parts: Parts
  ) {
    super(container, { fov: 40, near: 10, far: 60000 });
    const world = new THREE.Group();
    toUeSpace(world);
    this.scene.add(world);
    this.addStage(world);

    const bones = parts.legs.bones;
    const place = (group: THREE.Group, name: string): void => {
      const bone = bones.findIndex((b) => b.name === name);
      if (bone < 0) throw new Error(`no bone ${name}`);
      const holder = new THREE.Group();
      holder.matrixAutoUpdate = false;
      holder.add(group);
      this.holders.push({ bone, holder });
      this.ram.add(holder);
    };
    place(this.visual.torso, 'Torso');
    for (const { bone, group } of this.visual.plates) place(group, bone);
    this.pose('stand');

    this.addFury();
    this.fury.position.y = FURY_Y;
    this.fury.visible = false;
    world.add(this.ram, this.fury, this.visual.world);

    this.orbit = new OrbitControls(this.camera, this.canvas);
    this.view(140, 14);
    this.observeResize();
    this.requestRender();
  }

  /** Dusk light with shadows, as the cinematic has. */
  private addStage(world: THREE.Group): void {
    this.scene.background = new THREE.Color(0x39404d);
    this.renderer.shadowMap.enabled = true;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.1;
    this.scene.add(new THREE.HemisphereLight(0xaebfe8, 0x3a322c, 1.5));
    const sun = new THREE.DirectionalLight(0xffdfb8, 3.6);
    sun.position.set(1500, 2300, 1500);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    sun.shadow.bias = -0.0004;
    sun.shadow.normalBias = 2;
    Object.assign(sun.shadow.camera, {
      left: -1600,
      right: 1600,
      top: 1600,
      bottom: -1600,
      near: 100,
      far: 7000,
    });
    const rim = new THREE.DirectionalLight(0x9fb8ff, 1.2);
    rim.position.set(-1800, 1200, -900);
    this.scene.add(sun, rim);
    const ground = new THREE.Mesh(
      new THREE.CircleGeometry(6000, 64),
      new THREE.MeshStandardMaterial({
        color: 0x5a5750,
        roughness: 1,
        side: THREE.DoubleSide,
      })
    );
    ground.receiveShadow = true;
    world.add(ground);
  }

  private addFury(): void {
    const { chassis, torso, shoulders } = this.parts.fury;
    const layers = { mesh: true, hitbox: false, meshOpacity: 1 };
    const find = (model: ModuleModel, name: string): THREE.Matrix4 =>
      boneWorlds(model.bones)[model.bones.findIndex((b) => b.name === name)];
    const body = find(chassis, 'Torso');
    addModel(this.fury, chassis, new THREE.Matrix4(), () => GREY, layers);
    addModel(this.fury, torso, body, () => GREY, layers);
    shoulders.forEach((shoulder, i) =>
      addModel(
        this.fury,
        shoulder,
        body.clone().multiply(find(torso, `Shoulder_${'LR'[i]}`)),
        () => GREY,
        layers
      )
    );
    this.fury.traverse((node) => {
      node.castShadow = true;
      node.receiveShadow = true;
    });
  }

  pose(name: PoseName): void {
    const matrices = posedBones(this.parts.legs.bones, POSES[name]);
    for (const { bone, holder } of this.holders) {
      holder.matrix.copy(matrices[bone]);
      holder.matrixWorldNeedsUpdate = true;
    }
  }

  /** Look from `yaw` degrees around (0 front, 90 right, 180 behind) and
   * `pitch` degrees above, `distance` cm from a point `height` up. */
  view(
    yaw: number,
    pitch: number,
    distance = 2500,
    height = 640,
    ahead = 40
  ): void {
    const [a, b] = [yaw, pitch].map(THREE.MathUtils.degToRad);
    this.orbit.target.set(ahead, height, 0);
    this.camera.position.set(
      ahead + Math.cos(a) * Math.cos(b) * distance,
      height + Math.sin(b) * distance,
      Math.sin(a) * Math.cos(b) * distance
    );
    this.orbit.update();
  }

  showFury(shown: boolean): void {
    this.fury.visible = shown;
  }

  hit(strength = 0.5, killed = false, point: Vec3 = HIT): void {
    this.hits.push({ strength, killed, point });
  }

  /** Advance the model by `seconds`, in frames of at most 1/60 s. */
  step(seconds: number): void {
    for (let left = seconds; left > 0; left -= 1 / 60) {
      this.visual.update(
        { ...this.state, hits: this.hits },
        Math.min(left, 1 / 60)
      );
      this.hits = [];
    }
  }

  /** Draw now; for scripts. */
  drawNow(): void {
    this.frame();
  }

  /** The ram bot's own cost and its bounds as posed, UE cm. */
  cost(): { calls: number; triangles: number; min: number[]; max: number[] } {
    const cost = { calls: 0, triangles: 0 };
    const box = new THREE.Box3();
    this.ram.updateWorldMatrix(true, true);
    this.ram.traverse((node) => {
      if (!(node instanceof THREE.Mesh)) return;
      const geometry = node.geometry as THREE.BufferGeometry;
      cost.calls++;
      cost.triangles += geometry.getAttribute('position').count / 3;
      if (node.castShadow) box.expandByObject(node, true);
    });
    const ue = ({ x, y, z }: THREE.Vector3): number[] =>
      [x, z, y].map(Math.round);
    return { ...cost, min: ue(box.min), max: ue(box.max) };
  }

  protected override frame(): void {
    const now = performance.now();
    if (this.running) {
      this.step(Math.min(0.1, (now - this.last) / 1000));
      this.orbit.update();
    }
    this.last = now;
    super.frame();
    if (this.running) this.requestRender();
  }
}

declare global {
  interface Window {
    __ramPreview?: Preview;
  }
}

const element = <T extends HTMLElement>(id: string): T => {
  const found = document.getElementById(id);
  if (!found) throw new Error(`#${id} is missing`);
  return found as T;
};

async function start(): Promise<void> {
  const [legs, chassis, torso, ...shoulders] = await Promise.all(
    [
      'Tyr_Chassis',
      'Fury_Chassis',
      'Fury_Torso',
      'Fury_ShoulderL',
      'Fury_ShoulderR',
    ].map(load)
  );
  const preview = new Preview(element('ram-view'), {
    legs,
    fury: { chassis, torso, shoulders },
  });
  const active = element<HTMLInputElement>('ram-active');
  active.addEventListener('change', () => {
    preview.state.active = active.checked;
  });
  for (const key of ['charge', 'cooldownLeft', 'activeLeft'] as const) {
    const input = element<HTMLInputElement>(`ram-${key}`);
    input.addEventListener('input', () => {
      preview.state[key] = input.valueAsNumber;
    });
  }
  const pose = element<HTMLSelectElement>('ram-pose');
  for (const name of Object.keys(POSES)) pose.add(new Option(name));
  pose.addEventListener('change', () => preview.pose(pose.value as PoseName));
  const fury = element<HTMLInputElement>('ram-fury');
  fury.addEventListener('change', () => preview.showFury(fury.checked));
  element('ram-hit').addEventListener('click', () => preview.hit());
  element('ram-kill').addEventListener('click', () => preview.hit(1, true));
  window.__ramPreview = preview;
}

void start();
