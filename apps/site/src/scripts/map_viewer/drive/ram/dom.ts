/** Small DOM helpers of the ram layer (English only, as drive mode's HUD). */
export function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className: string,
  parent: HTMLElement,
  text = ''
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  node.className = className;
  node.textContent = text;
  parent.append(node);
  return node;
}

export function button(
  parent: HTMLElement,
  text: string,
  onClick: () => void
): HTMLButtonElement {
  const node = el(
    'button',
    'wrf-btn wrf-btn--secondary wrf-btn--sm',
    parent,
    text
  );
  node.type = 'button';
  node.addEventListener('click', () => {
    // Space would press a focused button again.
    node.blur();
    onClick();
  });
  return node;
}
