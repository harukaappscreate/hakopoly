// Safe localStorage persistence for game high scores & small settings.

export function loadSave(gameId, fallback = {}) {
  try {
    const raw = globalThis.localStorage?.getItem(`hakopoly:${gameId}`);
    if (!raw) return { ...fallback };
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? { ...fallback, ...parsed } : { ...fallback };
  } catch {
    return { ...fallback };
  }
}

export function writeSave(gameId, data) {
  try {
    globalThis.localStorage?.setItem(`hakopoly:${gameId}`, JSON.stringify(data));
    return true;
  } catch {
    return false;
  }
}
