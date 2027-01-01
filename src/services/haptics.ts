/** Subtle vibration feedback on Android/supported browsers (no-op elsewhere). */
export function triggerHaptic(pattern: 'tap' | 'heavy' | 'uno' | 'catch'): void {
  if (typeof navigator === 'undefined' || typeof navigator.vibrate !== 'function') return;
  try {
    switch (pattern) {
      case 'tap':
        navigator.vibrate(14);
        break;
      case 'heavy':
        navigator.vibrate([22, 30, 36]);
        break;
      case 'uno':
        navigator.vibrate([20, 25, 20, 25, 40]);
        break;
      case 'catch':
        navigator.vibrate([35, 30, 35]);
        break;
    }
  } catch {
    // ignore permission/platform restrictions
  }
}
