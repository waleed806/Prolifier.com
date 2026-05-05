export interface IntroPrefs {
  primary: string;
  variations: string[];
}

const KEY = "prolifier_intro_prefs";

export function getIntroPrefs(): IntroPrefs {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) return JSON.parse(raw) as IntroPrefs;
  } catch {}
  return { primary: "", variations: [] };
}

export function setIntroPrefs(prefs: IntroPrefs): void {
  localStorage.setItem(KEY, JSON.stringify(prefs));
}

/** Returns a random variation, or the primary, or "" if nothing is set. */
export function getDefaultIntroMessage(): string {
  const { primary, variations } = getIntroPrefs();
  const pool = variations.map(v => v.trim()).filter(Boolean);
  if (pool.length > 0) return pool[Math.floor(Math.random() * pool.length)];
  return primary.trim();
}
