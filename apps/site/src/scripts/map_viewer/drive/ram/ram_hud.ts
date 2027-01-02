/** The ram layer's HUD line: Ram's time and cooldown, and the speed a hit
 * would count. No damage figure, by design. */
import type { RamSession } from '../../../movement/ram/ram_session';
import { REPULSOR_CHARGES } from '../../../movement/ram/ram_tuning';
import { speedReadout } from '../hud';
import { el } from './dom';

export class RamHud {
  private readonly node: HTMLDivElement;
  private readonly state: HTMLSpanElement;
  private readonly bar: HTMLDivElement;
  private readonly fill: HTMLDivElement;
  private readonly held: HTMLSpanElement;
  private readonly charges: HTMLSpanElement;

  constructor(container: HTMLElement) {
    this.node = el('div', 'ram-hud', container);
    this.state = el('span', 'ram-hud-state', this.node);
    this.bar = el('div', 'ram-hud-bar', this.node);
    this.fill = el('div', 'ram-hud-fill', this.bar);
    this.held = el('span', 'ram-hud-held', this.node);
    this.charges = el('span', 'ram-hud-held', this.node);
  }

  update(ram: RamSession): void {
    const { ability, tuning } = ram;
    const { isActive } = ability;
    const cooling = !isActive && ability.cooldownRemaining > 0;
    this.node.classList.toggle('is-active', isActive);
    this.state.textContent = isActive
      ? `RAM ${ability.remaining.toFixed(1)} s`
      : cooling
        ? `Ram in ${ability.cooldownRemaining.toFixed(1)} s`
        : 'Ram ready: Q';
    const share = isActive ? ability.activeLeft : 1 - ability.cooldownLeft;
    this.fill.style.width = `${100 * share}%`;
    this.held.textContent = isActive
      ? `held ${speedReadout(ram.heldSpeed)} km/h`
      : '';
    this.charges.textContent = tuning.repulsorCharges
      ? `Repulsor ${ram.charges.left} / ${REPULSOR_CHARGES}`
      : '';
  }

  dispose(): void {
    this.node.remove();
  }
}
