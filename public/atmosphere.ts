import { byId, getStored, putStored } from './ui.ts';

export function createAtmosphere() {
  const backdrop = byId('atmosphere');
  const toggle = byId('toggle-atmosphere');
  if (!backdrop || !toggle) return;

  const preference = 'salesroom.backgroundEffects';
  let enabled = getStored(localStorage, preference, true);

  const update = () => {
    backdrop.hidden = !enabled;
    document.body.dataset.atmosphere = enabled ? 'on' : 'off';
    toggle.setAttribute('aria-pressed', String(enabled));
    toggle.title = enabled ? 'Turn off background effects' : 'Turn on background effects';
  };

  toggle.addEventListener('click', () => {
    enabled = !enabled;
    putStored(localStorage, preference, enabled);
    update();
  });
  update();
}
