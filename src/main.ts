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
