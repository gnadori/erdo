import {
  AI_DIFFICULTIES,
  chooseNextAiAction,
  createAiMemory,
  createAiTurnContext,
  runAiSetup,
} from './ai/bot.js';
import { isValidDeployTile } from './data/maps.js';
import { TERRAIN } from './data/terrain.js';
import { ROSTER, STARTING_BUDGET } from './data/units.js';
import { calculateHitChance, getPuffballTiles } from './engine/combat.js';
import { canUnitSeeTile, computeTeamVisibility } from './engine/los.js';
import { computeReachableTiles, isOwnFlagBlockingTile } from './engine/pathfinding.js';
import {
  applyAction,
  createBattleStateFromSetups,
  createInitialState,
  createTeamSetupState,
} from './engine/state.js';
import { attackSide, chebyshevDist, dirFromDelta, getOtherTeam, getTrapAt, getUnitAt, inBounds, tileKey, turnCost } from './engine/types.js';
import { filterEventsForViewer } from './engine/visibilityFilter.js';
import {
  clearHotseatSave,
  clearSoloSave,
  describeHotseatSave,
  describeSoloSave,
  loadHotseatSave,
  loadSoloSave,
  saveHotseatState,
  saveSoloState,
} from './net/localSave.js';
import { OnlineRoomClient } from './net/onlineRoom.js';
import { SoundManager } from './render/audio.js';
import { EffectsManager } from './render/effects.js';
import { gridToScreen, screenToGrid } from './render/iso.js';
import { drawFacingWedge, preloadSprites, drawUnitSprite } from './render/sprites.js';
import {
  drawBushProp,
  drawCtfDeliveryProp,
  drawFlagProp,
  drawGroundTile,
  drawKothPointProp,
  drawRockProp,
  drawTileHighlight,
  drawTrapProp,
  drawTreeProp,
} from './render/terrainArt.js';
import { TacticalUI } from './render/ui.js';

const canvas = document.getElementById('game-canvas');
const ctx = canvas.getContext('2d');

let state = createInitialState('tolgyes');
let actionMode = 'move';
let hoverTile = null;
let lastMouseCss = { x: 0, y: 0 };
let localSelectedUnitId = null;
let aiMemory = createAiMemory();
let aiRunToken = 0;

const session = {
  mode: 'lobby', // 'lobby' | 'solo' | 'hotseat' | 'online'
  aiDifficulty: 'normal',
  aiThinking: false,
  localTeam: null,
  roomCode: null,
  roomStatus: null,
  opponentOnline: false,
  setupSubmitted: false,
  isSyncing: false,
  lastAppliedSeq: 0,
  launchingBattle: false,
  roomConfig: {
    mapId: 'tolgyes',
    modeId: 'elimination',
    startingBudget: STARTING_BUDGET,
    allowOpportunityFire: true,
  },
};

const cam = {
  x: 0,
  y: 120,
  zoom: 1.0,
};

const keysHeld = new Set();
let isDragging = false;
let dragMoved = false;
let dragStart = { x: 0, y: 0 };
let camStart = { x: 0, y: 0 };

const effects = new EffectsManager();
const sound = new SoundManager();

const onlineClient = new OnlineRoomClient({
  onRoomUpdate(room) {
    handleRoomUpdate(room);
  },
  onConnectionChange(connected) {
    if (session.mode === 'online' && !connected) {
      ui.showToast('Kapcsolat megszakadt a szerverrel — újracsatlakozás...');
    }
  },
  onError(msg) {
    ui.showToast(msg);
  },
});

const ui = new TacticalUI({
  onSelectUnit(unitId) {
    if (effects.isAnimating()) return;
    if (dispatch({ type: 'SELECT_UNIT', unitId })) {
      playUnitSelectVoice(unitId);
    }
    actionMode = 'move';
    centerOnUnit(unitId);
  },
  onSetMode(mode) {
    if (effects.isAnimating() || !isMyTurn()) return;
    actionMode = mode;
    refreshUI();
  },
  onReload() {
    if (effects.isAnimating() || !isMyTurn()) return;
    const sel = getSelectedUnit();
    if (!sel) return;
    dispatch({ type: 'RELOAD', unitId: sel.id });
    actionMode = 'move';
  },
  onToggleSprint() {
    if (effects.isAnimating() || !isMyTurn()) return;
    const sel = getSelectedUnit();
    if (sel) dispatch({ type: 'TOGGLE_SPRINT', unitId: sel.id });
  },
  onToggleSneak() {
    if (effects.isAnimating() || !isMyTurn()) return;
    const sel = getSelectedUnit();
    if (sel) dispatch({ type: 'TOGGLE_SNEAK', unitId: sel.id });
  },
  onEndTurn() {
    if (effects.isAnimating() || !isMyTurn()) return;
    actionMode = 'move';
    dispatch({ type: 'END_TURN' });
  },
  onStartTurn() {
    dispatch({ type: 'START_TURN' });
    actionMode = 'move';
    if (state.phase === 'deploy') {
      centerOnDeployZone(getViewTeam());
    } else if (state.phase === 'playing') {
      centerOnUnit(getSelectedUnit()?.id);
    }
  },
  async onRestart() {
    aiRunToken++;
    session.aiThinking = false;
    if (session.mode === 'online') {
      if (session.localTeam !== 'red') {
        ui.showToast('Csak a házigazda indíthat új meccset.');
        return;
      }
      actionMode = 'move';
      try {
        await onlineClient.requestRematch(session.roomConfig);
      } catch (err) {
        ui.showToast(err.message);
      }
      return;
    }
    if (session.mode === 'solo') {
      clearSoloSave();
      aiMemory = createAiMemory();
    }
    actionMode = 'move';
    dispatch({ type: 'RESTART', skipHandoff: session.mode === 'solo' });
  },
  onCenter() {
    if (state.phase === 'deploy') {
      centerOnDeployZone(getViewTeam());
    } else {
      centerOnUnit(getSelectedUnit()?.id);
    }
  },
  onBuyUnit(classId) {
    dispatch({ type: 'BUY_UNIT', classId });
  },
  onConfigureMatch(cfg) {
    dispatch({ type: 'CONFIGURE_MATCH', ...cfg });
  },
  onToggleOverwatch() {
    if (effects.isAnimating() || !isMyTurn()) return;
    const sel = getSelectedUnit();
    if (sel) dispatch({ type: 'TOGGLE_OVERWATCH', unitId: sel.id });
  },
  onRemoveBoughtUnit(unitId) {
    dispatch({ type: 'REMOVE_BOUGHT_UNIT', unitId });
  },
  onPresetSquad() {
    dispatch({ type: 'APPLY_PRESET_SQUAD' });
  },
  onQuickBattle() {
    actionMode = 'move';
    dispatch({ type: 'SKIP_TO_QUICK_BATTLE', skipHandoff: session.mode === 'solo' });
    centerOnUnit(getSelectedUnit()?.id);
  },
  onFinishShop() {
    if (dispatch({ type: 'FINISH_SHOP' })) {
      centerOnDeployZone(getViewTeam());
    }
  },
  onSelectDeployUnit(unitId) {
    if (dispatch({ type: 'SELECT_DEPLOY_UNIT', unitId })) {
      playUnitSelectVoice(unitId);
    }
  },
  onToggleMute() {
    const muted = sound.toggleMute();
    ui.setMuted(muted);
  },
  onAutoDeploy() {
    dispatch({ type: 'AUTO_DEPLOY' });
  },
  onFinishDeploy() {
    dispatch({ type: 'FINISH_DEPLOY' });
  },
  onSelectAiDifficulty(diffId) {
    if (!AI_DIFFICULTIES[diffId]) return;
    session.aiDifficulty = diffId;
    ui.showLobby('', '', getLobbyResumeInfo());
  },
  async onResumeSolo() {
    const saved = loadSoloSave();
    if (!saved) {
      ui.showToast('Nem található mentett egyjátékos meccs.');
      return;
    }
    aiRunToken++;
    session.aiThinking = false;
    if (session.mode === 'online') {
      await onlineClient.leaveRoom();
    }
    session.mode = 'solo';
    session.aiDifficulty = saved.difficulty || session.aiDifficulty || 'normal';
    session.localTeam = 'red';
    session.roomCode = null;
    session.roomStatus = null;
    session.opponentOnline = false;
    session.setupSubmitted = false;
    session.isSyncing = false;
    session.lastAppliedSeq = 0;
    session.launchingBattle = false;
    aiMemory = createAiMemory();
    localSelectedUnitId = null;
    state = saved.state;
    actionMode = 'move';
    syncLocalSelection();
    ui.hideLobby();
    ui.hideWaitingRoom();
    if (state.phase === 'deploy') {
      centerOnDeployZone('red');
    } else if (state.phase === 'playing') {
      centerOnUnit(getSelectedUnit()?.id);
    }
    refreshUI();
    ui.showToast('Mentett egyjátékos meccs betöltve!');
    if (state.phase === 'playing' && state.activeTeam === 'blue') {
      runAiTurnLoop();
    }
  },
  async onPlaySolo() {
    aiRunToken++;
    session.aiThinking = false;
    clearSoloSave();
    if (session.mode === 'online') {
      await onlineClient.leaveRoom();
    }
    session.mode = 'solo';
    session.localTeam = 'red';
    session.roomCode = null;
    session.roomStatus = null;
    session.opponentOnline = false;
    session.setupSubmitted = false;
    session.isSyncing = false;
    session.lastAppliedSeq = 0;
    session.launchingBattle = false;
    aiMemory = createAiMemory();
    localSelectedUnitId = null;
    state = createInitialState('tolgyes', { skipHandoff: true });
    actionMode = 'move';
    ui.hideLobby();
    ui.hideWaitingRoom();
    refreshUI();
  },
  async onResumeHotseat() {
    const saved = loadHotseatSave();
    if (!saved) {
      ui.showToast('Nem található mentett helyi meccs.');
      return;
    }
    if (session.mode === 'online') {
      await onlineClient.leaveRoom();
    }
    session.mode = 'hotseat';
    session.localTeam = null;
    session.roomCode = null;
    session.roomStatus = null;
    session.opponentOnline = false;
    session.setupSubmitted = false;
    session.isSyncing = false;
    session.lastAppliedSeq = 0;
    session.launchingBattle = false;
    localSelectedUnitId = null;
    state = saved.state;
    actionMode = 'move';
    ui.hideLobby();
    ui.hideWaitingRoom();
    if (state.phase === 'deploy') {
      centerOnDeployZone(state.activeTeam);
    } else if (state.phase === 'playing') {
      centerOnUnit(state.selectedUnitId);
    }
    refreshUI();
    ui.showToast('Mentett helyi meccs betöltve!');
  },
  async onPlayHotseat() {
    clearHotseatSave();
    if (session.mode === 'online') {
      await onlineClient.leaveRoom();
    }
    session.mode = 'hotseat';
    session.localTeam = null;
    session.roomCode = null;
    session.roomStatus = null;
    session.opponentOnline = false;
    session.setupSubmitted = false;
    session.isSyncing = false;
    session.lastAppliedSeq = 0;
    session.launchingBattle = false;
    localSelectedUnitId = null;
    state = createInitialState('tolgyes');
    actionMode = 'move';
    ui.hideLobby();
    ui.hideWaitingRoom();
    refreshUI();
  },
  async onResumeRoom() {
    const saved = onlineClient.getSavedSession();
    if (!saved?.roomCode) {
      ui.showToast('Nem található mentett online szoba.');
      return;
    }
    await joinOnlineRoom(saved.roomCode);
  },
  async onCreateRoom() {
    ui.setLobbyBusy(true);
    try {
      const res = await onlineClient.createRoom(session.roomConfig);
      session.mode = 'online';
      session.localTeam = res.team;
      session.roomCode = res.roomCode;
      session.roomStatus = 'waiting';
      session.setupSubmitted = false;
      session.isSyncing = false;
      session.lastAppliedSeq = 0;
      session.launchingBattle = false;
      localSelectedUnitId = null;
      ui.hideLobby();
      ui.showToast(`Szoba létrehozva: ${res.roomCode}`);
    } catch (err) {
      ui.setLobbyBusy(false, err.message);
    }
  },
  async onJoinRoom(rawCode) {
    await joinOnlineRoom(rawCode);
  },
  async onLeaveRoom() {
    await leaveOnlineToLobby();
  },
  async onGoLobby() {
    await leaveOnlineToLobby();
  },
  async onCopyInvite() {
    if (!session.roomCode) return;
    const url = `${window.location.origin}${window.location.pathname}?room=${session.roomCode}`;
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(url);
        ui.showToast(`Meghívó link másolva! (${session.roomCode})`);
        return;
      }
    } catch {
      // Fallback below
    }
    ui.showToast(`Szobakód: ${session.roomCode} — ${url}`);
  },
  async onUpdateRoomConfig(nextConfig) {
    if (session.mode !== 'online' || session.localTeam !== 'red') return;
    session.roomConfig = nextConfig;
    try {
      await onlineClient.updateConfig(nextConfig);
    } catch (err) {
      ui.showToast(err.message);
    }
  },
  async onRoomStartSetup() {
    if (session.mode !== 'online' || session.localTeam !== 'red') return;
    try {
      await onlineClient.startSetup(session.roomConfig);
    } catch (err) {
      ui.showToast(err.message);
    }
  },
  async onRoomStartQuick() {
    if (session.mode !== 'online' || session.localTeam !== 'red') return;
    try {
      const quick = createInitialState(session.roomConfig.mapId, {
        modeId: session.roomConfig.modeId,
        allowOpportunityFire: session.roomConfig.allowOpportunityFire,
        startingBudget: session.roomConfig.startingBudget,
        skipSetup: true,
        skipHandoff: true,
      });
      await onlineClient.startQuickBattle(quick);
    } catch (err) {
      ui.showToast(err.message);
    }
  },
});

