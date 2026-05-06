export const DEFAULT_INTRO_MESSAGES = [
  "Hey, I came across your profile on Match and thought we might be a good fit to collaborate.",
  "Hi, I found your profile through Match and it looks like we could build something interesting together.",
  "Hello, I discovered your profile on Match and felt there could be potential for us to work together.",
  "Hey, I saw your profile on Match and think we might have a good opportunity to collaborate.",
  "Hi, I came across your profile via Match and believe we could create something valuable together.",
];

const KEY = "prolifier_intro_selected";

export function getSelectedIntroIdx(): number | null {
  try {
    const v = localStorage.getItem(KEY);
    if (v === null) return null;
    const n = parseInt(v, 10);
    return n >= 0 && n < DEFAULT_INTRO_MESSAGES.length ? n : null;
  } catch { return null; }
}

export function setSelectedIntroIdx(idx: number | null): void {
  try {
    if (idx === null) localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, String(idx));
  } catch {}
}

/** Returns the user-selected message, or a random one if none selected. */
export function getDefaultIntroMessage(): string {
  const idx = getSelectedIntroIdx();
  if (idx !== null) return DEFAULT_INTRO_MESSAGES[idx];
  return DEFAULT_INTRO_MESSAGES[Math.floor(Math.random() * DEFAULT_INTRO_MESSAGES.length)];
}
