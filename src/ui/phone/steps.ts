/** How a web page gets onto the Home Screen, for the browser in use. */
export interface Steps { where: string; steps: string[] }
/** The steps for a browser, from its user agent. Steps for iOS 27 from Apple's guide, for iOS 26 as seen in
    its simulator, December 2026. */
export function installSteps(ua: string, touchMac = false): Steps {
  const ios = /iPhone|iPod|iPad/.test(ua) || touchMac, last = ['Tap Add to Home Screen', 'Leave Open as Web App on, and tap Add'];
  // Links opened inside another app (LinkedIn, Instagram, …) have no way to the Home Screen.
  if (/LinkedInApp|FBAN|FBAV|Instagram|Twitter|Line\/|MicroMessenger|GSA\//.test(ua)) return { where: 'This page is open inside another app', steps: [ios ? 'Open the menu of this app and choose Open in Safari' : 'Open the menu of this app and choose Open in browser', 'Then come back here, to More'] };
  if (ios) {
    if (/CriOS|FxiOS|EdgiOS/.test(ua)) return { where: /CriOS/.test(ua) ? 'In Chrome' : /FxiOS/.test(ua) ? 'In Firefox' : 'In Edge', steps: ['Tap the Share button', ...last] };
    const v = Number(/Version\/(\d+)/.exec(ua)?.[1] ?? 0);
    if (v >= 27) return { where: 'In Safari', steps: ['Tap the menu button (three lines) beside the address, then Share', 'Tap View More', ...last] };
    if (v === 26) return { where: 'In Safari', steps: ['Tap ••• beside the address, then Share', 'Tap View More', ...last] };
    return { where: 'In Safari', steps: ['Tap the Share button (a square with an arrow)', 'Scroll down the list', ...last] };
  }
  return { where: 'In your browser', steps: ['Open the browser menu', 'Tap Install app, or Add to Home screen'] };
}
