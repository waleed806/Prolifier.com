/**
 * Stable per-device identity stored in localStorage.
 *
 * localStorage is shared across all tabs on the same origin, so multiple tabs
 * on the same device return the same ID. It persists across sessions (unlike
 * sessionStorage). Different physical devices have different localStorage, so
 * they receive different IDs automatically.
 *
 * This replaces the previous server-side UA+IP fingerprint which was unstable
 * across IP changes (DHCP reassignment, mobile network switches, VPN).
 */
export function getOrCreateDeviceId(): string {
  try {
    let id = localStorage.getItem("prolifier_device_id");
    if (!id) {
      id = crypto.randomUUID();
      localStorage.setItem("prolifier_device_id", id);
    }
    return id;
  } catch {
    // localStorage blocked (strict privacy mode) — return a session-scoped fallback
    // that is at least stable for the lifetime of this tab.
    const key = "__prolifier_device_id_fallback__";
    if (!(globalThis as any)[key]) {
      (globalThis as any)[key] = crypto.randomUUID();
    }
    return (globalThis as any)[key];
  }
}
