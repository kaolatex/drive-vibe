import './style.css';

// Prevent iOS Safari / mobile pinch-zoom and double-tap zoom globally before route split
const preventZoom = (event: Event): void => {
  event.preventDefault();
};
document.addEventListener('gesturestart', preventZoom, { passive: false });
document.addEventListener('dblclick', preventZoom, { passive: false });

/**
 * Early URL Query Router (Zero-Three.js Smartphone Controller Boot):
 * Detects `?mode=controller&room=XXXX` before importing Three.js, WebGL, or 3D map assets
 * so mobile phones boot into the wireless cockpit instantly and conserve battery.
 */
const query = new URLSearchParams(window.location.search);

function showBootError(message: string): void {
  const root = document.getElementById('app');
  if (!root) return;
  root.innerHTML = '';
  const box = document.createElement('div');
  box.style.cssText =
    'position:fixed;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:14px;background:#0d0f12;color:#f5f7fa;font-family:sans-serif;text-align:center;padding:24px;';
  const title = document.createElement('p');
  title.textContent = message;
  title.style.cssText = 'margin:0;font-size:16px;opacity:0.9;';
  const btn = document.createElement('button');
  btn.textContent = 'RELOAD';
  btn.style.cssText =
    'padding:10px 22px;border:1px solid #d926ff;background:rgba(217,38,255,0.2);color:#fff;font-size:14px;cursor:pointer;';
  btn.addEventListener('click', () => window.location.reload());
  box.append(title, btn);
  root.appendChild(box);
}

if (query.get('mode') === 'controller') {
  const room = query.get('room') ?? '';
  void import('./ui/PhoneControllerView')
    .then(({ mountPhoneControllerView }) => {
      mountPhoneControllerView(room);
    })
    .catch(() => showBootError('Failed to load Phone Controller. Please check connection and reload.'));
} else {
  void import('./app/bootGame')
    .then(({ bootGame }) => {
      bootGame();
    })
    .catch(() => showBootError('Failed to load Drive Vibe. Please check connection and reload.'));
}
