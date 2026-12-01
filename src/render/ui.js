import { MAP_LIST, MAPS } from '../data/maps.js';
import { GAME_MODES, MODE_LIST } from '../data/modes.js';
import {
  BUDGET_OPTIONS,
  CLASSES,
  MAX_SQUAD_SIZE,
  TEAM_CATALOG,
  TEAM_INFO,
  getProgressiveUnitCost,
} from '../data/units.js';
import { AI_DIFFICULTIES } from '../ai/bot.js';
import { DIRS } from '../engine/types.js';
import { filterLogForViewer } from '../engine/visibilityFilter.js';
import { VictorySceneRenderer } from './victoryScene.js';

const MODE_HINTS = {
  move: 'Bal klikk egy zöld mezőre a lépéshez. Jobb klikkel bármelyik irányba fordulhatsz (1 AP/45°). Tab: következő harcos.',
  rotate: 'Kattints a pályára az új nézési irány kiválasztásához (1 AP / 45°).',
  snap: 'Gyors lövés mód: kattints egy célpontra a lövéshez (Pöffeteg vető üres mezőre is lőhető!).',
  aimed: 'Célzott lövés mód: magasabb pontosság több AP-ért.',
  melee: 'Közelharc mód: kattints egy szomszédos ellenséges egységre.',
  place_trap: 'Csapda lerakás mód: kattints a saját vagy szomszédos (nem vizes/sziklás) mezőre.',
  disarm_trap: 'Csapda semlegesítés mód: kattints egy saját vagy szomszédos mezőre (10 AP) — a felderített csapdák kéken villognak, de ismeretlen mező is átvizsgálható.',
};

const CLASS_SUMMARIES = {
  tank: '40 AP · 120 HP · Páncél 12/7/2<br/>Pöffeteg vető (2×2 AoE, 1/3) + Közelharc',
  scout: '55 AP · 75 HP · Látótáv 10<br/>Futás (-40% AP) · Makk pisztoly (5, ∞)',
  sniper: '45 AP · 70 HP · Repül · Lát osonót/csapdát (4)<br/>Som puska (1, ∞)',
  trapper: '50 AP · 85 HP · Osonás · 3 Csapda · Semlegesítés<br/>Áfonya pisztoly (3, ∞) + Közelharc',
};

