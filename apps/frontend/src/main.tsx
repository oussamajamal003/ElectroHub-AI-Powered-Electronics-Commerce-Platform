// Mount the application as part of the entry module so direct route loads are
// available before the browser finishes any optional session preloading.
import './render';
import { preloadSessionRestore } from './features/auth/sessionRestore';

// Start session preloading in a microtask after the initial render call,
// preserving mount timing while avoiding a mixed static/dynamic import warning.
queueMicrotask(() => {
  // Each scope starts its own restore only for its own identity hint; neither authorizes anything.
  preloadSessionRestore('customer');
  if (window.location.pathname.startsWith('/admin')) preloadSessionRestore('admin');
});