function getLobbyResumeInfo() {
  const savedSolo = loadSoloSave();
  const savedHotseat = loadHotseatSave();
  const savedOnline = onlineClient.getSavedSession();
  return {
    aiDifficulty: session.aiDifficulty,
    soloLabel: savedSolo ? describeSoloSave(savedSolo) : null,
    hotseatLabel: savedHotseat ? describeHotseatSave(savedHotseat) : null,
    online: savedOnline || null,
  };
}

async function joinOnlineRoom(rawCode) {
  ui.setLobbyBusy(true);
  try {
    const res = await onlineClient.joinRoom(rawCode);
    session.mode = 'online';
    session.localTeam = res.team;
    session.roomCode = res.roomCode;
    session.setupSubmitted = false;
    session.isSyncing = false;
    session.lastAppliedSeq = 0;
    session.launchingBattle = false;
    localSelectedUnitId = null;
    ui.hideLobby();
    ui.showToast(`Csatlakoztál a(z) ${res.roomCode} szobához!`);
    return res;
  } catch (err) {
    ui.setLobbyBusy(false, err.message);
    return null;
  }
}

async function leaveOnlineToLobby() {
  aiRunToken++;
  session.aiThinking = false;
  if (session.mode === 'online') {
    await onlineClient.leaveRoom();
  }
  session.mode = 'lobby';
  session.localTeam = null;
  session.roomCode = null;
  session.roomStatus = null;
  session.opponentOnline = false;
  session.setupSubmitted = false;
  session.isSyncing = false;
  session.lastAppliedSeq = 0;
  session.launchingBattle = false;
  localSelectedUnitId = null;
  actionMode = 'move';
  state = createInitialState('tolgyes');
  ui.showLobby('', '', getLobbyResumeInfo());
  refreshUI();
}

function getViewTeam() {
  if (session.mode === 'online' && session.localTeam) return session.localTeam;
  if (session.mode === 'solo') return 'red';
  return state.activeTeam;
}

function isMyTurn() {
  if (session.mode === 'online') return state.activeTeam === session.localTeam;
  if (session.mode === 'solo') return state.activeTeam === 'red' && !session.aiThinking;
  return true;
}

function syncLocalSelection() {
  const viewTeam = getViewTeam();
  const cur = state.units.find(
    (u) => u.id === localSelectedUnitId && u.team === viewTeam && u.alive
  );
  if (cur) {
    if (state.activeTeam === viewTeam) state.selectedUnitId = cur.id;
    return cur;
  }
  const fallback = state.units.find((u) => u.team === viewTeam && u.alive) || null;
  localSelectedUnitId = fallback ? fallback.id : null;
  if (state.activeTeam === viewTeam) state.selectedUnitId = localSelectedUnitId;
  return fallback;
}

function getSelectedUnit() {
  if ((session.mode === 'online' || session.mode === 'solo') && state.phase === 'playing') {
    const viewTeam = getViewTeam();
    const cur = state.units.find(
      (u) => u.id === localSelectedUnitId && u.team === viewTeam && u.alive
    );
    if (cur) return cur;
    const fallback = state.units.find((u) => u.team === viewTeam && u.alive) || null;
    localSelectedUnitId = fallback ? fallback.id : null;
    return fallback;
  }
  return state.units.find((u) => u.id === state.selectedUnitId) || null;
}

function getUiSession() {
  const sel = getSelectedUnit();
  return {
    mode: session.mode,
    aiDifficulty: session.aiDifficulty,
    aiThinking: session.aiThinking,
    localTeam: session.localTeam,
    roomCode: session.roomCode,
    roomStatus: session.roomStatus,
    opponentOnline: session.opponentOnline,
    setupSubmitted: session.setupSubmitted,
    isMyTurn: isMyTurn(),
    selectedUnitId: sel ? sel.id : null,
  };
}

