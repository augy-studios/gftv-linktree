// What is liquid glass here: the header, the toast and the dialogs. The cards
// and link buttons are content, so they stay plain. js/glass-page.js draws it.

import { startGlass } from './glass-page.js';

startGlass({
  lens: ['.site-header', '.toast', '.modal'],
  // The home hero has a 3D scene with floating shapes of its own.
  shapes: !document.getElementById('heroScene'),
});
