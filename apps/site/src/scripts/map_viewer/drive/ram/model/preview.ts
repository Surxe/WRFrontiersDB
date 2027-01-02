/** A turntable for the ram bot's model (src/pages/ram-preview.astro).
 * Throwaway, with the prototype. */
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import type { ModuleModel } from '../../../../../types/model';
import type { Vec3 } from '../../../../movement/math/vec';
import { addModel } from '../../../../model_viewer/render/scene';
import { boneWorlds } from '../../../../robot/model/math';
import { Stage, toUeSpace } from '../../../../viewer3d/stage';
import type { RamVisualHit, RamVisualState } from '../ram_visual';
import { createRamVisual } from './index';

const MODELS = '/WRFrontiersDB-Data/current/Models/BP_Module_Helios_';
const SCALE = 1.35;
const GREY = 0x9aa0a6;
/** Where the stock robot stands, to the left of the ram bot. */
const STOCK_Y = -1500;
const HIT: Vec3 = { x: 1290, y: 60, z: 800 };

type Settings = Omit<RamVisualState, 'hits'>;

const load = async (part: string): Promise<ModuleModel> =>
  (await fetch(`${MODELS}${part}.0.json`)).json() as Promise<ModuleModel>;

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
  private readonly stock = new THREE.Group();
  private readonly orbit: OrbitControls;
  private last = performance.now();

  constructor(
    container: HTMLElement,
    chassis: ModuleModel,
    torso: ModuleModel
  ) {
    super(container, { fov: 50, near: 10, far: 60000 });
    this.scene.background = new THREE.Color(0x2b323c);
    this.addLights();
    const world = new THREE.Group();
    toUeSpace(world);
    this.scene.add(world);
    const ground = new THREE.Mesh(
      new THREE.CircleGeometry(4000, 64),
      new THREE.MeshStandardMaterial({
        color: 0x555a55,
        roughness: 1,
        side: THREE.DoubleSide,
      })
    );
    world.add(ground);

    const layers = { mesh: true, hitbox: false, meshOpacity: 1 };
    const bones = boneWorlds(chassis.bones);
    const worldOf = (name: string): THREE.Matrix4 =>
      bones[chassis.bones.findIndex((bone) => bone.name === name)];
    const place = (group: THREE.Group, bone: string): void => {
      const holder = new THREE.Group();
      holder.matrixAutoUpdate = false;
      holder.matrix.copy(worldOf(bone));
      holder.add(group);
      this.ram.add(holder);
    };
    const identity = new THREE.Matrix4();
    addModel(this.ram, chassis, identity, () => GREY, layers);
    place(this.visual.torso, 'Torso');
    for (const { bone, group } of this.visual.plates) place(group, bone);
    this.ram.scale.setScalar(SCALE);

    addModel(this.stock, chassis, identity, () => GREY, layers);
    addModel(this.stock, torso, worldOf('Torso'), () => GREY, layers);
    this.stock.position.y = STOCK_Y;
    this.stock.visible = false;
    world.add(this.ram, this.stock, this.visual.world);

    this.orbit = new OrbitControls(this.camera, this.canvas);
    this.view(150, 22);
    this.observeResize();
    this.requestRender();
  }

  /** Look from `yaw` degrees around (0 front, 90 right, 180 behind) and
   * `pitch` degrees above, `distance` cm away. */
  view(yaw: number, pitch: number, distance = 2900, height = 880): void {
    const [a, b] = [yaw, pitch].map(THREE.MathUtils.degToRad);
    this.orbit.target.set(60, height, 0);
    this.camera.position.set(
      60 + Math.cos(a) * Math.cos(b) * distance,
      height + Math.sin(b) * distance,
      Math.sin(a) * Math.cos(b) * distance
    );
    this.orbit.update();
  }

  showStock(shown: boolean): void {
    this.stock.visible = shown;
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

  /** Draw now; for scripts. Returns the ram bot's own cost. */
  drawNow(): { calls: number; triangles: number } {
    this.frame();
    const cost = { calls: 0, triangles: 0 };
    for (const group of [
      this.visual.torso,
      this.visual.world,
      ...this.visual.plates.map((plate) => plate.group),
    ]) {
      group.traverse((node) => {
        if (!(node instanceof THREE.Mesh)) return;
        const geometry = node.geometry as THREE.BufferGeometry;
        const count = geometry.index ?? geometry.getAttribute('position');
        cost.calls++;
        cost.triangles += count.count / 3;
      });
    }
    return cost;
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

  resume(): void {
    this.running = true;
    this.requestRender();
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
  const [chassis, torso] = await Promise.all([load('Chassis'), load('Torso')]);
  const preview = new Preview(element('ram-view'), chassis, torso);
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
  const stock = element<HTMLInputElement>('ram-stock');
  stock.addEventListener('change', () => preview.showStock(stock.checked));
  element('ram-hit').addEventListener('click', () => preview.hit());
  element('ram-kill').addEventListener('click', () => preview.hit(1, true));
  window.__ramPreview = preview;
}

void start();
