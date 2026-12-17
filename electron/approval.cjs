// Approval cards (server/approval.ts) in the Mac app: the passkey page of another site opens as a small Chrome app
// window (no tabs, no address bar), next to the Taskdesk window. Electron itself has no iCloud Keychain passkeys for
// other sites (that needs Apple's browser entitlement); Chrome has them, so the passkey sheet of macOS shows there.
// Chrome is only the nicer window here, never required: without it the page opens in the person's default browser
// (main.cjs, `platform.findChrome`), which has passkeys too, and the person closes that tab.
// When Taskdesk saw the approval, the card closes and the page asks to close that window again.

/** Whether a URL hostname names this machine (localhost / *.localhost, loopback, unspecified, or IPv4-mapped IPv6). */
function isLocalHost(hostname) {
  const h = hostname.toLowerCase().replace(/\.$/, '');
  if (h === 'localhost' || h.endsWith('.localhost')) return true;
  if (h === '0.0.0.0' || /^127(\.\d{1,3}){3}$/.test(h)) return true;
  const ip6 = h.startsWith('[') && h.endsWith(']') ? h.slice(1, -1) : h;
  return ip6 === '::1' || ip6 === '::' || ip6 === '::ffff:0:0' || /^::ffff:7f[0-9a-f]{2}:[0-9a-f]{1,4}$/.test(ip6);
}

/** The page as a clean https URL, else null (never a file:, javascript: or local address). */
function approvalUrl(raw) {
  try {
    const u = new URL(String(raw));
    if (u.protocol !== 'https:' || !u.hostname || isLocalHost(u.hostname)) return null;
    return u.href;
  } catch {
    return null;
  }
}

/** `open` arguments for a small Chrome app window on the page, right of `bounds` (the Taskdesk window) when it fits. */
function openArgs(url, bounds, screen) {
  const w = 460;
  const h = 720;
  let x = bounds ? bounds.x + bounds.width - w - 24 : 80;
  let y = bounds ? bounds.y + 64 : 80;
  if (screen) {
    x = Math.max(screen.x, Math.min(x, screen.x + screen.width - w));
    y = Math.max(screen.y, Math.min(y, screen.y + screen.height - h));
  }
  return ['-na', 'Google Chrome', '--args', `--app=${url}`, `--window-size=${w},${h}`, `--window-position=${Math.round(x)},${Math.round(y)}`];
}

/** AppleScript that closes the Chrome windows on that page (same origin and path; the query may have changed). */
function closeScript(url, { exact = false } = {}) {
  const u = new URL(url);
  // exact: only this request's windows (the whole address), for a new click on the same card.
  const prefix = exact ? u.href : `${u.origin}${u.pathname}`;
  // href percent-encodes quotes and turns backslashes into slashes, so the string is safe inside "…".
  if (/["\\]/.test(prefix)) return null;
  return `tell application "Google Chrome"
  repeat with w in (every window whose URL of active tab starts with "${prefix}")
    close w
  end repeat
end tell`;
}

/**
 * AppleScript that brings the Chrome window on this page (this request: the whole address) to the front and activates
 * Chrome; it answers "true" when there was one. Without it the window opened behind the Taskdesk window (in full
 * screen too: Chrome puts it into Taskdesk's Space), so the person saw it flash and go, and every click opened another.
 */
function frontScript(url) {
  const prefix = new URL(url).href;
  if (/["\\]/.test(prefix)) return null;
  return `tell application "Google Chrome"
  repeat with w in (every window whose URL of active tab starts with "${prefix}")
    set index of w to 1
    activate
    return true
  end repeat
  return false
end tell`;
}

/**
 * Whether Chrome's Secure DNS (its Local State JSON) keeps it from finding this page: "secure" mode sends every name to
 * the public resolver with no fallback, and a tailnet name (*.ts.net) is not in public DNS, so the window stays empty.
 */
function secureDnsBlocks(localState, url) {
  try {
    const mode = JSON.parse(localState)?.dns_over_https?.mode;
    return mode === 'secure' && /\.ts\.net$/i.test(new URL(url).hostname);
  } catch {
    return false;
  }
}

module.exports = { approvalUrl, openArgs, closeScript, frontScript, secureDnsBlocks };