export class TacticalUI {
  constructor(handlers) {
    this.handlers = handlers;
    this.turnPill = document.getElementById('turn-pill');
    this.teamBanner = document.getElementById('team-banner');
    this.objectivePill = document.getElementById('objective-pill');
    this.roomPill = document.getElementById('room-pill');
    this.presencePill = document.getElementById('presence-pill');
    this.setupWaitBanner = document.getElementById('setup-wait-banner');
    this.rosterStrip = document.getElementById('roster-strip');
    this.unitPanel = document.getElementById('unit-panel');
    this.actionPanel = document.getElementById('action-panel');
    this.combatLog = document.getElementById('combat-log');
    this.tooltip = document.getElementById('hover-tooltip');
    this.toast = document.getElementById('toast-banner');

    this.lobbyModal = document.getElementById('lobby-modal');
    this.lobbyAiDiffChips = document.getElementById('lobby-ai-diff-chips');
    this.btnResumeSolo = document.getElementById('btn-resume-solo');
    this.btnPlaySolo = document.getElementById('btn-play-solo');
    this.btnResumeHotseat = document.getElementById('btn-resume-hotseat');
    this.btnPlayHotseat = document.getElementById('btn-play-hotseat');
    this.btnResumeRoom = document.getElementById('btn-resume-room');
    this.btnCreateRoom = document.getElementById('btn-create-room');
    this.inputRoomCode = document.getElementById('input-room-code');
    this.btnJoinRoom = document.getElementById('btn-join-room');
    this.lobbyError = document.getElementById('lobby-error');

    this.roomModal = document.getElementById('room-modal');
    this.roomCodeDisplay = document.getElementById('room-code-display');
    this.btnCopyInvite = document.getElementById('btn-copy-invite');
    this.btnLeaveRoom = document.getElementById('btn-leave-room');
    this.roomSlotRed = document.getElementById('room-slot-red');
    this.roomSlotBlue = document.getElementById('room-slot-blue');
    this.roomConfigWrap = document.getElementById('room-config-wrap');
    this.roomMapChips = document.getElementById('room-map-chips');
    this.roomModeChips = document.getElementById('room-mode-chips');
    this.roomBudgetChips = document.getElementById('room-budget-chips');
    this.roomOppChips = document.getElementById('room-opp-chips');
    this.roomConfigDesc = document.getElementById('room-config-desc');
    this.roomConfigReadonly = document.getElementById('room-config-readonly');
    this.roomGuestWait = document.getElementById('room-guest-wait');
    this.btnRoomStartSetup = document.getElementById('btn-room-start-setup');
    this.btnRoomStartQuick = document.getElementById('btn-room-start-quick');

    this.shopModal = document.getElementById('shop-modal');
    this.shopTeamTag = document.getElementById('shop-team-tag');
    this.shopTitle = document.getElementById('shop-title');
    this.shopBudgetPill = document.getElementById('shop-budget-pill');
    this.shopCountPill = document.getElementById('shop-count-pill');
    this.shopConfigWrap = document.getElementById('shop-config-wrap');
    this.shopMapChips = document.getElementById('shop-map-chips');
    this.shopModeChips = document.getElementById('shop-mode-chips');
    this.shopBudgetChips = document.getElementById('shop-budget-chips');
    this.shopOppChips = document.getElementById('shop-opp-chips');
    this.shopConfigDesc = document.getElementById('shop-config-desc');
    this.shopConfigReadonly = document.getElementById('shop-config-readonly');
    this.shopCards = document.getElementById('shop-cards');
    this.shopSquad = document.getElementById('shop-squad');
    this.btnShopPreset = document.getElementById('btn-shop-preset');
    this.btnShopQuick = document.getElementById('btn-shop-quick');
    this.btnShopDone = document.getElementById('btn-shop-done');

    this.handoffCurtain = document.getElementById('handoff-curtain');
    this.handoffTag = document.getElementById('handoff-team-tag');
    this.handoffTitle = document.getElementById('handoff-title');
    this.handoffDesc = document.getElementById('handoff-desc');

    this.victoryModal = document.getElementById('victory-modal');
    this.victoryTag = document.getElementById('victory-team-tag');
    this.victoryTitle = document.getElementById('victory-title');
    this.victorySummary = document.getElementById('victory-summary');
    this.victoryStats = document.getElementById('victory-stats');
    this.btnVictoryLobby = document.getElementById('btn-victory-lobby');
    this.btnVictoryRestart = document.getElementById('btn-victory-restart');
    this.victoryScene = new VictorySceneRenderer(document.getElementById('victory-canvas'));
    this.victoryActive = false;

    this.helpModal = document.getElementById('help-modal');
    this.btnMute = document.getElementById('btn-mute');
    this.btnLobby = document.getElementById('btn-lobby');
    this.btnRestart = document.getElementById('btn-restart');

    document.getElementById('btn-start-turn').addEventListener('click', () => handlers.onStartTurn());
    this.btnVictoryRestart.addEventListener('click', () => handlers.onRestart());
    this.btnVictoryLobby.addEventListener('click', () => handlers.onGoLobby?.());
    document.getElementById('btn-victory-save').addEventListener('click', () => this.victoryScene.exportPng());
    this.btnRestart.addEventListener('click', () => handlers.onRestart());
    this.btnLobby.addEventListener('click', () => handlers.onGoLobby?.());
    document.getElementById('btn-center').addEventListener('click', () => handlers.onCenter());
    this.btnMute.addEventListener('click', () => handlers.onToggleMute());
    this.roomPill.addEventListener('click', () => handlers.onCopyInvite?.());
    document.getElementById('btn-help').addEventListener('click', () => this.helpModal.classList.remove('hidden'));
    document.getElementById('btn-close-help').addEventListener('click', () => this.helpModal.classList.add('hidden'));

    this.btnResumeSolo.addEventListener('click', () => handlers.onResumeSolo?.());
    this.btnPlaySolo.addEventListener('click', () => handlers.onPlaySolo?.());
    this.btnResumeHotseat.addEventListener('click', () => handlers.onResumeHotseat?.());
    this.btnPlayHotseat.addEventListener('click', () => handlers.onPlayHotseat?.());
    this.btnResumeRoom.addEventListener('click', () => handlers.onResumeRoom?.());
    this.btnCreateRoom.addEventListener('click', () => handlers.onCreateRoom?.());
    this.btnJoinRoom.addEventListener('click', () => handlers.onJoinRoom?.(this.inputRoomCode.value));
    this.inputRoomCode.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        handlers.onJoinRoom?.(this.inputRoomCode.value);
      }
    });

    this.btnCopyInvite.addEventListener('click', () => handlers.onCopyInvite?.());
    this.btnLeaveRoom.addEventListener('click', () => handlers.onLeaveRoom?.());
    this.btnRoomStartSetup.addEventListener('click', () => handlers.onRoomStartSetup?.());
    this.btnRoomStartQuick.addEventListener('click', () => handlers.onRoomStartQuick?.());

    this.btnShopPreset.addEventListener('click', () => handlers.onPresetSquad());
    this.btnShopQuick.addEventListener('click', () => handlers.onQuickBattle());
    this.btnShopDone.addEventListener('click', () => handlers.onFinishShop());
    this.toastTimer = null;
  }

  showLobby(prefillCode = '', errorMsg = '', resumeInfo = {}) {
    this.roomModal.classList.add('hidden');
    this.shopModal.classList.add('hidden');
    this.handoffCurtain.classList.add('hidden');
    this.victoryModal.classList.add('hidden');
    this.setupWaitBanner.classList.add('hidden');
    if (prefillCode) {
      this.inputRoomCode.value = String(prefillCode).toUpperCase();
    }
    const activeDiff = resumeInfo.aiDifficulty || 'normal';
    if (this.lobbyAiDiffChips) {
      this.lobbyAiDiffChips.innerHTML = '';
      for (const diff of Object.values(AI_DIFFICULTIES)) {
        const chip = document.createElement('button');
        chip.className = 'config-chip' + (diff.id === activeDiff ? ' active' : '');
        chip.textContent = diff.label;
        chip.addEventListener('click', () => this.handlers.onSelectAiDifficulty?.(diff.id));
        this.lobbyAiDiffChips.appendChild(chip);
      }
    }
    if (resumeInfo.soloLabel) {
      this.btnResumeSolo.textContent = `Folytatás: ${resumeInfo.soloLabel}`;
      this.btnResumeSolo.classList.remove('hidden');
    } else {
      this.btnResumeSolo.classList.add('hidden');
    }
    if (resumeInfo.hotseatLabel) {
      this.btnResumeHotseat.textContent = `Folytatás: ${resumeInfo.hotseatLabel}`;
      this.btnResumeHotseat.classList.remove('hidden');
    } else {
      this.btnResumeHotseat.classList.add('hidden');
    }
    if (resumeInfo.online?.roomCode) {
      const teamName = resumeInfo.online.team === 'red' ? 'Piros' : 'Kék';
      this.btnResumeRoom.textContent = `Folytatás: ${resumeInfo.online.roomCode} (${teamName})`;
      this.btnResumeRoom.classList.remove('hidden');
    } else {
      this.btnResumeRoom.classList.add('hidden');
    }
    this.setLobbyBusy(false, errorMsg);
    this.lobbyModal.classList.remove('hidden');
  }

  hideLobby() {
    this.lobbyModal.classList.add('hidden');
  }

  setLobbyBusy(busy, errorMsg = '') {
    this.btnResumeSolo.disabled = busy;
    this.btnPlaySolo.disabled = busy;
    this.btnResumeHotseat.disabled = busy;
    this.btnPlayHotseat.disabled = busy;
    this.btnResumeRoom.disabled = busy;
    this.btnCreateRoom.disabled = busy;
    this.btnJoinRoom.disabled = busy;
    this.inputRoomCode.disabled = busy;
    if (this.lobbyAiDiffChips) {
      for (const btn of this.lobbyAiDiffChips.querySelectorAll('button')) {
        btn.disabled = busy;
      }
    }
    if (errorMsg) {
      this.lobbyError.textContent = errorMsg;
      this.lobbyError.classList.remove('hidden');
    } else {
      this.lobbyError.textContent = '';
      this.lobbyError.classList.add('hidden');
    }
  }

  renderWaitingRoom(room, localTeam, busy = false) {
    this.lobbyModal.classList.add('hidden');
    this.shopModal.classList.add('hidden');
    this.handoffCurtain.classList.add('hidden');
    this.victoryModal.classList.add('hidden');
    this.setupWaitBanner.classList.add('hidden');
    this.roomModal.classList.remove('hidden');

    const isHost = localTeam === 'red';
    this.roomCodeDisplay.textContent = room.code || '-----';

    const redOnline = Boolean(room.presence?.red);
    const blueJoined = Boolean(room.guestId);
    const blueOnline = Boolean(room.presence?.blue);

    this.roomSlotRed.className = 'room-slot red';
    this.roomSlotRed.innerHTML = `<b>Piros csapat (Házigazda)</b>${isHost ? ' — Te' : ''}<br/>Állapot: <b style="color:${redOnline ? '#1f6d2e' : '#a92f28'}">${redOnline ? 'Csatlakozva' : 'Kapcsolat megszakadt'}</b>`;

    this.roomSlotBlue.className = 'room-slot blue';
    let blueStatus = '<span style="color:#6b5c49">Várakozás a csatlakozásra...</span>';
    if (blueJoined) {
      blueStatus = `<b style="color:${blueOnline ? '#1f6d2e' : '#a92f28'}">${blueOnline ? 'Csatlakozva' : 'Offline (újracsatlakozhat)'}</b>`;
    }
    this.roomSlotBlue.innerHTML = `<b>Kék csapat (Vendég)</b>${!isHost ? ' — Te' : ''}<br/>Állapot: ${blueStatus}`;

    const cfg = room.config || {
      mapId: 'tolgyes',
      modeId: 'elimination',
      startingBudget: 650,
      allowOpportunityFire: true,
    };
    const curMap = MAPS[cfg.mapId] || MAP_LIST[0];
    const curMode = GAME_MODES[cfg.modeId] || GAME_MODES.elimination;

    if (isHost) {
      this.roomConfigWrap.classList.remove('hidden');
      this.roomConfigReadonly.classList.add('hidden');

      this.roomMapChips.innerHTML = '';
      for (const m of MAP_LIST) {
        const chip = document.createElement('button');
        chip.className = 'config-chip' + (m.id === curMap.id ? ' active' : '');
        chip.textContent = m.name;
        chip.title = m.description;
        chip.disabled = busy;
        chip.addEventListener('click', () =>
          this.handlers.onUpdateRoomConfig?.({ ...cfg, mapId: m.id })
        );
        this.roomMapChips.appendChild(chip);
      }

      this.roomModeChips.innerHTML = '';
      for (const gm of MODE_LIST) {
        const chip = document.createElement('button');
        chip.className = 'config-chip' + (gm.id === curMode.id ? ' active' : '');
        chip.textContent = gm.name;
        chip.title = gm.description;
        chip.disabled = busy;
        chip.addEventListener('click', () =>
          this.handlers.onUpdateRoomConfig?.({ ...cfg, modeId: gm.id })
        );
        this.roomModeChips.appendChild(chip);
      }

      this.roomBudgetChips.innerHTML = '';
      for (const bOpt of BUDGET_OPTIONS) {
        const chip = document.createElement('button');
        chip.className = 'config-chip' + (bOpt === cfg.startingBudget ? ' active' : '');
        chip.textContent = `${bOpt}`;
        chip.disabled = busy;
        chip.addEventListener('click', () =>
          this.handlers.onUpdateRoomConfig?.({ ...cfg, startingBudget: bOpt })
        );
        this.roomBudgetChips.appendChild(chip);
      }

      this.roomOppChips.innerHTML = '';
      for (const opt of [
        { val: true, label: 'Bekapcsolva' },
        { val: false, label: 'Kikapcsolva' },
      ]) {
        const chip = document.createElement('button');
        chip.className = 'config-chip' + (opt.val === cfg.allowOpportunityFire ? ' active' : '');
        chip.textContent = opt.label;
        chip.disabled = busy;
        chip.addEventListener('click', () =>
          this.handlers.onUpdateRoomConfig?.({ ...cfg, allowOpportunityFire: opt.val })
        );
        this.roomOppChips.appendChild(chip);
      }

      this.roomConfigDesc.innerHTML = `<b>${curMap.name}:</b> ${curMap.description} · <b>${curMode.name}:</b> ${curMode.description}`;

      this.btnRoomStartSetup.classList.remove('hidden');
      this.btnRoomStartQuick.classList.remove('hidden');
      const canStart = blueJoined && !busy;
      this.btnRoomStartSetup.disabled = !canStart;
      this.btnRoomStartQuick.disabled = !canStart;
      this.roomGuestWait.textContent = blueJoined
        ? 'Mindkét játékos bent van — indíthatod a csatát!'
        : 'Várakozás a Kék játékos csatlakozására...';
    } else {
      this.roomConfigWrap.classList.add('hidden');
      this.roomConfigReadonly.classList.remove('hidden');
      this.roomConfigReadonly.innerHTML = `Pálya: <b>${curMap.name}</b> · Mód: <b>${curMode.name}</b> · Keret: <b>${cfg.startingBudget}</b> · Reakciótűz: <b>${cfg.allowOpportunityFire ? 'Be' : 'Ki'}</b>`;
      this.btnRoomStartSetup.classList.add('hidden');
      this.btnRoomStartQuick.classList.add('hidden');
      this.roomGuestWait.textContent = 'Várakozás a házigazdára a játék indításához...';
    }
  }

  hideWaitingRoom() {
    this.roomModal.classList.add('hidden');
  }

  setMuted(muted) {
    this.btnMute.textContent = muted ? '🔇 Néma' : '🔊 Hang';
  }

  showToast(msg) {
    this.toast.textContent = msg;
    this.toast.classList.remove('hidden');
    clearTimeout(this.toastTimer);
    this.toastTimer = setTimeout(() => {
      this.toast.classList.add('hidden');
    }, 2400);
  }

  hideTooltip() {
    this.tooltip.classList.add('hidden');
  }

  showTooltip(sx, sy, html) {
    this.tooltip.innerHTML = html;
    this.tooltip.classList.remove('hidden');
    const pad = 16;
    const rect = this.tooltip.getBoundingClientRect();
    const parent = this.tooltip.parentElement.getBoundingClientRect();
    let left = sx + pad;
    let top = sy + pad;
    if (left + rect.width > parent.width - 8) left = sx - rect.width - pad;
    if (top + rect.height > parent.height - 8) top = sy - rect.height - pad;
    this.tooltip.style.left = `${Math.max(8, left)}px`;
    this.tooltip.style.top = `${Math.max(8, top)}px`;
  }

  renderObjectivePill(state, viewTeam = state.activeTeam) {
    const mode = GAME_MODES[state.gameMode] || GAME_MODES.elimination;
    if (state.gameMode === 'ctf' && state.objectivesState?.flags) {
      const r = state.objectivesState.flags.red;
      const b = state.objectivesState.flags.blue;
      const fmt = (f) => (f.carrierId ? 'Elvitték' : f.atBase ? 'Bázison' : 'Eldobva');
      this.objectivePill.textContent = `Zászló · P: ${fmt(r)} · K: ${fmt(b)}`;
    } else if (state.gameMode === 'koth' && state.objectivesState?.scores) {
      const { scores, scoreTarget } = state.objectivesState;
      this.objectivePill.textContent = `Domb · P ${scores.red}/${scoreTarget} · K ${scores.blue}/${scoreTarget}`;
    } else if (state.gameMode === 'breakthrough') {
      if (state.phase === 'playing' || state.phase === 'victory') {
        const other = viewTeam === 'red' ? 'blue' : 'red';
        const targetZone = state.objectivesState?.targetZones?.[viewTeam] || state.map.deployZones?.[other];
        const myAlive = state.units.filter((u) => u.team === viewTeam && u.alive && u.deployed !== false && u.x >= 0);
        const enemyAlive = state.units.filter((u) => u.team === other && u.alive && u.deployed !== false && u.x >= 0);
        const inTarget = targetZone
          ? myAlive.filter((u) => u.x >= targetZone.minX && u.x <= targetZone.maxX && u.y >= targetZone.minY && u.y <= targetZone.maxY).length
          : 0;
        this.objectivePill.textContent = `Átjutás · Célban: ${inTarget}/${myAlive.length} (ell.: ${enemyAlive.length})`;
      } else {
        this.objectivePill.textContent = 'Átjutás · Ellenfél zónája';
      }
    } else {
      this.objectivePill.textContent = `Mód: ${mode.shortName}`;
    }
  }

  render(state, actionMode, isLocked, session = {}) {
    const isOnline = session.mode === 'online';
    const isSolo = session.mode === 'solo';
    const isSingleView = isOnline || isSolo;
    const viewTeam = isOnline && session.localTeam ? session.localTeam : isSolo ? 'red' : state.activeTeam;
    const isMyTurn = !isSingleView || session.isMyTurn !== false;
    const canAct = !isLocked && isMyTurn;
    const selectedUnitId = isSingleView
      ? session.selectedUnitId ?? state.selectedUnitId
      : state.selectedUnitId;

    if (isOnline && session.roomCode) {
      this.roomPill.textContent = `Szoba: ${session.roomCode}`;
      this.roomPill.classList.remove('hidden');
      this.presencePill.textContent = session.opponentOnline ? 'Ellenfél online' : 'Ellenfél offline';
      this.presencePill.className = `turn-pill presence-pill ${session.opponentOnline ? 'online' : 'offline'}`;
      this.btnRestart.classList.toggle('hidden', session.localTeam !== 'red');
    } else if (isSolo) {
      const diffLabel = (AI_DIFFICULTIES[session.aiDifficulty] || AI_DIFFICULTIES.normal).label;
      this.roomPill.classList.add('hidden');
      this.presencePill.textContent = `AI: ${diffLabel}`;
      this.presencePill.className = 'turn-pill presence-pill online';
      this.btnRestart.classList.remove('hidden');
    } else {
      this.roomPill.classList.add('hidden');
      this.presencePill.classList.add('hidden');
      this.btnRestart.classList.remove('hidden');
    }

    const team = TEAM_INFO[state.activeTeam];
    let teamSuffix = '';
    if (isOnline) {
      teamSuffix = state.activeTeam === session.localTeam ? ' (Te)' : ' (Ellenfél)';
    } else if (isSolo) {
      const diffLabel = (AI_DIFFICULTIES[session.aiDifficulty] || AI_DIFFICULTIES.normal).label;
      teamSuffix = state.activeTeam === 'red' ? ' (Te)' : ` (AI — ${diffLabel})`;
    }
    this.teamBanner.textContent = `${team.name}${teamSuffix}`;
    this.teamBanner.className = `team-banner ${state.activeTeam}`;
    this.renderObjectivePill(state, viewTeam);

    if (session.mode === 'lobby' || session.roomStatus === 'waiting') {
      this.shopModal.classList.add('hidden');
      this.handoffCurtain.classList.add('hidden');
      this.setupWaitBanner.classList.add('hidden');
      if (this.victoryActive) {
        this.victoryActive = false;
        this.victoryScene.stop();
      }
      this.victoryModal.classList.add('hidden');
      this.rosterStrip.innerHTML = '';
      this.unitPanel.innerHTML = '';
      this.actionPanel.innerHTML = '';
      this.combatLog.innerHTML = '';
      return;
    }

    if (isOnline && state.phase === 'deploy' && session.setupSubmitted) {
      this.setupWaitBanner.textContent = 'Felállás kész! Várakozás a másik csapat felállására...';
      this.setupWaitBanner.classList.remove('hidden');
    } else {
      this.setupWaitBanner.classList.add('hidden');
    }

    if (state.phase === 'shop') {
      this.turnPill.textContent = 'Toborzás';
      this.rosterStrip.innerHTML = '';
      this.unitPanel.innerHTML = '<div>Állítsd össze a csapatod!</div>';
      this.actionPanel.innerHTML = '';
      this.renderShop(state, session);
    } else if (state.phase === 'deploy') {
      this.shopModal.classList.add('hidden');
      this.turnPill.textContent = 'Felállás';
      this.renderDeployUI(state, session);
    } else {
      this.shopModal.classList.add('hidden');
      this.turnPill.textContent = `${state.turnNumber}. kör`;
      this.renderRoster(state, isLocked, viewTeam, selectedUnitId, isSingleView);
      this.renderSelectedUnit(state, selectedUnitId);
      this.renderActions(state, actionMode, !canAct, session, selectedUnitId);
    }

    this.renderLog(state, viewTeam, isSingleView);
    this.renderOverlays(state, session);
  }

  renderShop(state, session = {}) {
    const isOnline = session.mode === 'online';
    this.shopModal.classList.remove('hidden');
    const team = state.activeTeam;
    const teamInfo = TEAM_INFO[team];
    const teamUnits = state.units.filter((u) => u.team === team);
    const budget = state.budgets[team];

    this.shopTeamTag.textContent = teamInfo.name;
    this.shopTeamTag.className = `curtain-team-tag ${team}`;
    this.shopTitle.textContent = `${teamInfo.name} — Csapattoborzás`;
    this.shopBudgetPill.textContent = `${budget} aranymakk`;
    this.shopCountPill.textContent = `${teamUnits.length} / ${MAX_SQUAD_SIZE} harcos`;

    const curMap = MAPS[state.map.id] || MAP_LIST[0];
    const curMode = GAME_MODES[state.gameMode] || GAME_MODES.elimination;
    if (!isOnline && team === 'red') {
      this.shopConfigWrap.classList.remove('hidden');
      this.shopConfigReadonly.classList.add('hidden');

      this.shopMapChips.innerHTML = '';
      for (const m of MAP_LIST) {
        const chip = document.createElement('button');
        chip.className = 'config-chip' + (m.id === state.map.id ? ' active' : '');
        chip.textContent = m.name;
        chip.title = m.description;
        chip.addEventListener('click', () => this.handlers.onConfigureMatch({ mapId: m.id, modeId: state.gameMode }));
        this.shopMapChips.appendChild(chip);
      }

      this.shopModeChips.innerHTML = '';
      for (const gm of MODE_LIST) {
        const chip = document.createElement('button');
        chip.className = 'config-chip' + (gm.id === state.gameMode ? ' active' : '');
        chip.textContent = gm.name;
        chip.title = gm.description;
        chip.addEventListener('click', () => this.handlers.onConfigureMatch({ mapId: state.map.id, modeId: gm.id }));
        this.shopModeChips.appendChild(chip);
      }

      this.shopBudgetChips.innerHTML = '';
      for (const bOpt of BUDGET_OPTIONS) {
        const chip = document.createElement('button');
        chip.className = 'config-chip' + (bOpt === state.startingBudget ? ' active' : '');
        chip.textContent = `${bOpt}`;
        chip.addEventListener('click', () =>
          this.handlers.onConfigureMatch({ mapId: state.map.id, modeId: state.gameMode, startingBudget: bOpt })
        );
        this.shopBudgetChips.appendChild(chip);
      }

      this.shopOppChips.innerHTML = '';
      for (const opt of [
        { val: true, label: 'Bekapcsolva' },
        { val: false, label: 'Kikapcsolva' },
      ]) {
        const chip = document.createElement('button');
        chip.className = 'config-chip' + (opt.val === state.allowOpportunityFire ? ' active' : '');
        chip.textContent = opt.label;
        chip.addEventListener('click', () =>
          this.handlers.onConfigureMatch({
            mapId: state.map.id,
            modeId: state.gameMode,
            allowOpportunityFire: opt.val,
          })
        );
        this.shopOppChips.appendChild(chip);
      }

      this.shopConfigDesc.innerHTML = `<b>${curMap.name}:</b> ${curMap.description} · <b>${curMode.name}:</b> ${curMode.description}`;
    } else {
      this.shopConfigWrap.classList.add('hidden');
      this.shopConfigReadonly.classList.remove('hidden');
      this.shopConfigReadonly.innerHTML = `Pálya: <b>${curMap.name}</b> · Mód: <b>${curMode.name}</b> · Keret: <b>${state.startingBudget}</b> · Reakciótűz: <b>${state.allowOpportunityFire ? 'Be' : 'Ki'}</b>`;
    }

    this.shopCards.innerHTML = '';
    for (const tpl of TEAM_CATALOG[team]) {
      const cls = CLASSES[tpl.classId];
      const ownedCount = teamUnits.filter((u) => u.classId === tpl.classId).length;
      const curCost = getProgressiveUnitCost(tpl.classId, ownedCount);
      const nextCost = getProgressiveUnitCost(tpl.classId, ownedCount + 1);
      const canBuy = teamUnits.length < MAX_SQUAD_SIZE && budget >= curCost;

      const card = document.createElement('div');
      card.className = 'unit-shop-card';
      card.innerHTML = `
        <div class="unit-shop-top">
          <img src="${tpl.sprite}" alt="${tpl.name}" />
          <div>
            <div class="unit-shop-name">${tpl.name}</div>
            <div class="unit-shop-role">${cls.label}${ownedCount > 0 ? ` (${ownedCount} db)` : ''}</div>
          </div>
        </div>
        <div class="unit-shop-desc">${CLASS_SUMMARIES[tpl.classId]}</div>
        <div class="unit-shop-price-row">
          <span>Ár most: <b>${curCost}</b></span>
          <span>Következő: ${nextCost}</span>
        </div>
      `;

      const buyBtn = document.createElement('button');
      buyBtn.className = 'unit-shop-buy';
      buyBtn.disabled = !canBuy;
      buyBtn.textContent = `+ Felvétel (${curCost} makk)`;
      buyBtn.addEventListener('click', () => this.handlers.onBuyUnit(tpl.classId));
      card.appendChild(buyBtn);
      this.shopCards.appendChild(card);
    }

    this.shopSquad.innerHTML = '';
    if (teamUnits.length === 0) {
      this.shopSquad.innerHTML = '<span style="font-size:12px;color:#5a4b3a">Még nincs felvett harcos.</span>';
    } else {
      for (const u of teamUnits) {
        const pill = document.createElement('button');
        pill.className = 'squad-pill';
        pill.title = 'Kattints a törléshez (visszatérítés)';
        pill.innerHTML = `<img src="${u.sprite}" alt="${u.name}" /><span>${u.name}</span><span style="color:#a92f28">×</span>`;
        pill.addEventListener('click', () => this.handlers.onRemoveBoughtUnit(u.id));
        this.shopSquad.appendChild(pill);
      }
    }

    this.btnShopQuick.classList.toggle('hidden', isOnline || team !== 'red');
    this.btnShopDone.disabled = teamUnits.length === 0;
  }

  renderDeployUI(state, session = {}) {
    const isOnline = session.mode === 'online';
    const setupSubmitted = Boolean(session.setupSubmitted);
    const team = state.activeTeam;
    const teamUnits = state.units.filter((u) => u.team === team);
    const allPlaced = teamUnits.length > 0 && teamUnits.every((u) => u.deployed);

    this.rosterStrip.innerHTML = '';
    teamUnits.forEach((u, idx) => {
      const btn = document.createElement('button');
      btn.className = 'roster-chip';
      if (u.id === state.deploySelectedUnitId) btn.classList.add('selected');
      btn.disabled = setupSubmitted;
      btn.title = `[${idx + 1}] ${u.name} (${u.classLabel})`;
      btn.innerHTML = `
        <img src="${u.sprite}" alt="${u.name}" />
        <div class="chip-meta">
          <span class="chip-name">${idx + 1}. ${u.name}</span>
          <span class="deploy-status-tag ${u.deployed ? 'placed' : 'pending'}">
            ${u.deployed ? `Lerakva (${u.x},${u.y})` : 'Nincs lerakva'}
          </span>
        </div>
      `;
      btn.addEventListener('click', () => this.handlers.onSelectDeployUnit(u.id));
      this.rosterStrip.appendChild(btn);
    });

    const sel = teamUnits.find((u) => u.id === state.deploySelectedUnitId) || teamUnits[0];
    if (sel) {
      const dirName = DIRS[((sel.facing % 8) + 8) % 8].name;
      this.unitPanel.innerHTML = `
        <img class="unit-portrait" src="${sel.sprite}" alt="${sel.name}" />
        <div class="unit-stats">
          <div class="unit-title-row">
            <span class="unit-name">${sel.name}</span>
            <span class="unit-class">${sel.classLabel}</span>
          </div>
          <div class="unit-subline" style="margin-top:6px">
            Állapot: <b>${sel.deployed ? `Lerakva (${sel.x},${sel.y})` : 'Kattints a zónába!'}</b><br/>
            Kezdő irány: <b>${dirName}</b> (jobb klikkel ingyen forgatható)
          </div>
        </div>
      `;
    }

    const row = document.createElement('div');
    row.className = 'action-buttons';

    const autoBtn = document.createElement('button');
    autoBtn.className = 'act-btn';
    autoBtn.disabled = setupSubmitted;
    autoBtn.textContent = 'Automatikus felállás';
    autoBtn.addEventListener('click', () => this.handlers.onAutoDeploy());
    row.appendChild(autoBtn);

    const doneBtn = document.createElement('button');
    doneBtn.className = 'act-btn end-turn';
    doneBtn.disabled = !allPlaced || setupSubmitted;
    if (isOnline) {
      doneBtn.textContent = setupSubmitted ? 'Várakozás a másik csapatra...' : 'Felállás kész! [Enter]';
    } else if (session.mode === 'solo') {
      doneBtn.textContent = 'Felállás kész → Csata az AI ellen! [Enter]';
    } else {
      doneBtn.textContent = team === 'red' ? 'Felállás kész → Kék csapat [Enter]' : 'Felállás kész → Csata! [Enter]';
    }
    doneBtn.addEventListener('click', () => this.handlers.onFinishDeploy());
    row.appendChild(doneBtn);

    const hint = document.createElement('div');
    hint.className = 'action-hint';
    hint.textContent = setupSubmitted
      ? 'A csapatod készen áll! Amint a másik játékos is végzett, indul az 1. kör.'
      : 'Bal klikk: egység lerakása / áthelyezése a kijelölt zónán belül. Jobb klikk: iránybeállítás (0 AP). Tab: következő harcos.';

    this.actionPanel.innerHTML = '';
    this.actionPanel.appendChild(row);
    this.actionPanel.appendChild(hint);
  }

  renderRoster(state, isAnimating, viewTeam = state.activeTeam, selectedUnitId = state.selectedUnitId, allowInspect = false) {
    const teamUnits = state.units.filter((u) => u.team === viewTeam);
    this.rosterStrip.innerHTML = '';
    teamUnits.forEach((u, idx) => {
      const btn = document.createElement('button');
      btn.className = 'roster-chip';
      if (u.id === selectedUnitId) btn.classList.add('selected');
      if (!u.alive) btn.classList.add('dead');
      btn.disabled = !u.alive || (isAnimating && !allowInspect);
      btn.title = `[${idx + 1}] ${u.name} (${u.classLabel})`;
      btn.innerHTML = `
        <img src="${u.sprite}" alt="${u.name}" />
        <div class="chip-meta">
          <span class="chip-name">${idx + 1}. ${u.name}</span>
          <span class="chip-nums">${u.alive ? `HP ${u.hp} · AP ${u.ap}` : 'KIÜTVE'}</span>
        </div>
      `;
      btn.addEventListener('click', () => this.handlers.onSelectUnit(u.id));
      this.rosterStrip.appendChild(btn);
    });
  }

  renderSelectedUnit(state, selectedUnitId = state.selectedUnitId) {
    const u = state.units.find((x) => x.id === selectedUnitId);
    if (!u) {
      this.unitPanel.innerHTML = '<div>Nincs kiválasztott egység.</div>';
      return;
    }

    const hpPct = Math.round((u.hp / u.maxHp) * 100);
    const apPct = Math.round((u.ap / u.maxAp) * 100);
    const reserveText = u.weapon.infiniteReserve ? '∞' : `${u.reserveAmmo}`;
    const trapText = u.maxTraps > 0 ? ` · Csapda: <b>${u.trapsRemaining}/${u.maxTraps}</b>` : '';
    const dirName = DIRS[((u.facing % 8) + 8) % 8].name;
    let oppLabel = 'KIKAPCSOLVA';
    if (state.allowOpportunityFire) {
      if (!u.overwatch) oppLabel = 'KI [O]';
      else if (u.opportunityFiredThisTurn) oppLabel = 'MÁR LŐTT';
      else if (!u.isSprinting && u.ammo > 0 && u.ap >= u.weapon.snapAp) oppLabel = 'KÉSZ';
      else oppLabel = 'NINCS (AP/töltény)';
    }

    this.unitPanel.innerHTML = `
      <img class="unit-portrait" src="${u.sprite}" alt="${u.name}" />
      <div class="unit-stats">
        <div class="unit-title-row">
          <span class="unit-name">${u.name}</span>
          <span class="unit-class">${u.classLabel}</span>
        </div>
        <div class="stat-bars">
          <div class="bar-box">
            <div class="bar-fill hp" style="width:${hpPct}%"></div>
            <div class="bar-label">HP ${u.hp}/${u.maxHp}</div>
          </div>
          <div class="bar-box">
            <div class="bar-fill ap" style="width:${apPct}%"></div>
            <div class="bar-label">AP ${u.ap}/${u.maxAp}</div>
          </div>
        </div>
        <div class="unit-subline">
          <b>${u.weapon.name}</b>: ${u.ammo}/${u.weapon.magSize} (tart.: ${reserveText})${trapText}<br/>
          Páncél E${u.armor.front}/O${u.armor.side}/H${u.armor.back} · Nézet: <b>${dirName}</b> · Őrtűz: <b>${oppLabel}</b>
        </div>
      </div>
    `;
  }

  renderActions(state, actionMode, isLocked, session = {}, selectedUnitId = state.selectedUnitId) {
    const isSingleView = session.mode === 'online' || session.mode === 'solo';
    const isOpponentTurn = isSingleView && session.isMyTurn === false;
    const waitHint =
      session.mode === 'solo'
        ? `⏳ A Kék AI (${(AI_DIFFICULTIES[session.aiDifficulty] || AI_DIFFICULTIES.normal).label}) lép... Saját egységeidet megvizsgálhatod.`
        : `⏳ Az ellenfél (${TEAM_INFO[state.activeTeam].name}) lép... Saját egységeidet megvizsgálhatod.`;
    const u = state.units.find((x) => x.id === selectedUnitId);
    if (!u || !u.alive) {
      this.actionPanel.innerHTML = isOpponentTurn
        ? `<div class="action-hint">${waitHint}</div>`
        : '';
      return;
    }

    const w = u.weapon;
    const canReload =
      !isLocked &&
      u.ammo < w.magSize &&
      u.ap >= w.reloadAp &&
      (w.infiniteReserve || (u.reserveAmmo ?? 0) > 0);

    const buttons = [
      {
        id: 'move',
        label: 'Mozgás [M]',
        ap: u.canFly ? `${u.flyAp}` : 'Terep',
        active: actionMode === 'move',
        disabled: isLocked || u.ap <= 0,
        onClick: () => this.handlers.onSetMode('move'),
      },
      {
        id: 'rotate',
        label: 'Fordulás [R]',
        ap: '1/45°',
        active: actionMode === 'rotate',
        disabled: isLocked || u.ap < 1,
        onClick: () => this.handlers.onSetMode('rotate'),
      },
      {
        id: 'snap',
        label: 'Gyors lövés [Q]',
        ap: `${w.snapAp}`,
        active: actionMode === 'snap',
        disabled: isLocked || u.ammo <= 0 || u.ap < w.snapAp,
        onClick: () => this.handlers.onSetMode('snap'),
      },
      {
        id: 'aimed',
        label: 'Célzott lövés [W]',
        ap: `${w.aimedAp}`,
        active: actionMode === 'aimed',
        disabled: isLocked || u.ammo <= 0 || u.ap < w.aimedAp,
        onClick: () => this.handlers.onSetMode('aimed'),
      },
    ];

    if (u.melee) {
      buttons.push({
        id: 'melee',
        label: `${u.meleeName || 'Közelharc'} [E]`,
        ap: `${u.melee.ap}`,
        active: actionMode === 'melee',
        disabled: isLocked || u.ap < u.melee.ap,
        onClick: () => this.handlers.onSetMode('melee'),
      });
    }

    buttons.push({
      id: 'reload',
      label: 'Újratöltés [F]',
      ap: `${w.reloadAp}`,
      active: false,
      disabled: !canReload,
      onClick: () => this.handlers.onReload(),
    });

    if (u.canRun) {
      buttons.push({
        id: 'sprint',
        label: u.isSprinting ? 'Futás aktív' : 'Futás [C]',
        ap: '-40% AP',
        active: u.isSprinting,
        disabled: isLocked || u.isSprinting,
        onClick: () => this.handlers.onToggleSprint(),
      });
    }

    if (u.canSneak) {
      buttons.push({
        id: 'sneak',
        label: u.isSneaking ? 'Osonás ki [C]' : 'Osonás [C]',
        ap: u.isSneaking ? '0' : `${u.sneakEnterAp}`,
        active: u.isSneaking,
        disabled: isLocked || (!u.isSneaking && (u.ap < u.sneakEnterAp || u.stealthRevealed)),
        onClick: () => this.handlers.onToggleSneak(),
      });
    }

    if (state.allowOpportunityFire) {
      buttons.push({
        id: 'overwatch',
        label: u.overwatch ? 'Őrtűz: BE [O]' : 'Őrtűz: KI [O]',
        ap: '0',
        active: u.overwatch,
        disabled: isLocked,
        onClick: () => this.handlers.onToggleOverwatch(),
      });
    }

    if (u.maxTraps > 0) {
      buttons.push({
        id: 'place_trap',
        label: `Csapda (${u.trapsRemaining}) [T]`,
        ap: `${u.trapAp}`,
        active: actionMode === 'place_trap',
        disabled: isLocked || u.trapsRemaining <= 0 || u.ap < u.trapAp,
        onClick: () => this.handlers.onSetMode('place_trap'),
      });
    }

    if (u.canDisarmTrap) {
      buttons.push({
        id: 'disarm_trap',
        label: 'Semlegesítés [G]',
        ap: `${u.disarmTrapAp}`,
        active: actionMode === 'disarm_trap',
        disabled: isLocked || u.ap < u.disarmTrapAp,
        onClick: () => this.handlers.onSetMode('disarm_trap'),
      });
    }

    const row = document.createElement('div');
    row.className = 'action-buttons';
    for (const b of buttons) {
      const btn = document.createElement('button');
      btn.className = 'act-btn' + (b.active ? ' active' : '');
      btn.disabled = b.disabled;
      btn.innerHTML = `${b.label} <span class="ap-tag">${b.ap}</span>`;
      btn.addEventListener('click', b.onClick);
      row.appendChild(btn);
    }

    const endBtn = document.createElement('button');
    endBtn.className = 'act-btn end-turn';
    endBtn.disabled = isLocked;
    endBtn.textContent = 'Kör vége [Enter]';
    endBtn.addEventListener('click', () => this.handlers.onEndTurn());
    row.appendChild(endBtn);

    const hint = document.createElement('div');
    hint.className = 'action-hint';
    if (isOpponentTurn) {
      hint.textContent = waitHint;
    } else {
      hint.textContent = MODE_HINTS[actionMode] || '';
    }

    this.actionPanel.innerHTML = '';
    this.actionPanel.appendChild(row);
    this.actionPanel.appendChild(hint);
  }

  renderLog(state, viewTeam = state.activeTeam, isSingleView = false) {
    const visibleLog = filterLogForViewer(state, viewTeam, isSingleView);
    const recent = visibleLog.slice(-24).reverse();
    this.combatLog.innerHTML = recent
      .map((line) => `<div class="log-line">${line}</div>`)
      .join('');
  }

  renderOverlays(state, session = {}) {
    const isOnline = session.mode === 'online';
    const isSingleView = isOnline || session.mode === 'solo';
    if (state.phase === 'handoff' && !isSingleView) {
      const info = TEAM_INFO[state.activeTeam];
      this.handoffTag.textContent = info.name;
      this.handoffTag.className = `curtain-team-tag ${state.activeTeam}`;

      if (state.nextPhaseAfterHandoff === 'shop') {
        this.handoffTitle.textContent = `${info.name} — Csapattoborzás`;
        this.handoffDesc.textContent = `Add át az irányítást a ${info.name}nak! Most állítja össze és helyezi el a harcosait titokban.`;
      } else if (state.turnNumber === 1 && state.setupDone?.blue) {
        this.handoffTitle.textContent = `1. kör — ${info.name} kezd!`;
        this.handoffDesc.textContent = `Mindkét csapat felállt! Add át a gépet a ${info.name}nak a csata indításához.`;
      } else {
        this.handoffTitle.textContent = `${state.turnNumber}. kör — ${info.name} következik`;
        this.handoffDesc.textContent = 'Add át az egeret/gépet a másik játékosnak, hogy ne lássa az elrejtett csapdákat és az erdő ködét.';
      }
      this.handoffCurtain.classList.remove('hidden');
    } else {
      this.handoffCurtain.classList.add('hidden');
    }

    if (state.phase === 'victory') {
      const info = TEAM_INFO[state.winner];
      this.victoryTag.textContent = info.name;
      this.victoryTag.className = `curtain-team-tag ${state.winner}`;
      this.victoryTitle.textContent = `${info.name} győzött!`;
      const modeName = (GAME_MODES[state.gameMode] || GAME_MODES.elimination).name;
      const kothLine =
        state.gameMode === 'koth' && state.objectivesState?.scores
          ? ` · Domb pontok: P ${state.objectivesState.scores.red} – K ${state.objectivesState.scores.blue}`
          : '';
      this.victorySummary.textContent = `${modeName} — A csata a ${state.turnNumber}. körben ért véget.`;
      const survivors = state.units
        .filter((u) => u.team === state.winner && u.alive)
        .map((u) => u.name)
        .join(', ');
      const fallen = state.units
        .filter((u) => u.team === state.winner && !u.alive)
        .map((u) => u.name)
        .join(', ');
      this.victoryStats.innerHTML = `
        <b>Túlélők:</b> ${survivors || '—'}${fallen ? ` · <b>Elesettek:</b> ${fallen}` : ''}<br/>
        <b>Kiváltott reakciótüzek:</b> ${state.stats.opportunityShots} ·
        <b>Aktivált csapdák:</b> ${state.stats.trapsSprung}${kothLine}
      `;

      if (isOnline) {
        const isHost = session.localTeam === 'red';
        this.btnVictoryLobby.classList.remove('hidden');
        this.btnVictoryRestart.textContent = isHost ? 'Visszavágó (új meccs)' : 'Várakozás a házigazdára...';
        this.btnVictoryRestart.disabled = !isHost;
      } else {
        this.btnVictoryLobby.classList.add('hidden');
        this.btnVictoryRestart.textContent = 'Új meccs indítása';
        this.btnVictoryRestart.disabled = false;
      }

      this.victoryModal.classList.remove('hidden');
      if (!this.victoryActive) {
        this.victoryActive = true;
        this.victoryScene.start(state);
      }
    } else {
      if (this.victoryActive) {
        this.victoryActive = false;
        this.victoryScene.stop();
      }
      this.victoryModal.classList.add('hidden');
    }
  }
}