function playUnitSelectVoice(unitId) {
  const u = state.units.find((x) => x.id === unitId);
  if (u) {
    sound.playAnimalVoice(u.templateId || u.id, { volume: 0.8 });
  }
}

function centerOnTile(gx, gy) {
  const wx = (gx - gy) * 44;
  const wy = (gx + gy) * 22;
  cam.x = canvas.width / 2 - wx * cam.zoom;
  cam.y = canvas.height / 2 - wy * cam.zoom;
}

function centerOnUnit(unitId) {
  const u = state.units.find((x) => x.id === unitId) || getSelectedUnit();
  if (!u || u.x < 0) {
    centerOnTile(7.5, 7.5);
    return;
  }
  centerOnTile(u.x, u.y);
}

function centerOnDeployZone(team) {
  const zone = state.map.deployZones?.[team];
  if (!zone) {
    centerOnTile(7.5, 7.5);
    return;
  }
  centerOnTile((zone.minX + zone.maxX) / 2, (zone.minY + zone.maxY) / 2);
}

function refreshUI() {
  ui.render(state, actionMode, effects.isAnimating(), getUiSession());
  resizeCanvas();
}

function handleRoomUpdate(room) {
  if (session.mode !== 'online' || !session.localTeam) return;

  const otherTeam = getOtherTeam(session.localTeam);
  session.opponentOnline = Boolean(room.presence?.[otherTeam]);
  if (room.config) {
    session.roomConfig = room.config;
  }

  if (room.status === 'waiting') {
    session.roomStatus = 'waiting';
    session.setupSubmitted = false;
    session.lastAppliedSeq = 0;
    session.launchingBattle = false;
    localSelectedUnitId = null;
    actionMode = 'move';
    ui.renderWaitingRoom(room, session.localTeam, false);
    refreshUI();
    return;
  }

  if (room.status === 'setup') {
    ui.hideWaitingRoom();
    if (session.roomStatus !== 'setup') {
      session.roomStatus = 'setup';
      session.lastAppliedSeq = 0;
      session.launchingBattle = false;
      actionMode = 'move';
      state = createTeamSetupState(room.config, session.localTeam);
      const savedSetup = room.setups?.[session.localTeam];
      if (savedSetup?.ready && savedSetup.unitsJson) {
        try {
          const parsedUnits = JSON.parse(savedSetup.unitsJson);
          if (Array.isArray(parsedUnits) && parsedUnits.length > 0) {
            state.units = parsedUnits;
            state.phase = 'deploy';
            state.deploySelectedUnitId = parsedUnits[0].id;
            session.setupSubmitted = true;
            centerOnDeployZone(session.localTeam);
          }
        } catch {
          session.setupSubmitted = false;
        }
      } else {
        session.setupSubmitted = false;
      }
      refreshUI();
    }

    if (
      session.localTeam === 'red' &&
      room.setups?.red?.ready &&
      room.setups?.blue?.ready &&
      !session.launchingBattle
    ) {
      session.launchingBattle = true;
      try {
        const redUnits = JSON.parse(room.setups.red.unitsJson);
        const blueUnits = JSON.parse(room.setups.blue.unitsJson);
        const battleState = createBattleStateFromSetups(room.config, redUnits, blueUnits);
        onlineClient.launchBattleFromSetups(battleState).catch((err) => {
          session.launchingBattle = false;
          ui.showToast(err.message);
        });
      } catch (err) {
        session.launchingBattle = false;
        ui.showToast(`Hiba a csata indításakor: ${err.message}`);
      }
    } else {
      refreshUI();
    }
    return;
  }

  if ((room.status === 'playing' || room.status === 'victory') && room.stateJson) {
    ui.hideWaitingRoom();
    if (room.seq > session.lastAppliedSeq) {
      let nextState;
      let rawEvents = [];
      try {
        nextState = JSON.parse(room.stateJson);
        rawEvents = JSON.parse(room.lastEventsJson || '[]');
      } catch {
        ui.showToast('Hibás szinkronizált játékállapot.');
        return;
      }

      const isFirstBattleSync = session.lastAppliedSeq === 0;
      const prevState = state;
      const wasMyTurn = !isFirstBattleSync && prevState.activeTeam === session.localTeam;
      const wasVictory = !isFirstBattleSync && prevState.phase === 'victory';

      session.roomStatus = room.status;
      session.setupSubmitted = false;
      session.lastAppliedSeq = room.seq;
      state = nextState;
      actionMode = 'move';
      syncLocalSelection();

      if (isFirstBattleSync) {
        centerOnUnit(localSelectedUnitId);
        if (state.activeTeam === session.localTeam) {
          sound.playSfx('chime');
          ui.showToast('A csata elkezdődött — Te kezdesz!');
        } else {
          ui.showToast('A csata elkezdődött — Az ellenfél kezd.');
        }
      } else {
        const filtered = filterEventsForViewer(prevState, nextState, rawEvents, session.localTeam);
        effects.enqueueEvents(filtered);
        sound.playEvents(filtered);
        if (!wasVictory && state.phase === 'victory') {
          sound.playSfx('victory', 320);
        } else if (!wasMyTurn && state.activeTeam === session.localTeam) {
          sound.playSfx('chime', 200);
          ui.showToast(`A te köröd! (${state.turnNumber}. kör)`);
          centerOnUnit(localSelectedUnitId);
        }
      }
    } else {
      session.roomStatus = room.status;
    }
    refreshUI();
  }
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function runAiTurnLoop() {
  const token = ++aiRunToken;
  session.aiThinking = true;
  refreshUI();

  const turnCtx = createAiTurnContext();

  try {
    while (
      token === aiRunToken &&
      session.mode === 'solo' &&
      state.phase === 'playing' &&
      state.activeTeam === 'blue'
    ) {
      while (effects.isAnimating()) {
        if (token !== aiRunToken) return;
        await sleep(50);
      }
      if (
        token !== aiRunToken ||
        session.mode !== 'solo' ||
        state.phase !== 'playing' ||
        state.activeTeam !== 'blue'
      ) {
        return;
      }

      let action = chooseNextAiAction(state, 'blue', session.aiDifficulty, aiMemory, turnCtx);
      let res = applyAction(state, action);
      if (res.error) {
        if (action.unitId) {
          turnCtx.doneUnits.add(action.unitId);
          continue;
        }
        action = { type: 'END_TURN' };
        res = applyAction(state, action);
        if (res.error) break;
      }

      turnCtx.totalActions += 1;
      if (action.unitId) {
        turnCtx.unitActions.set(action.unitId, (turnCtx.unitActions.get(action.unitId) ?? 0) + 1);
      }

      const prevState = state;
      const filtered = filterEventsForViewer(prevState, res.state, res.events, 'red');
      state = res.state;
      syncLocalSelection();
      effects.enqueueEvents(filtered);
      sound.playEvents(filtered);
      refreshUI();

      if (state.phase === 'victory') {
        sound.playSfx('victory', 320);
        clearSoloSave();
        return;
      }
      if (action.type === 'END_TURN') {
        break;
      }
      await sleep(filtered.length > 0 ? 320 : 50);
    }
  } finally {
    if (token === aiRunToken) {
      session.aiThinking = false;
      if (session.mode === 'solo' && state.phase === 'playing' && state.activeTeam === 'red') {
        saveSoloState(state, session.aiDifficulty);
        sound.playSfx('chime', 160);
        ui.showToast(`A te köröd! (${state.turnNumber}. kör)`);
        centerOnUnit(getSelectedUnit()?.id);
      }
      refreshUI();
    }
  }
}

function dispatch(action) {
  if (session.mode === 'lobby') return false;

  if (session.mode === 'solo') {
    if (state.phase === 'playing' && action.type === 'SELECT_UNIT') {
      const u = state.units.find((x) => x.id === action.unitId && x.alive && x.team === 'red');
      if (!u) return false;
      localSelectedUnitId = u.id;
      if (state.activeTeam === 'red') {
        state.selectedUnitId = u.id;
      }
      refreshUI();
      return true;
    }

    if (
      action.type !== 'RESTART' &&
      action.type !== 'SKIP_TO_QUICK_BATTLE' &&
      state.phase === 'playing' &&
      (!isMyTurn() || session.aiThinking)
    ) {
      ui.showToast('Most a Kék AI lép.');
      return false;
    }

    if (action.type === 'RESTART') {
      clearSoloSave();
    }

    const prevPhase = state.phase;
    const res = applyAction(state, action);
    if (res.error) {
      ui.showToast(res.error);
      return false;
    }
    state = res.state;
    effects.enqueueEvents(res.events);
    sound.playEvents(res.events, state);

    if (prevPhase === 'deploy' && state.phase === 'handoff' && state.activeTeam === 'blue') {
      state = runAiSetup(state, 'blue', session.aiDifficulty);
      syncLocalSelection();
      saveSoloState(state, session.aiDifficulty);
      centerOnUnit(getSelectedUnit()?.id);
      sound.playSfx('chime');
      ui.showToast('A Kék AI felállt — 1. kör, te kezdesz!');
      refreshUI();
      return true;
    }

    if (prevPhase !== 'victory' && state.phase === 'victory') {
      sound.playSfx('victory', 320);
    }

    if (state.phase === 'playing') {
      syncLocalSelection();
    }

    if (state.phase === 'victory') {
      clearSoloSave();
    } else {
      saveSoloState(state, session.aiDifficulty);
    }
    refreshUI();

    if (state.phase === 'playing' && state.activeTeam === 'blue') {
      runAiTurnLoop();
    }
    return true;
  }

  if (session.mode === 'online') {
    if (session.roomStatus === 'waiting') return false;

    if (state.phase === 'playing' && action.type === 'SELECT_UNIT') {
      const u = state.units.find(
        (x) => x.id === action.unitId && x.alive && x.team === session.localTeam
      );
      if (!u) return false;
      localSelectedUnitId = u.id;
      if (state.activeTeam === session.localTeam) {
        state.selectedUnitId = u.id;
      }
      refreshUI();
      return true;
    }

    if (state.phase === 'shop' || state.phase === 'deploy') {
      if (session.setupSubmitted) {
        ui.showToast('A felállásod már rögzítve lett, várd meg a másik játékost.');
        return false;
      }
      if (state.phase === 'deploy' && action.type === 'FINISH_DEPLOY') {
        const teamUnits = state.units.filter((u) => u.team === session.localTeam);
        if (teamUnits.length === 0 || teamUnits.some((u) => !u.deployed)) {
          ui.showToast('Minden egységet le kell raknod a felállási zónába!');
          return false;
        }
        session.setupSubmitted = true;
        refreshUI();
        onlineClient.submitSetup(session.localTeam, teamUnits).catch((err) => {
          session.setupSubmitted = false;
          ui.showToast(err.message);
          refreshUI();
        });
        return true;
      }
      const res = applyAction(state, action);
      if (res.error) {
        ui.showToast(res.error);
        return false;
      }
      state = res.state;
      refreshUI();
      return true;
    }

    if (state.phase !== 'playing') return false;
    if (!isMyTurn()) {
      ui.showToast('Most az ellenfél köre van.');
      return false;
    }
    if (session.isSyncing) return false;

    const res = applyAction(state, action);
    if (res.error) {
      ui.showToast(res.error);
      return false;
    }
    const prevPhase = state.phase;
    state = res.state;
    effects.enqueueEvents(res.events);
    sound.playEvents(res.events);
    if (prevPhase !== 'victory' && state.phase === 'victory') {
      sound.playSfx('victory', 320);
    }
    syncLocalSelection();

    const nextSeq = session.lastAppliedSeq + 1;
    session.lastAppliedSeq = nextSeq;
    session.isSyncing = true;
    refreshUI();

    onlineClient
      .pushState(state, res.events, session.localTeam, nextSeq)
      .catch((err) => {
        ui.showToast(`Szinkronizálási hiba: ${err.message}`);
      })
      .finally(() => {
        session.isSyncing = false;
        refreshUI();
      });
    return true;
  }

  // Hot-Seat dispatch
  if (action.type === 'RESTART') {
    clearHotseatSave();
  }
  const res = applyAction(state, action);
  if (res.error) {
    ui.showToast(res.error);
    return false;
  }
  const prevPhase = state.phase;
  state = res.state;
  effects.enqueueEvents(res.events);
  sound.playEvents(res.events, state);
  if (prevPhase !== 'victory' && state.phase === 'victory') {
    sound.playSfx('victory', 320);
  }

  if (state.phase === 'playing') {
    const sel = getSelectedUnit();
    if (!sel || !sel.alive) {
      const nextAlive = state.units.find((u) => u.team === state.activeTeam && u.alive);
      state.selectedUnitId = nextAlive ? nextAlive.id : null;
      actionMode = 'move';
    }
  }
  if (state.phase === 'victory') {
    clearHotseatSave();
  } else {
    saveHotseatState(state);
  }
  refreshUI();
  return true;
}

function resizeCanvas() {
  const rect = canvas.parentElement.getBoundingClientRect();
  const nextW = Math.max(320, Math.floor(rect.width));
  const nextH = Math.max(240, Math.floor(rect.height));
  if (canvas.width === nextW && canvas.height === nextH) return;

  const prevW = canvas.width;
  const prevH = canvas.height;
  canvas.width = nextW;
  canvas.height = nextH;

  if (prevW === 0 || prevH === 0) {
    if (state.phase === 'deploy') centerOnDeployZone(state.activeTeam);
    else centerOnUnit(state.selectedUnitId);
  } else {
    cam.x += (nextW - prevW) / 2;
    cam.y += (nextH - prevH) / 2;
  }
}

function clientToCanvas(clientX, clientY) {
  const rect = canvas.getBoundingClientRect();
  const scaleX = rect.width > 0 ? canvas.width / rect.width : 1;
  const scaleY = rect.height > 0 ? canvas.height / rect.height : 1;
  return {
    x: (clientX - rect.left) * scaleX,
    y: (clientY - rect.top) * scaleY,
    cssX: clientX - rect.left,
    cssY: clientY - rect.top,
  };
}

function handleTileLeftClick(gx, gy) {
  if (session.mode === 'lobby' || (session.mode === 'online' && session.roomStatus === 'waiting')) return;
  if (effects.isAnimating()) return;
  if (!inBounds(gx, gy, state.map.width, state.map.height)) return;

  const viewTeam = getViewTeam();

  if (state.phase === 'deploy') {
    if (session.mode === 'online' && session.setupSubmitted) return;
    const clickedUnit = getUnitAt(state, gx, gy);
    if (clickedUnit && clickedUnit.team === viewTeam) {
      if (dispatch({ type: 'SELECT_DEPLOY_UNIT', unitId: clickedUnit.id })) {
        playUnitSelectVoice(clickedUnit.id);
      }
      return;
    }
    if (state.deploySelectedUnitId) {
      dispatch({ type: 'DEPLOY_UNIT', unitId: state.deploySelectedUnitId, x: gx, y: gy });
    }
    return;
  }

  if (state.phase !== 'playing') return;

  const clickedUnit = getUnitAt(state, gx, gy);

  if (!isMyTurn()) {
    if (clickedUnit && clickedUnit.team === viewTeam && clickedUnit.alive) {
      if (dispatch({ type: 'SELECT_UNIT', unitId: clickedUnit.id })) {
        playUnitSelectVoice(clickedUnit.id);
      }
    }
    return;
  }

  const sel = getSelectedUnit();

  if (actionMode === 'move') {
    if (clickedUnit && clickedUnit.team === viewTeam) {
      if (dispatch({ type: 'SELECT_UNIT', unitId: clickedUnit.id })) {
        playUnitSelectVoice(clickedUnit.id);
      }
      return;
    }
    if (sel) {
      dispatch({ type: 'MOVE', unitId: sel.id, toX: gx, toY: gy });
    }
    return;
  }

  if (!sel) return;

  if (actionMode === 'rotate') {
    const dir = dirFromDelta(gx - sel.x, gy - sel.y);
    if (dir !== null) {
      if (dispatch({ type: 'ROTATE', unitId: sel.id, facing: dir })) {
        actionMode = 'move';
        refreshUI();
      }
    }
    return;
  }

  if (actionMode === 'snap' || actionMode === 'aimed' || actionMode === 'melee') {
    if (dispatch({ type: 'ATTACK', unitId: sel.id, mode: actionMode, targetX: gx, targetY: gy })) {
      actionMode = 'move';
      refreshUI();
    }
    return;
  }

  if (actionMode === 'place_trap') {
    if (dispatch({ type: 'PLACE_TRAP', unitId: sel.id, x: gx, y: gy })) {
      actionMode = 'move';
      refreshUI();
    }
    return;
  }

  if (actionMode === 'disarm_trap') {
    if (dispatch({ type: 'DISARM_TRAP', unitId: sel.id, x: gx, y: gy })) {
      actionMode = 'move';
      refreshUI();
    }
  }
}

function handleTileRightClick(gx, gy) {
  if (session.mode === 'lobby' || (session.mode === 'online' && session.roomStatus === 'waiting')) return;
  if (effects.isAnimating()) return;
  if (!inBounds(gx, gy, state.map.width, state.map.height)) return;

  const viewTeam = getViewTeam();

  if (state.phase === 'deploy') {
    if (session.mode === 'online' && session.setupSubmitted) return;
    const u = state.units.find((x) => x.id === state.deploySelectedUnitId && x.team === viewTeam && x.deployed);
    if (!u) return;
    const dir = dirFromDelta(gx - u.x, gy - u.y);
    if (dir !== null) {
      dispatch({ type: 'DEPLOY_ROTATE', unitId: u.id, facing: dir });
    }
    return;
  }

  if (state.phase !== 'playing' || !isMyTurn()) return;
  if (actionMode !== 'move') {
    actionMode = 'move';
    refreshUI();
    return;
  }
  const sel = getSelectedUnit();
  if (!sel) return;
  const dir = dirFromDelta(gx - sel.x, gy - sel.y);
  if (dir !== null) {
    dispatch({ type: 'ROTATE', unitId: sel.id, facing: dir });
  }
}

function updateTooltip(visibility, reachable = null) {
  if (
    session.mode === 'lobby' ||
    (session.mode === 'online' && session.roomStatus === 'waiting') ||
    !hoverTile ||
    (state.phase !== 'playing' && state.phase !== 'deploy') ||
    isDragging
  ) {
    ui.hideTooltip();
    return;
  }
  const { x: gx, y: gy } = hoverTile;
  if (!inBounds(gx, gy, state.map.width, state.map.height)) {
    ui.hideTooltip();
    return;
  }

  const viewTeam = getViewTeam();
  const terrain = TERRAIN[state.map.tiles[gy][gx]];

  if (state.phase === 'deploy') {
    const valid = isValidDeployTile(state.map, viewTeam, gx, gy);
    const occ = getUnitAt(state, gx, gy);
    let html = `<div class="tt-title">${terrain.name} (${gx},${gy})</div>`;
    if (occ && occ.team === viewTeam) {
      html += `<div><b>${occ.name}</b> — kattints a kiválasztáshoz</div>`;
    } else if (valid) {
      html += `<div style="color:#1f6d2e"><b>Érvényes felállási mező</b></div>`;
    } else {
      html += `<div class="tt-warn">Nem helyezhető ide</div>`;
    }
    ui.showTooltip(lastMouseCss.x, lastMouseCss.y, html);
    return;
  }

  const explored = state.explored[viewTeam][gy][gx];
  if (!explored) {
    ui.showTooltip(lastMouseCss.x, lastMouseCss.y, '<div class="tt-title">Ismeretlen erdő</div>');
    return;
  }

  const sel = getSelectedUnit();
  const myTurn = isMyTurn();
  const visible = visibility.visibleTiles.has(tileKey(gx, gy));
  const occ = getUnitAt(state, gx, gy);
  const occVisible =
    occ && (occ.team === viewTeam || visibility.visibleEnemyIds.has(occ.id));

  let html = `<div class="tt-title">${terrain.name} (${gx},${gy})</div>`;
  html += `Mozgás: ${Number.isFinite(terrain.moveAp) ? `${terrain.moveAp} AP` : 'Átjárhatatlan'}`;
  if (terrain.coverBonus > 0 && terrain.coverBonus < 100) {
    html += ` · Fedezék: +${terrain.coverBonus}%`;
  }

  if (occVisible) {
    html += `<div style="margin-top:3px"><b>${occ.name}</b> (${occ.hp}/${occ.maxHp} HP)</div>`;
  }

  if (myTurn && sel && sel.alive && (actionMode === 'snap' || actionMode === 'aimed' || actionMode === 'melee')) {
    const calc = calculateHitChance(state, sel, { x: gx, y: gy }, actionMode);
    if (calc.valid) {
      html += `<div class="tt-chance">Találat: ${calc.chance}% · ${calc.dmgMin}–${calc.dmgMax} sebzés (${calc.apCost} AP)</div>`;
      if (occVisible && occ.team !== sel.team) {
        const side = attackSide(sel, occ, occ.facing);
        const sideLabel = side === 'front' ? 'Elölről' : side === 'side' ? 'Oldalról' : 'Hátulról (Hátbatámadás!)';
        html += `<div>Irány: <b>${sideLabel}</b> · Páncél: -${occ.armor[side]}</div>`;
      }
      if (sel.weapon.aoeSize && actionMode !== 'melee') {
        const blastTiles = getPuffballTiles(state, gx, gy);
        const hitsAlly = blastTiles.some((pt) => {
          const u = getUnitAt(state, pt.x, pt.y);
          return u && u.team === sel.team;
        });
        html += `<div>2×2 spórafelhő robbanás</div>`;
        if (hitsAlly) html += `<div class="tt-warn">Figyelem: saját egység is a 2×2 zónában!</div>`;
      }
    } else {
      html += `<div class="tt-warn">${calc.reason}</div>`;
    }
  } else if (myTurn && sel && sel.alive && actionMode === 'disarm_trap') {
    if (chebyshevDist(sel, { x: gx, y: gy }) <= 1 && terrain.trappable) {
      const trap = getTrapAt(state, gx, gy);
      if (trap && trap.team === sel.team) {
        html += `<div class="tt-warn">Saját csapda — nem semlegesíthető.</div>`;
      } else {
        const knownTrap = trap && visibility?.visibleTrapIds.has(trap.id);
        html += `<div style="margin-top:3px;color:#1f6d2e"><b>${knownTrap ? 'Ismert csapda semlegesítése' : 'Mező átvizsgálása / csapda semlegesítése'} (${sel.disarmTrapAp} AP)</b></div>`;
      }
    } else {
      html += `<div class="tt-warn">Csak saját vagy szomszédos csapdázható mező választható.</div>`;
    }
  } else if (myTurn && sel && sel.alive && actionMode === 'rotate') {
    const dir = dirFromDelta(gx - sel.x, gy - sel.y);
    if (dir !== null) {
      const cost = turnCost(sel.facing, dir);
      html += `<div style="margin-top:3px">Fordulás költség: <b>${cost} AP</b></div>`;
    }
  } else if (myTurn && sel && sel.alive && actionMode === 'move') {
    const reachEntry = reachable?.get(tileKey(gx, gy));
    if (reachEntry) {
      html += `<div style="margin-top:3px">Útvonal költsége: <b>${reachEntry.cost} AP</b></div>`;
      if (state.allowOpportunityFire && visibility) {
        const steps = [{ x: sel.x, y: sel.y }, ...reachEntry.path];
        let provokesMeleeOa = false;
        for (let i = 0; i < steps.length - 1 && !provokesMeleeOa; i++) {
          const prev = steps[i];
          const next = steps[i + 1];
          for (const enemy of state.units) {
            if (
              !enemy.alive ||
              enemy.team === sel.team ||
              enemy.meleeOpportunityUsedThisTurn ||
              !visibility.visibleEnemyIds.has(enemy.id)
            ) {
              continue;
            }
            if (chebyshevDist(enemy, prev) <= 1 && chebyshevDist(enemy, next) > 1) {
              provokesMeleeOa = true;
              break;
            }
          }
        }
        if (provokesMeleeOa) {
          html += `<div class="tt-warn">Figyelem: közelharci alkalmi támadás érhet!</div>`;
        }
      }
    } else if (!visible) {
      html += `<div style="color:#665745">Ködös terület (utoljára látott terep)</div>`;
    }
  } else if (!visible) {
    html += `<div style="color:#665745">Ködös terület (utoljára látott terep)</div>`;
  }

  if (state.gameMode === 'breakthrough') {
    const targetZone = state.objectivesState?.targetZones?.[viewTeam] || state.map.deployZones?.[getOtherTeam(viewTeam)];
    if (
      targetZone &&
      gx >= targetZone.minX &&
      gx <= targetZone.maxX &&
      gy >= targetZone.minY &&
      gy <= targetZone.maxY &&
      TERRAIN[state.map.tiles[gy][gx]]?.passable
    ) {
      html += `<div style="color:#8f6814"><b>Átjutási célzóna:</b> Juttasd ide az összes élő harcosod (≥ ellenfél létszáma)!</div>`;
    }
  } else if (state.gameMode === 'koth' && state.objectivesState?.kothPoints) {
    const kp = state.objectivesState.kothPoints.find((p) => p.x === gx && p.y === gy);
    if (kp) html += `<div style="color:#8f6814"><b>Domb pont ${kp.id} (${kp.label})</b></div>`;
  } else if (state.gameMode === 'ctf' && state.objectivesState?.flags) {
    const enemyFlag = state.objectivesState.flags[getOtherTeam(viewTeam)];
    const delivery = state.objectivesState.deliveryTiles?.[viewTeam] || [];
    if (isOwnFlagBlockingTile(state, { team: viewTeam }, gx, gy)) {
      html += `<div class="tt-warn">Saját zászló — ide a saját csapat nem léphet.</div>`;
    } else if (enemyFlag?.carrierId && delivery.some((pt) => pt.x === gx && pt.y === gy)) {
      html += `<div style="color:#1f6d2e"><b>Zászló leadási mező — lépj ide a győzelemhez!</b></div>`;
    }
  }

  ui.showTooltip(lastMouseCss.x, lastMouseCss.y, html);
}

// Mouse & keyboard listeners
canvas.addEventListener('mousedown', (e) => {
  if (e.button === 0) {
    const pt = clientToCanvas(e.clientX, e.clientY);
    isDragging = true;
    dragMoved = false;
    dragStart = { x: pt.x, y: pt.y };
    camStart = { x: cam.x, y: cam.y };
  }
});

window.addEventListener('mousemove', (e) => {
  const pt = clientToCanvas(e.clientX, e.clientY);
  lastMouseCss = { x: pt.cssX, y: pt.cssY };

  if (isDragging) {
    const dx = pt.x - dragStart.x;
    const dy = pt.y - dragStart.y;
    if (Math.hypot(dx, dy) > 6) dragMoved = true;
    if (dragMoved) {
      cam.x = camStart.x + dx;
      cam.y = camStart.y + dy;
    }
  }

  if (e.target === canvas) {
    hoverTile = screenToGrid(pt.x, pt.y, cam);
  } else {
    hoverTile = null;
  }
});

window.addEventListener('mouseup', (e) => {
  if (e.button === 0 && isDragging) {
    const wasDrag = dragMoved;
    isDragging = false;
    dragMoved = false;
    if (!wasDrag && e.target === canvas) {
      const pt = clientToCanvas(e.clientX, e.clientY);
      const tile = screenToGrid(pt.x, pt.y, cam);
      handleTileLeftClick(tile.x, tile.y);
    }
  }
});

canvas.addEventListener('contextmenu', (e) => {
  e.preventDefault();
  const pt = clientToCanvas(e.clientX, e.clientY);
  const tile = screenToGrid(pt.x, pt.y, cam);
  handleTileRightClick(tile.x, tile.y);
});

canvas.addEventListener(
  'wheel',
  (e) => {
    e.preventDefault();
    const pt = clientToCanvas(e.clientX, e.clientY);
    const factor = e.deltaY < 0 ? 1.12 : 0.89;
    const nextZoom = Math.max(0.55, Math.min(1.7, cam.zoom * factor));
    const ratio = nextZoom / cam.zoom;
    cam.x = pt.x - (pt.x - cam.x) * ratio;
    cam.y = pt.y - (pt.y - cam.y) * ratio;
    cam.zoom = nextZoom;
  },
  { passive: false }
);

function cycleUnitSelection(reverse) {
  const viewTeam = getViewTeam();
  if (state.phase === 'deploy') {
    const teamUnits = state.units.filter((u) => u.team === viewTeam);
    if (teamUnits.length === 0) return;
    const curIdx = teamUnits.findIndex((u) => u.id === state.deploySelectedUnitId);
    const step = reverse ? -1 : 1;
    const nextIdx = curIdx === -1 ? 0 : (curIdx + step + teamUnits.length) % teamUnits.length;
    if (dispatch({ type: 'SELECT_DEPLOY_UNIT', unitId: teamUnits[nextIdx].id })) {
      playUnitSelectVoice(teamUnits[nextIdx].id);
    }
    return;
  }
  if (state.phase === 'playing') {
    const living = state.units.filter((u) => u.team === viewTeam && u.alive);
    if (living.length === 0) return;
    const sel = getSelectedUnit();
    const curIdx = living.findIndex((u) => u.id === sel?.id);
    const step = reverse ? -1 : 1;
    const nextIdx = curIdx === -1 ? 0 : (curIdx + step + living.length) % living.length;
    const nextUnit = living[nextIdx];
    if (dispatch({ type: 'SELECT_UNIT', unitId: nextUnit.id })) {
      playUnitSelectVoice(nextUnit.id);
    }
    actionMode = 'move';
    centerOnUnit(nextUnit.id);
  }
}

window.addEventListener('keydown', (e) => {
  if (e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA')) {
    return;
  }

  const k = e.key.toLowerCase();
  keysHeld.add(k);

  if (session.mode === 'lobby' || (session.mode === 'online' && session.roomStatus === 'waiting')) {
    return;
  }

  const viewTeam = getViewTeam();

  if (e.key === 'Tab' && (state.phase === 'playing' || state.phase === 'deploy')) {
    e.preventDefault();
    if (!effects.isAnimating() && !(state.phase === 'deploy' && session.mode === 'online' && session.setupSubmitted)) {
      cycleUnitSelection(e.shiftKey);
    }
    return;
  }

  if (state.phase === 'handoff' && session.mode !== 'online' && (e.key === 'Enter' || e.key === ' ')) {
    e.preventDefault();
    dispatch({ type: 'START_TURN' });
    actionMode = 'move';
    if (state.phase === 'deploy') centerOnDeployZone(viewTeam);
    else if (state.phase === 'playing') centerOnUnit(getSelectedUnit()?.id);
    return;
  }

  if (state.phase === 'deploy') {
    if (session.mode === 'online' && session.setupSubmitted) {
      if (e.key === ' ') {
        e.preventDefault();
        centerOnDeployZone(viewTeam);
      }
      return;
    }
    const teamUnits = state.units.filter((u) => u.team === viewTeam);
    if (['1', '2', '3', '4', '5', '6', '7'].includes(k)) {
      const idx = Number(k) - 1;
      if (teamUnits[idx] && dispatch({ type: 'SELECT_DEPLOY_UNIT', unitId: teamUnits[idx].id })) {
        playUnitSelectVoice(teamUnits[idx].id);
      }
    } else if (e.key === 'Enter') {
      e.preventDefault();
      dispatch({ type: 'FINISH_DEPLOY' });
    } else if (e.key === ' ') {
      e.preventDefault();
      centerOnDeployZone(viewTeam);
    }
    return;
  }

  if (state.phase !== 'playing' || effects.isAnimating()) return;

  const teamUnits = state.units.filter((u) => u.team === viewTeam);
  if (['1', '2', '3', '4', '5', '6', '7'].includes(k)) {
    const idx = Number(k) - 1;
    if (teamUnits[idx] && teamUnits[idx].alive) {
      if (dispatch({ type: 'SELECT_UNIT', unitId: teamUnits[idx].id })) {
        playUnitSelectVoice(teamUnits[idx].id);
      }
      actionMode = 'move';
      centerOnUnit(teamUnits[idx].id);
    }
    return;
  }

  const sel = getSelectedUnit();
  if (e.key === ' ') {
    e.preventDefault();
    centerOnUnit(sel?.id);
    return;
  }

  if (!isMyTurn()) return;

  if (k === 'm') {
    actionMode = 'move';
    refreshUI();
  } else if (k === 'r') {
    actionMode = 'rotate';
    refreshUI();
  } else if (k === 'q' && sel && sel.ammo > 0 && sel.ap >= sel.weapon.snapAp) {
    actionMode = 'snap';
    refreshUI();
  } else if (k === 'w' && sel && sel.ammo > 0 && sel.ap >= sel.weapon.aimedAp) {
    actionMode = 'aimed';
    refreshUI();
  } else if (k === 'e' && sel && sel.melee && sel.ap >= sel.melee.ap) {
    actionMode = 'melee';
    refreshUI();
  } else if (k === 'f') {
    if (sel) dispatch({ type: 'RELOAD', unitId: sel.id });
    actionMode = 'move';
  } else if (k === 'c' && sel) {
    if (sel.canRun) dispatch({ type: 'TOGGLE_SPRINT', unitId: sel.id });
    else if (sel.canSneak) dispatch({ type: 'TOGGLE_SNEAK', unitId: sel.id });
  } else if (k === 'o' && sel) {
    dispatch({ type: 'TOGGLE_OVERWATCH', unitId: sel.id });
  } else if (k === 't' && sel && sel.maxTraps > 0 && sel.trapsRemaining > 0 && sel.ap >= sel.trapAp) {
    actionMode = 'place_trap';
    refreshUI();
  } else if (k === 'g' && sel && sel.canDisarmTrap && sel.ap >= sel.disarmTrapAp) {
    actionMode = 'disarm_trap';
    refreshUI();
  } else if (e.key === 'Enter') {
    e.preventDefault();
    actionMode = 'move';
    dispatch({ type: 'END_TURN' });
  } else if (e.key === 'Escape') {
    actionMode = 'move';
    refreshUI();
  }
});

window.addEventListener('keyup', (e) => {
  keysHeld.delete(e.key.toLowerCase());
});

function getCarriedFlagTeam(unitId) {
  if (state.gameMode !== 'ctf' || !state.objectivesState?.flags) return null;
  for (const flag of Object.values(state.objectivesState.flags)) {
    if (flag.carrierId === unitId) return flag.team;
  }
  return null;
}

function renderModeObjectives(isDeploy, visibility) {
  const viewTeam = getViewTeam();
  if (state.gameMode === 'breakthrough') {
    const targetZone = state.objectivesState?.targetZones?.[viewTeam] || state.map.deployZones?.[getOtherTeam(viewTeam)];
    if (targetZone) {
      for (let gy = targetZone.minY; gy <= targetZone.maxY; gy++) {
        for (let gx = targetZone.minX; gx <= targetZone.maxX; gx++) {
          if (!TERRAIN[state.map.tiles[gy][gx]]?.passable) continue;
          if (isDeploy || state.explored[viewTeam][gy][gx]) {
            drawTileHighlight(ctx, gx, gy, cam, 'rgba(235, 183, 68, 0.16)', '#ebb744', 1.6);
          }
        }
      }
    }
  } else if (state.gameMode === 'koth' && state.objectivesState?.kothPoints) {
    for (const kp of state.objectivesState.kothPoints) {
      if (!isDeploy && !state.explored[viewTeam][kp.y][kp.x]) continue;
      let holderTeam = null;
      if (!isDeploy) {
        const occ = getUnitAt(state, kp.x, kp.y);
        if (occ && (occ.team === viewTeam || visibility?.visibleEnemyIds.has(occ.id))) {
          holderTeam = occ.team;
        }
      }
      drawKothPointProp(ctx, kp.x, kp.y, cam, kp.id, holderTeam);
    }
  } else if (state.gameMode === 'ctf' && state.objectivesState?.flags) {
    const enemyFlag = state.objectivesState.flags[getOtherTeam(viewTeam)];
    if (!isDeploy && enemyFlag?.carrierId) {
      for (const pt of state.objectivesState.deliveryTiles?.[viewTeam] || []) {
        drawCtfDeliveryProp(ctx, pt.x, pt.y, cam, viewTeam);
      }
    }
    for (const flag of Object.values(state.objectivesState.flags)) {
      if (flag.carrierId) continue;
      if (isDeploy || flag.team === viewTeam || state.explored[viewTeam][flag.y][flag.x]) {
        drawFlagProp(ctx, flag.x, flag.y, cam, flag.team, flag.atBase);
      }
    }
  }
}

function renderDeployFrame() {
  const { width, height, tiles } = state.map;
  const team = getViewTeam();
  const fillCol = team === 'red' ? 'rgba(209, 71, 63, 0.24)' : 'rgba(63, 127, 212, 0.24)';
  const strokeCol = team === 'red' ? '#f17068' : '#73b0ff';

  for (let sum = 0; sum <= width + height - 2; sum++) {
    for (let gx = 0; gx < width; gx++) {
      const gy = sum - gx;
      if (gy < 0 || gy >= height) continue;
      const inZone =
        isValidDeployTile(state.map, team, gx, gy) &&
        !isOwnFlagBlockingTile(state, { team }, gx, gy);
      drawGroundTile(ctx, gx, gy, tiles[gy][gx], cam, inZone, true);
      if (inZone) {
        drawTileHighlight(ctx, gx, gy, cam, fillCol, strokeCol, 1.8);
      }
    }
  }

  renderModeObjectives(true, null);

  if (hoverTile && inBounds(hoverTile.x, hoverTile.y, width, height)) {
    drawTileHighlight(ctx, hoverTile.x, hoverTile.y, cam, null, 'rgba(255, 255, 255, 0.85)', 2.2);
  }

  const ownDeployed = state.units.filter((u) => u.team === team && u.deployed);
  const drawItems = [];

  for (let gy = 0; gy < height; gy++) {
    for (let gx = 0; gx < width; gx++) {
      const tId = tiles[gy][gx];
      if (tId === 'bush' || tId === 'rock' || tId === 'tree') {
        drawItems.push({ depth: gx + gy + (tId === 'bush' ? -0.05 : 0.05), kind: tId, gx, gy });
      }
    }
  }

  for (const u of ownDeployed) {
    drawItems.push({ depth: u.x + u.y + 0.02, kind: 'unit', unit: u });
  }

  drawItems.sort((a, b) => a.depth - b.depth);

  for (const item of drawItems) {
    if (item.kind === 'bush') {
      const inside = ownDeployed.some((u) => u.x === item.gx && u.y === item.gy);
      drawBushProp(ctx, item.gx, item.gy, cam, inside ? 0.58 : 1);
    } else if (item.kind === 'rock') {
      drawRockProp(ctx, item.gx, item.gy, cam);
    } else if (item.kind === 'tree') {
      const behind = ownDeployed.some(
        (u) => u.x <= item.gx && u.y <= item.gy && item.gx - u.x <= 1 && item.gy - u.y <= 1 && !(u.x === item.gx && u.y === item.gy)
      );
      drawTreeProp(ctx, item.gx, item.gy, cam, behind ? 0.45 : 1);
    } else if (item.kind === 'unit') {
      drawUnitSprite(ctx, item.unit, cam, {
        isSelected: item.unit.id === state.deploySelectedUnitId,
        isActiveTeam: true,
      });
    }
  }

  // Ghost preview of selected deploy unit on hovered valid tile
  const selDeploy = state.units.find((u) => u.id === state.deploySelectedUnitId && u.team === team);
  if (
    !(session.mode === 'online' && session.setupSubmitted) &&
    selDeploy &&
    hoverTile &&
    isValidDeployTile(state.map, team, hoverTile.x, hoverTile.y) &&
    !isOwnFlagBlockingTile(state, { team }, hoverTile.x, hoverTile.y) &&
    !getUnitAt(state, hoverTile.x, hoverTile.y)
  ) {
    ctx.save();
    ctx.globalAlpha = 0.65;
    drawUnitSprite(ctx, selDeploy, cam, {
      isSelected: true,
      isActiveTeam: true,
      drawX: hoverTile.x,
      drawY: hoverTile.y,
    });
    ctx.restore();
  }

  updateTooltip(null);
}

function renderFrame(dtMs) {
  const wasAnimating = effects.isAnimating();
  effects.update(dtMs);
  if (wasAnimating && !effects.isAnimating()) {
    refreshUI();
  }

  const panSpeed = 0.48 * dtMs;
  if (keysHeld.has('arrowleft') || keysHeld.has('a')) cam.x += panSpeed;
  if (keysHeld.has('arrowright') || keysHeld.has('d')) cam.x -= panSpeed;
  if (keysHeld.has('arrowup')) cam.y += panSpeed;
  if (keysHeld.has('arrowdown')) cam.y -= panSpeed;

  ctx.clearRect(0, 0, canvas.width, canvas.height);

  if (
    session.mode === 'lobby' ||
    (session.mode === 'online' && session.roomStatus === 'waiting') ||
    state.phase === 'handoff' ||
    state.phase === 'shop'
  ) {
    ui.hideTooltip();
    return;
  }

  if (state.phase === 'deploy') {
    renderDeployFrame();
    return;
  }

  const viewTeam = getViewTeam();
  const myTurn = isMyTurn();
  const visibility = computeTeamVisibility(state, viewTeam);
  const sel = getSelectedUnit();
  const reachable =
    myTurn && !session.isSyncing && sel && sel.alive && actionMode === 'move' && !effects.isAnimating()
      ? computeReachableTiles(state, sel.id)
      : new Map();

  const { width, height, tiles } = state.map;

  for (let sum = 0; sum <= width + height - 2; sum++) {
    for (let gx = 0; gx < width; gx++) {
      const gy = sum - gx;
      if (gy < 0 || gy >= height) continue;
      const key = tileKey(gx, gy);
      const isVis = visibility.visibleTiles.has(key);
      const isExp = state.explored[viewTeam][gy][gx];
      drawGroundTile(ctx, gx, gy, tiles[gy][gx], cam, isVis, isExp);

      if (isVis && sel && sel.alive && canUnitSeeTile(state, sel, gx, gy)) {
        drawTileHighlight(ctx, gx, gy, cam, 'rgba(255, 240, 166, 0.08)', null);
      }

      if (reachable.has(key)) {
        drawTileHighlight(
          ctx,
          gx,
          gy,
          cam,
          'rgba(108, 224, 118, 0.22)',
          'rgba(146, 245, 152, 0.65)',
          1.4
        );
      }
    }
  }

  if (myTurn && sel && sel.alive && actionMode === 'move' && hoverTile && reachable.has(tileKey(hoverTile.x, hoverTile.y))) {
    const entry = reachable.get(tileKey(hoverTile.x, hoverTile.y));
    ctx.save();
    ctx.fillStyle = '#fff5b5';
    ctx.strokeStyle = '#241e18';
    ctx.lineWidth = Math.max(1, 1.5 * cam.zoom);
    for (const pt of entry.path) {
      const sc = gridToScreen(pt.x, pt.y, cam);
      ctx.beginPath();
      ctx.arc(sc.x, sc.y, 4 * cam.zoom, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }
    ctx.restore();
  }

  if (myTurn && sel && sel.alive && (actionMode === 'snap' || actionMode === 'aimed' || actionMode === 'melee')) {
    const minR = actionMode === 'melee' ? 1 : sel.weapon.minRange;
    const maxR = actionMode === 'melee' ? sel.melee.range : sel.weapon.maxRange;
    for (let gy = 0; gy < height; gy++) {
      for (let gx = 0; gx < width; gx++) {
        const d = chebyshevDist(sel, { x: gx, y: gy });
        if (d >= minR && d <= maxR && state.explored[viewTeam][gy][gx]) {
          drawTileHighlight(ctx, gx, gy, cam, 'rgba(235, 118, 80, 0.10)', 'rgba(235, 118, 80, 0.35)', 1);
        }
      }
    }
    if (hoverTile && inBounds(hoverTile.x, hoverTile.y, width, height)) {
      if (sel.weapon.aoeSize && actionMode !== 'melee') {
        const blastTiles = getPuffballTiles(state, hoverTile.x, hoverTile.y);
        for (const bt of blastTiles) {
          drawTileHighlight(ctx, bt.x, bt.y, cam, 'rgba(218, 198, 72, 0.38)', '#ffe35c', 2.2);
        }
      } else {
        drawTileHighlight(ctx, hoverTile.x, hoverTile.y, cam, 'rgba(255, 100, 72, 0.30)', '#ff8c66', 2);
      }
    }
  }

  if (myTurn && sel && sel.alive && actionMode === 'place_trap') {
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        const tx = sel.x + dx;
        const ty = sel.y + dy;
        if (!inBounds(tx, ty, width, height)) continue;
        if (TERRAIN[tiles[ty][tx]].trappable) {
          drawTileHighlight(ctx, tx, ty, cam, 'rgba(240, 192, 68, 0.25)', '#ffd452', 1.8);
        }
      }
    }
  }

  if (myTurn && sel && sel.alive && actionMode === 'disarm_trap') {
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        const tx = sel.x + dx;
        const ty = sel.y + dy;
        if (!inBounds(tx, ty, width, height)) continue;
        if (!TERRAIN[tiles[ty][tx]].trappable) continue;
        const trap = getTrapAt(state, tx, ty);
        if (trap && trap.team === sel.team) continue;
        const known = trap && visibility.visibleTrapIds.has(trap.id);
        drawTileHighlight(
          ctx,
          tx,
          ty,
          cam,
          known ? 'rgba(82, 224, 192, 0.42)' : 'rgba(82, 224, 192, 0.16)',
          known ? '#66ffe0' : 'rgba(102, 255, 224, 0.55)',
          known ? 2.2 : 1.6
        );
      }
    }
  }

  if (hoverTile && inBounds(hoverTile.x, hoverTile.y, width, height)) {
    drawTileHighlight(ctx, hoverTile.x, hoverTile.y, cam, null, 'rgba(255, 255, 255, 0.72)', 2);
  }

  renderModeObjectives(false, visibility);

  if (myTurn && sel && sel.alive && actionMode === 'rotate' && hoverTile && inBounds(hoverTile.x, hoverTile.y, width, height)) {
    const pDir = dirFromDelta(hoverTile.x - sel.x, hoverTile.y - sel.y);
    if (pDir !== null) {
      drawFacingWedge(ctx, sel.x, sel.y, pDir, cam, {
        radius: 1.25,
        spread: 0.62,
        dashed: true,
        innerColor: 'rgba(255, 232, 110, 0.36)',
        outerColor: 'rgba(255, 232, 110, 0.06)',
        strokeColor: '#ffe86e',
        lineWidth: 2.2,
      });
    }
  }

  for (const trap of state.traps) {
    if (visibility.visibleTrapIds.has(trap.id)) {
      const col = trap.team === 'red' ? '#d1473f' : trap.team === 'blue' ? '#3f7fd4' : '#e8a838';
      drawTrapProp(ctx, trap.x, trap.y, cam, col);
    }
  }

  const visibleUnits = state.units.filter((u) => {
    if (!u.alive || u.deployed === false) return false;
    if (u.team === viewTeam) return true;
    return visibility.visibleEnemyIds.has(u.id) || effects.unitOverrides.has(u.id);
  });

  const drawItems = [];

  for (let gy = 0; gy < height; gy++) {
    for (let gx = 0; gx < width; gx++) {
      if (!state.explored[viewTeam][gy][gx]) continue;
      const tId = tiles[gy][gx];
      if (tId === 'bush' || tId === 'rock' || tId === 'tree') {
        drawItems.push({
          depth: gx + gy + (tId === 'bush' ? -0.05 : 0.05),
          kind: tId,
          gx,
          gy,
        });
      }
    }
  }

  for (const u of visibleUnits) {
    const ov = effects.unitOverrides.get(u.id);
    const dx = ov ? ov.x : u.x;
    const dy = ov ? ov.y : u.y;
    const lift = ov ? ov.hoverLift : 0;
    drawItems.push({
      depth: dx + dy + 0.02,
      kind: 'unit',
      unit: u,
      drawX: dx,
      drawY: dy,
      hoverLift: lift,
    });
  }

  drawItems.sort((a, b) => a.depth - b.depth);

  for (const item of drawItems) {
    if (item.kind === 'bush') {
      const unitInside = visibleUnits.some(
        (u) => Math.round(u.x) === item.gx && Math.round(u.y) === item.gy
      );
      drawBushProp(ctx, item.gx, item.gy, cam, unitInside ? 0.58 : 1);
    } else if (item.kind === 'rock') {
      drawRockProp(ctx, item.gx, item.gy, cam);
    } else if (item.kind === 'tree') {
      const unitBehind = visibleUnits.some(
        (u) =>
          u.x <= item.gx &&
          u.y <= item.gy &&
          item.gx - u.x <= 1 &&
          item.gy - u.y <= 1 &&
          !(u.x === item.gx && u.y === item.gy)
      );
      drawTreeProp(ctx, item.gx, item.gy, cam, unitBehind ? 0.45 : 1);
    } else if (item.kind === 'unit') {
      drawUnitSprite(ctx, item.unit, cam, {
        isSelected: Boolean(sel && item.unit.id === sel.id),
        isActiveTeam: item.unit.team === viewTeam,
        drawX: item.drawX,
        drawY: item.drawY,
        hoverLift: item.hoverLift,
        carryingFlagTeam: getCarriedFlagTeam(item.unit.id),
        allowOpportunityFire: state.allowOpportunityFire,
      });
    }
  }

  effects.renderWorldFX(ctx, cam);

  updateTooltip(visibility, reachable);
}

