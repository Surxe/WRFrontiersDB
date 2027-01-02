/** The cinematic's frame on the page: the letterbox, and the buttons that
 * show while the mouse moves, while paused and at the end. */
import { button, el } from '../dom';

const SHOWN_MS = 1800;

export interface ControlActions {
  togglePause(): void;
  restart(): void;
  leave(): void;
}

export class CinematicControls {
  private readonly node: HTMLDivElement;
  private readonly pause: HTMLButtonElement;
  private readonly warning: HTMLParagraphElement;
  private readonly abort = new AbortController();
  private hideAt: number | undefined;

  constructor(container: HTMLElement, actions: ControlActions) {
    this.node = el('div', 'ram-cinematic', container);
    el('div', 'ram-letterbox', this.node);
    el('div', 'ram-letterbox is-bottom', this.node);
    this.warning = el('p', 'ram-cinematic-warning', this.node);
    this.warning.hidden = true;
    const bar = el('div', 'ram-cinematic-bar', this.node);
    this.pause = button(bar, 'Pause (Space)', actions.togglePause);
    button(bar, 'Restart (X)', actions.restart);
    button(bar, 'Back to driving (P)', actions.leave);
    container.addEventListener('mousemove', () => this.peek(), {
      signal: this.abort.signal,
    });
  }

  /** The buttons stay while paused or at the end. */
  show(paused: boolean, ended: boolean): void {
    this.pause.hidden = ended;
    this.pause.textContent = paused ? 'Play (Space)' : 'Pause (Space)';
    this.node.classList.toggle('is-held', paused || ended);
  }

  warn(text: string): void {
    this.warning.hidden = false;
    this.warning.textContent = text;
  }

  private peek(): void {
    this.node.classList.add('is-peeked');
    window.clearTimeout(this.hideAt);
    this.hideAt = window.setTimeout(
      () => this.node.classList.remove('is-peeked'),
      SHOWN_MS
    );
  }

  dispose(): void {
    window.clearTimeout(this.hideAt);
    this.abort.abort();
    this.node.remove();
  }
}
