/**
 * The ram bot prototype's sliders, over the canvas's right side: they write
 * the live tuning, and the browser keeps them (localStorage), per chassis.
 * Every number is invented. Locked while recording.
 */
import type { RamTuning } from '../../../movement/ram/ram_tuning';
import { button, el } from './dom';

type NumberKey = {
  [K in keyof RamTuning]: RamTuning[K] extends number ? K : never;
}[keyof RamTuning];

interface Slider {
  key: NumberKey;
  label: string;
  min: number;
  max: number;
  step: number;
}

const SLIDERS: readonly Slider[] = [
  { key: 'activeSeconds', label: 'Active, s', min: 1, max: 30, step: 0.5 },
  { key: 'cooldownSeconds', label: 'Cooldown, s', min: 0, max: 60, step: 1 },
  { key: 'speedCap', label: 'Speed cap, x', min: 1, max: 3, step: 0.05 },
  { key: 'weight', label: 'Weight', min: 20, max: 120, step: 1 },
  { key: 'damageScale', label: 'Damage scale', min: 1, max: 100, step: 1 },
  { key: 'damageExponent', label: 'Speed power', min: 0.5, max: 4, step: 0.05 },
  { key: 'dummyHp', label: 'Dummy HP', min: 10, max: 1000, step: 10 },
  { key: 'keepOnKill', label: 'Kept on kill', min: 0, max: 1, step: 0.01 },
  { key: 'keepOnHit', label: 'Kept on hit', min: 0, max: 1, step: 0.01 },
  { key: 'holdSeconds', label: 'Hold, s', min: 0, max: 3, step: 0.05 },
  { key: 'wallRefund', label: 'Wall refund', min: 0, max: 1, step: 0.05 },
  {
    key: 'overSpeedBraking',
    label: 'Braking over cap, x',
    min: 0,
    max: 2,
    step: 0.05,
  },
  {
    key: 'contactRadius',
    label: 'Contact radius, cm',
    min: 300,
    max: 1500,
    step: 10,
  },
  {
    key: 'repulsorRecharge',
    label: 'Repulsor recharge, s',
    min: 1,
    max: 30,
    step: 0.5,
  },
];

const KEYS =
  'Q Ram, E Repulsor (pushes away from the crosshair: look back to go forwards), X reset dummies, C record, P play the last run';

export interface PanelActions {
  resetDummies(): void;
  playLast(): void;
  playDemo(): void;
  loadFile(file: File): void;
}

const storageKey = (chassisId: string): string => `wrf-ram-tuning:${chassisId}`;

/** The defaults with what the browser kept over them. */
export function storedTuning(
  chassisId: string,
  defaults: RamTuning
): RamTuning {
  const tuning = { ...defaults };
  try {
    const kept = JSON.parse(
      localStorage.getItem(storageKey(chassisId)) ?? '{}'
    ) as Partial<RamTuning>;
    for (const { key } of SLIDERS)
      if (Number.isFinite(kept[key])) tuning[key] = kept[key]!;
    if (typeof kept.repulsorCharges === 'boolean')
      tuning.repulsorCharges = kept.repulsorCharges;
  } catch (err) {
    console.warn('[ram] stored tuning unreadable, using the defaults:', err);
  }
  return tuning;
}

export class TuningPanel {
  private readonly node: HTMLDetailsElement;
  private readonly fields: HTMLFieldSetElement;
  private readonly message: HTMLParagraphElement;
  private readonly refresh: (() => void)[] = [];

  constructor(
    container: HTMLElement,
    private readonly chassisId: string,
    private readonly tuning: RamTuning,
    private readonly defaults: RamTuning,
    actions: PanelActions
  ) {
    this.node = el('details', 'ram-panel', container);
    this.node.open = true;
    el('summary', '', this.node, 'Ram prototype (invented numbers)');
    this.fields = el('fieldset', 'ram-panel-fields', this.node);
    for (const slider of SLIDERS) this.addSlider(slider);
    this.addChargesToggle();
    const tools = el('div', 'ram-panel-buttons', this.fields);
    button(tools, 'Reset', () => this.reset());
    const runs = el('div', 'ram-panel-buttons', this.node);
    button(runs, 'Copy as JSON', () => void this.copy());
    button(runs, 'Reset dummies', actions.resetDummies);
    button(runs, 'Play last run', actions.playLast);
    button(runs, 'Play demo', actions.playDemo);
    const file = el('input', '', this.node);
    file.type = 'file';
    file.accept = '.json,application/json';
    file.hidden = true;
    file.addEventListener('change', () => {
      const [picked] = file.files ?? [];
      file.value = '';
      if (picked) actions.loadFile(picked);
    });
    button(runs, 'Load run...', () => file.click());
    this.message = el('p', 'ram-panel-message', this.node);
    this.message.setAttribute('role', 'status');
    el('p', 'ram-panel-keys', this.node, KEYS);
  }

  /** The sliders are fixed while a run is recorded. */
  lock(on: boolean): void {
    this.fields.disabled = on;
  }

  say(text: string): void {
    this.message.textContent = text;
  }

  private addSlider({ key, label, min, max, step }: Slider): void {
    const row = el('label', 'ram-panel-row', this.fields);
    el('span', '', row, label);
    const range = el('input', '', row);
    Object.assign(range, {
      type: 'range',
      min: String(min),
      max: String(max),
      step: String(step),
    });
    const value = el('output', '', row);
    const show = (): void => {
      range.value = String(this.tuning[key]);
      value.textContent = String(+this.tuning[key].toFixed(2));
    };
    range.addEventListener('input', () => {
      this.tuning[key] = Number(range.value);
      value.textContent = range.value;
      this.store();
    });
    this.refresh.push(show);
    show();
  }

  private addChargesToggle(): void {
    const row = el('label', 'ram-panel-row', this.fields);
    el('span', '', row, 'Repulsor: 3 charges');
    const box = el('input', '', row);
    box.type = 'checkbox';
    const show = (): void => {
      box.checked = this.tuning.repulsorCharges;
    };
    box.addEventListener('change', () => {
      this.tuning.repulsorCharges = box.checked;
      this.store();
    });
    this.refresh.push(show);
    show();
  }

  private store(): void {
    localStorage.setItem(
      storageKey(this.chassisId),
      JSON.stringify(this.tuning)
    );
  }

  private reset(): void {
    Object.assign(this.tuning, this.defaults);
    localStorage.removeItem(storageKey(this.chassisId));
    for (const show of this.refresh) show();
    this.say('Back to the starting numbers.');
  }

  private async copy(): Promise<void> {
    try {
      await navigator.clipboard.writeText(JSON.stringify(this.tuning, null, 2));
      this.say('Copied.');
    } catch (err) {
      this.say(`Not copied: ${err instanceof Error ? err.message : err}`);
    }
  }

  dispose(): void {
    this.node.remove();
  }
}
