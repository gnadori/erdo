export const HOTSEAT_SAVE_KEY = 'erdo_hotseat_save_v1';
export const SOLO_SAVE_KEY = 'erdo_solo_save_v1';

function resolveStorage(storage) {
  if (storage) return storage;
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null;
  }
}

function saveStateToKey(key, state, extra = {}, storage = null) {
  const store = resolveStorage(storage);
  if (!store) return false;
  if (!state || state.phase === 'victory') {
    clearKey(key, store);
    return false;
  }
  if (state.phase === 'shop' && (!Array.isArray(state.units) || state.units.length === 0)) {
    return false;
  }
  try {
    store.setItem(
      key,
      JSON.stringify({
        version: 1,
        savedAt: Date.now(),
        ...extra,
        state,
      })
    );
    return true;
  } catch {
    return false;
  }
}

function loadStateFromKey(key, storage = null) {
  const store = resolveStorage(storage);
  if (!store) return null;
  try {
    const raw = store.getItem(key);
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
      difficulty: parsed.difficulty || 'normal',
      state: parsed.state,
    };
  } catch {
    return null;
  }
}

function clearKey(key, storage = null) {
  const store = resolveStorage(storage);
  if (!store) return;
  try {
    store.removeItem(key);
  } catch {
    // Ignore storage failures
  }
}

export function saveHotseatState(state, storage = null) {
  return saveStateToKey(HOTSEAT_SAVE_KEY, state, {}, storage);
}

export function loadHotseatSave(storage = null) {
  return loadStateFromKey(HOTSEAT_SAVE_KEY, storage);
}

export function clearHotseatSave(storage = null) {
  clearKey(HOTSEAT_SAVE_KEY, storage);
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

export function saveSoloState(state, difficulty = 'normal', storage = null) {
  return saveStateToKey(SOLO_SAVE_KEY, state, { difficulty }, storage);
}

export function loadSoloSave(storage = null) {
  return loadStateFromKey(SOLO_SAVE_KEY, storage);
}

export function clearSoloSave(storage = null) {
  clearKey(SOLO_SAVE_KEY, storage);
}

const DIFF_LABELS = { easy: 'Könnyű', normal: 'Közepes', hard: 'Nehéz' };

export function describeSoloSave(saved) {
  const state = saved?.state || saved;
  if (!state) return null;
  const diffLabel = DIFF_LABELS[saved?.difficulty] || 'Közepes';
  if (state.phase === 'shop') return `Toborzás — ${diffLabel} AI`;
  if (state.phase === 'deploy') return `Felállás — ${diffLabel} AI`;
  return `${state.turnNumber || 1}. kör — ${diffLabel} AI`;
}
