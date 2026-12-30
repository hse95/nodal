/**
 * connect.html: where a person allows Claude to work in the Nodal of this browser. The relay sends people here with the
 * request behind the #. Allowing creates this browser's secret, hands it to the relay and goes back to Claude.
 */
import { newSecret, readLink, relay, writeLink } from './ai/relay';

const main = document.getElementById('main')!, request = Object.fromEntries(new URLSearchParams(location.hash.slice(1)));
const add = <K extends keyof HTMLElementTagNameMap>(tag: K, text = '', cls = '', to: HTMLElement = main) => { const e = document.createElement(tag); e.textContent = text; if (cls) e.className = cls; to.append(e); return e; };
/** Named after the address that will receive the permission, not after what the request says about itself. */
function asker(): string | null {
  try { const u = new URL(request.redirect_uri); return u.protocol === 'https:' && ['claude.ai', 'claude.com'].includes(u.hostname) ? 'Claude' : u.protocol === 'https:' && u.hostname === 'chatgpt.com' ? 'ChatGPT' : u.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(u.hostname) ? 'An app on this computer' : null; } catch { return null; }
}
const who = asker(), logo = add('img'); logo.src = './icon-192.png'; logo.width = logo.height = 48; logo.alt = 'Nodal';
if (window.top !== window) { add('h1', 'Open this page in its own tab.'); }
else if (!who || !relay()) { add('h1', 'Nothing to allow here'); add('p', 'To connect Claude, open Nodal and choose Connect to Claude in the AI Assistant.'); }
else {
  add('h1', `Let ${who === 'An app on this computer' ? 'an app on this computer' : who} work in Nodal?`);
  add('p', `While Nodal is open in this browser, ${who === 'An app on this computer' ? 'the app' : who} can:`);
  const ul = add('ul'); for (const t of ['read the model on the canvas and its results', 'add, change and delete components', 'solve the model']) add('li', t, '', ul);
  add('p', 'You see every change as it happens and can undo it. Pause or disconnect at any time in the AI Assistant panel.');
  add('p', 'The instructions and results pass through a relay run for Nodal at Cloudflare, which stores no models. Do not use it for confidential work.', 'muted');
  add('p', `The permission goes to ${new URL(request.redirect_uri).hostname}.`, 'muted');
  if (who === 'An app on this computer') add('p', 'Allow this only if you have just started it yourself, for example from Claude Code.', 'muted');
  // A phone puts the Nodal page to sleep as soon as another app is in front, so Claude could not reach it.
  if (matchMedia('(pointer: coarse)').matches && Math.min(screen.width, screen.height) < 600) add('p', 'You are on a phone. Claude can work in Nodal only while Nodal stays open, so do this in the browser of a computer.', 'warn');
  const more = add('p', '', 'muted'); for (const [text, href] of [['How it works', './connector.html'], ['Privacy', './privacy.html'], ['Open Nodal', './']]) { const a = add('a', text, '', more); a.href = href; a.target = '_blank'; a.rel = 'noopener'; }
  const row = add('div', '', 'row'), yes = add('button', 'Allow', 'primary', row), no = add('button', 'Cancel', '', row), error = add('p'); error.id = 'error'; error.setAttribute('role', 'alert');
  const answer = async (allow: boolean) => {
    yes.disabled = no.disabled = true; error.textContent = '';
    try {
      const link = readLink() ?? { secret: newSecret(), on: false };
      if (allow) writeLink(link);                          // first, so that a browser without storage fails here and not later
      const r = await fetch(relay() + '/approve', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ request, allow, secret: allow ? link.secret : undefined }) }), b = await r.json();
      if (!r.ok || typeof b.go !== 'string') throw new Error(b.error || 'The relay did not answer.');
      if (allow) writeLink({ ...link, on: true });
      location.replace(b.go);
    } catch (e) { error.textContent = `That did not work. ${e instanceof Error ? e.message : ''} Try again in a moment.`; yes.disabled = no.disabled = false; }
  };
  yes.onclick = () => void answer(true); no.onclick = () => void answer(false);
}
