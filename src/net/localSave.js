export const HOTSEAT_SAVE_KEY = 'erdo_hotseat_save_v1';

function resolveStorage(storage) {
  if (storage) return storage;
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null;
  }
}

export function saveHotseatState(state, storage = null) {
  const store = resolveStorage(storage);
  if (!store) return false;
  if (!state || state.phase === 'victory') {
    clearHotseatSave(store);
    return false;
  }
  if (state.phase === 'shop' && (!Array.isArray(state.units) || state.units.length === 0)) {
    return false;
  }
  try {
    store.setItem(
      HOTSEAT_SAVE_KEY,
      JSON.stringify({
        version: 1,
        savedAt: Date.now(),
        state,
      })
    );
    return true;
  } catch {
    return false;
  }
}

export function loadHotseatSave(storage = null) {
  const store = resolveStorage(storage);
  if (!store) return null;
  try {
    const raw = store.getItem(HOTSEAT_SAVE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (
      parsed?.version !== 1 ||
      !parsed?.state?.map?.tiles ||
      !Array.isArray(parsed?.state?.units)
    ) {
      return null;
    }
    return {
      savedAt: parsed.savedAt || Date.now(),
      state: parsed.state,
    };
  } catch {
    return null;
  }
}

export function clearHotseatSave(storage = null) {
  const store = resolveStorage(storage);
  if (!store) return;
  try {
    store.removeItem(HOTSEAT_SAVE_KEY);
  } catch {
    // Ignore storage failures
  }
}

export function describeHotseatSave(saved) {
  const state = saved?.state || saved;
  if (!state) return null;
  const teamLabel = state.activeTeam === 'blue' ? 'Kék' : 'Piros';
  if (state.phase === 'shop') return `Toborzás — ${teamLabel}`;
  if (state.phase === 'deploy') return `Felállás — ${teamLabel}`;
  if (state.phase === 'handoff') {
    if (state.nextPhaseAfterHandoff === 'shop') return `Toborzás — ${teamLabel}`;
    return `${state.turnNumber || 1}. kör — ${teamLabel}`;
  }
  return `${state.turnNumber || 1}. kör — ${teamLabel}`;
}
