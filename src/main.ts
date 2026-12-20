import './style.css';

/**
 * Early URL Query Router (Zero-Three.js Smartphone Controller Boot):
 * Detects `?mode=controller&room=XXXX` before importing Three.js, WebGL, or 3D map assets
 * so mobile phones boot into the wireless cockpit instantly and conserve battery.
 */
const query = new URLSearchParams(window.location.search);

if (query.get('mode') === 'controller') {
  const room = query.get('room') ?? '';
  void import('./ui/PhoneControllerView').then(({ mountPhoneControllerView }) => {
    mountPhoneControllerView(room);
  });
} else {
  void import('./app/bootGame').then(({ bootGame }) => {
    bootGame();
  });
}