let lastFrameTime = performance.now();
function loop(now) {
  const dt = Math.min(50, now - lastFrameTime);
  lastFrameTime = now;
  renderFrame(dt);
  requestAnimationFrame(loop);
}

const resizeObserver = new ResizeObserver(() => resizeCanvas());
resizeObserver.observe(canvas.parentElement);
window.addEventListener('resize', resizeCanvas);

window.addEventListener('pointerdown', () => sound.unlock(), { passive: true });
window.addEventListener('keydown', () => sound.unlock(), { passive: true });

async function init() {
  resizeCanvas();
  ui.setMuted(sound.isMuted());
  await Promise.all([preloadSprites(ROSTER), sound.preloadAnimals()]);

  const urlParams = new URLSearchParams(window.location.search);
  const urlRoom = (urlParams.get('room') || '').trim().toUpperCase();
  const saved = onlineClient.getSavedSession();
  const resumeInfo = getLobbyResumeInfo();

  if (urlRoom && saved && saved.roomCode === urlRoom) {
    session.mode = 'online';
    session.localTeam = saved.team;
    session.roomCode = saved.roomCode;
    ui.showLobby(saved.roomCode, '', resumeInfo);
    ui.setLobbyBusy(true);
    try {
      const res = await onlineClient.joinRoom(saved.roomCode);
      session.localTeam = res.team;
      session.roomCode = res.roomCode;
      ui.hideLobby();
      ui.showToast(`Újracsatlakozva a(z) ${res.roomCode} szobához!`);
    } catch (err) {
      onlineClient.clearSavedSession();
      session.mode = 'lobby';
      session.localTeam = null;
      session.roomCode = null;
      ui.showLobby(urlRoom, err.message, getLobbyResumeInfo());
    }
  } else {
    ui.showLobby(urlRoom, '', resumeInfo);
  }

  refreshUI();
  requestAnimationFrame(loop);
}

init();
