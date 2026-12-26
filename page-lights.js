// The candlelight from the panel, over a page whose payment just went out: that is where you are
// looking. As Sidecar does with its lightning bolt. The worker asks for it (payments.js), and only
// while Zap effects is on, and never in Blackout. It cannot be clicked, reads nothing, and removes itself.
(function () {
  'use strict';
  const rt = chrome.runtime;
  const connected = () => { try { return !!(rt && rt.id); } catch (_) { return false; } };
  // After an update there may be two copies, as with content.js.
  try { if (typeof window.__coasterLights === 'function' && window.__coasterLights()) return; } catch (_) {}
  window.__coasterLights = connected;

  const LIFE_MS = 4600;
  let shown = null;

  function lights() {
    if (shown || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const host = document.createElement('div');
    host.style.cssText = 'all:initial;position:fixed;inset:0;pointer-events:none;z-index:2147483647;border:0;background:transparent;';
    const root = host.attachShadow({ mode: 'closed' }); // out of the page's reach
    const style = document.createElement('style');
    style.textContent = `
      :host(:popover-open) { border: 0; padding: 0; margin: 0; background: transparent; width: 100%; height: 100%; max-width: none; max-height: none; overflow: hidden; }
      i { position: absolute; border-radius: 50%; opacity: 0; animation: glow 3s ease-out both; will-change: transform, opacity;
        background: radial-gradient(circle, rgb(var(--light) / .34) 0 52%, rgb(var(--light) / .5) 62%, transparent 70%); }
      @keyframes glow { 0% { opacity: 0; transform: scale(.6); } 25%, 60% { opacity: var(--bright); } 100% { opacity: 0; transform: translateY(var(--rise)) scale(1.15); } }`;
    root.append(style);
    const between = (a, b) => a + Math.random() * (b - a);
    const colors = ['248 140 52', '255 178 84', '248 140 52', '255 200 120'];
    const big = Math.max(1, Math.min(2.2, innerWidth / 640)); // rounds grow with the window
    for (let i = 0; i < 24; i++) {
      const light = document.createElement('i');
      const size = between(40, 130) * big;
      light.style.cssText = `left:${((i * 37) % 100) + between(-6, 6)}%;top:${between(25, 95)}%;width:${size}px;height:${size}px;margin:${-size / 2}px;`
        + `--light:${colors[i % colors.length]};--bright:${between(.35, .9)};--rise:${-between(60, 220) * big}px;animation-delay:${between(0, 900)}ms;animation-duration:${between(2600, 3600)}ms;`;
      root.append(light);
    }
    shown = host;
    (document.body || document.documentElement).append(host);
    // Above the page's own payment window, which is often in the top layer.
    try { host.setAttribute('popover', 'manual'); host.showPopover(); } catch (_) { /* the z-index stands */ }
    setTimeout(() => { host.remove(); shown = null; }, LIFE_MS);
  }

  rt.onMessage.addListener((msg) => {
    if (msg && msg.type === 'COASTER_EVENT' && msg.event === 'lights') {
      try { lights(); } catch (_) { /* only decoration */ }
    }
  });
})();
