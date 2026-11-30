import { FIREBASE_CONFIG } from './firebaseConfig.js';

const PLAYER_ID_KEY = 'erdo_player_id';
const SESSION_KEY = 'erdo_online_session';
const ROOM_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

const FB_APP_URL = 'https://www.gstatic.com/firebasejs/10.14.1/firebase-app.js';
const FB_DB_URL = 'https://www.gstatic.com/firebasejs/10.14.1/firebase-database.js';

let fbPromise = null;

async function ensureFirebase() {
  if (!fbPromise) {
    fbPromise = Promise.all([import(FB_APP_URL), import(FB_DB_URL)]).then(([appMod, dbMod]) => {
      const existing = appMod.getApps();
      const app = existing.length > 0 ? existing[0] : appMod.initializeApp(FIREBASE_CONFIG);
      const db = dbMod.getDatabase(app);
      return { app, db, dbMod };
    });
  }
  return fbPromise;
}

export function getOrCreatePlayerId(storage = null) {
  try {
    const store = storage || (typeof localStorage !== 'undefined' ? localStorage : null);
    if (!store) {
      return `p_${Math.random().toString(36).slice(2)}_${Date.now().toString(36)}`;
    }
    let pid = store.getItem(PLAYER_ID_KEY);
    if (!pid) {
      pid =
        typeof crypto !== 'undefined' && crypto.randomUUID
          ? crypto.randomUUID()
          : `p_${Math.random().toString(36).slice(2)}_${Date.now().toString(36)}`;
      store.setItem(PLAYER_ID_KEY, pid);
    }
    return pid;
  } catch {
    return `p_${Math.random().toString(36).slice(2)}_${Date.now().toString(36)}`;
  }
}

export function generateRoomCode(length = 5) {
  let code = '';
  for (let i = 0; i < length; i++) {
    code += ROOM_CHARS[Math.floor(Math.random() * ROOM_CHARS.length)];
  }
  return code;
}

export function translateFirebaseError(err) {
  const msg = String(err?.message || err || '');
  const code = String(err?.code || '');
  if (code.includes('PERMISSION_DENIED') || msg.toLowerCase().includes('permission_denied')) {
    return 'Firebase hozzáférés megtagadva — ellenőrizd a Realtime Database szabályokat (Rules)!';
  }
  if (
    msg.toLowerCase().includes('network') ||
    msg.toLowerCase().includes('offline') ||
    msg.toLowerCase().includes('failed to fetch')
  ) {
    return 'Hálózati hiba: nem érhető el a Firebase szerver.';
  }
  return msg || 'Ismeretlen hálózati hiba történt.';
}

function setRoomUrlParam(roomCode) {
  try {
    const url = new URL(window.location.href);
    if (roomCode) url.searchParams.set('room', roomCode);
    else url.searchParams.delete('room');
    window.history.replaceState({}, '', url.toString());
  } catch {
    // Ignore history errors in restricted environments
  }
}

export class OnlineRoomClient {
  constructor({ onRoomUpdate, onConnectionChange, onError } = {}) {
    this.onRoomUpdate = onRoomUpdate || (() => {});
    this.onConnectionChange = onConnectionChange || (() => {});
    this.onError = onError || (() => {});

    this.playerId = getOrCreatePlayerId();
    this.roomCode = null;
    this.team = null;
    this.unsubRoom = null;
    this.unsubConn = null;
    this.activeDisconnect = null;
  }

  getSavedSession() {
    try {
      const raw = localStorage.getItem(SESSION_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      if (parsed?.roomCode && parsed?.team) return parsed;
      return null;
    } catch {
      return null;
    }
  }

  saveSession(roomCode, team) {
    try {
      localStorage.setItem(
        SESSION_KEY,
        JSON.stringify({ roomCode, team, playerId: this.playerId, updatedAt: Date.now() })
      );
    } catch {
      // Ignore storage errors
    }
  }

  clearSavedSession() {
    try {
      localStorage.removeItem(SESSION_KEY);
    } catch {
      // Ignore storage errors
    }
  }

  async attachSubscriptions(roomCode, team) {
    const { db, dbMod } = await ensureFirebase();
    const { ref, onValue, set, onDisconnect } = dbMod;

    await this.detachListeners();
    this.roomCode = roomCode;
    this.team = team;
    this.saveSession(roomCode, team);
    setRoomUrlParam(roomCode);

    const presenceRef = ref(db, `rooms/${roomCode}/presence/${team}`);
    const connectedRef = ref(db, '.info/connected');
    this.unsubConn = onValue(connectedRef, (snap) => {
      const connected = Boolean(snap.val());
      this.onConnectionChange(connected);
      if (connected) {
        const disc = onDisconnect(presenceRef);
        this.activeDisconnect = disc;
        disc.set(false).catch(() => {});
        set(presenceRef, true).catch(() => {});
      }
    });

    const roomRef = ref(db, `rooms/${roomCode}`);
    this.unsubRoom = onValue(
      roomRef,
      (snap) => {
        const val = snap.val();
        if (!val) {
          this.onError('A szoba megszűnt.');
          return;
        }
        this.onRoomUpdate(val);
      },
      (err) => {
        this.onError(translateFirebaseError(err));
      }
    );
  }

  async detachListeners() {
    if (this.unsubRoom) {
      this.unsubRoom();
      this.unsubRoom = null;
    }
    if (this.unsubConn) {
      this.unsubConn();
      this.unsubConn = null;
    }
    if (this.activeDisconnect) {
      try {
        await this.activeDisconnect.cancel();
      } catch {
        // Ignore cancel errors
      }
      this.activeDisconnect = null;
    }
  }

  async createRoom(initialConfig) {
    try {
      const { db, dbMod } = await ensureFirebase();
      const { ref, get, set } = dbMod;

      let chosenCode = null;
      for (let attempt = 0; attempt < 8; attempt++) {
        const candidate = generateRoomCode(5);
        const existing = await get(ref(db, `rooms/${candidate}/code`));
        if (!existing.exists()) {
          chosenCode = candidate;
          break;
        }
      }
      if (!chosenCode) {
        throw new Error('Nem sikerült szabad szobakódot találni, próbáld újra.');
      }

      const now = Date.now();
      const roomPayload = {
        code: chosenCode,
        createdAt: now,
        updatedAt: now,
        status: 'waiting',
        hostId: this.playerId,
        guestId: null,
        presence: { red: true, blue: false },
        config: {
          mapId: initialConfig.mapId || 'tolgyes',
          modeId: initialConfig.modeId || 'elimination',
          startingBudget: initialConfig.startingBudget ?? 650,
          allowOpportunityFire: initialConfig.allowOpportunityFire ?? true,
        },
        setups: {
          red: { ready: false, unitsJson: '' },
          blue: { ready: false, unitsJson: '' },
        },
        seq: 0,
        actorTeam: null,
        stateJson: '',
        lastEventsJson: '[]',
      };

      await set(ref(db, `rooms/${chosenCode}`), roomPayload);
      await this.attachSubscriptions(chosenCode, 'red');
      this.onRoomUpdate(roomPayload);
      return { roomCode: chosenCode, team: 'red' };
    } catch (err) {
      throw new Error(translateFirebaseError(err));
    }
  }

  async joinRoom(rawCode) {
    const code = String(rawCode || '')
      .trim()
      .toUpperCase()
      .replace(/[^A-Z0-9]/g, '');
    if (!code) {
      throw new Error('Add meg a szobakódot!');
    }

    try {
      const { db, dbMod } = await ensureFirebase();
      const { ref, get, runTransaction } = dbMod;

      const roomRef = ref(db, `rooms/${code}`);
      const snap = await get(roomRef);
      if (!snap.exists()) {
        throw new Error(`Nem található ilyen szobakód: ${code}`);
      }
      const room = snap.val();

      let assignedTeam = null;
      if (room.hostId === this.playerId) {
        assignedTeam = 'red';
      } else if (room.guestId === this.playerId) {
        assignedTeam = 'blue';
      } else if (!room.guestId) {
        const tx = await runTransaction(ref(db, `rooms/${code}/guestId`), (current) => {
          if (!current || current === this.playerId) return this.playerId;
          return undefined;
        });
        if (!tx.committed) {
          throw new Error('Ez a szoba már betelt (2/2 játékos).');
        }
        assignedTeam = 'blue';
      } else {
        throw new Error('Ez a szoba már betelt (2/2 játékos).');
      }

      await this.attachSubscriptions(code, assignedTeam);
      const freshSnap = await get(roomRef);
      if (freshSnap.exists()) {
        this.onRoomUpdate(freshSnap.val());
      }
      return { roomCode: code, team: assignedTeam };
    } catch (err) {
      throw new Error(translateFirebaseError(err));
    }
  }

  async updateConfig(config) {
    if (!this.roomCode) return;
    try {
      const { db, dbMod } = await ensureFirebase();
      await dbMod.update(dbMod.ref(db, `rooms/${this.roomCode}`), {
        config,
        updatedAt: Date.now(),
      });
    } catch (err) {
      throw new Error(translateFirebaseError(err));
    }
  }

  async startSetup(config) {
    if (!this.roomCode) return;
    try {
      const { db, dbMod } = await ensureFirebase();
      await dbMod.update(dbMod.ref(db, `rooms/${this.roomCode}`), {
        status: 'setup',
        config,
        setups: {
          red: { ready: false, unitsJson: '' },
          blue: { ready: false, unitsJson: '' },
        },
        seq: 0,
        actorTeam: null,
        stateJson: '',
        lastEventsJson: '[]',
        updatedAt: Date.now(),
      });
    } catch (err) {
      throw new Error(translateFirebaseError(err));
    }
  }

  async startQuickBattle(initialState) {
    if (!this.roomCode) return;
    try {
      const { db, dbMod } = await ensureFirebase();
      await dbMod.update(dbMod.ref(db, `rooms/${this.roomCode}`), {
        status: 'playing',
        seq: 1,
        actorTeam: 'red',
        stateJson: JSON.stringify(initialState),
        lastEventsJson: '[]',
        updatedAt: Date.now(),
      });
    } catch (err) {
      throw new Error(translateFirebaseError(err));
    }
  }

  async submitSetup(team, units) {
    if (!this.roomCode) return;
    try {
      const { db, dbMod } = await ensureFirebase();
      await dbMod.set(dbMod.ref(db, `rooms/${this.roomCode}/setups/${team}`), {
        ready: true,
        unitsJson: JSON.stringify(units),
        submittedAt: Date.now(),
      });
    } catch (err) {
      throw new Error(translateFirebaseError(err));
    }
  }

  async launchBattleFromSetups(battleState) {
    if (!this.roomCode) return;
    try {
      const { db, dbMod } = await ensureFirebase();
      await dbMod.update(dbMod.ref(db, `rooms/${this.roomCode}`), {
        status: 'playing',
        seq: 1,
        actorTeam: 'red',
        stateJson: JSON.stringify(battleState),
        lastEventsJson: '[]',
        updatedAt: Date.now(),
      });
    } catch (err) {
      throw new Error(translateFirebaseError(err));
    }
  }

  async pushState(nextState, events, actorTeam, nextSeq) {
    if (!this.roomCode) return;
    try {
      const { db, dbMod } = await ensureFirebase();
      await dbMod.update(dbMod.ref(db, `rooms/${this.roomCode}`), {
        status: nextState.phase === 'victory' ? 'victory' : 'playing',
        seq: nextSeq,
        actorTeam,
        stateJson: JSON.stringify(nextState),
        lastEventsJson: JSON.stringify(events || []),
        updatedAt: Date.now(),
      });
    } catch (err) {
      throw new Error(translateFirebaseError(err));
    }
  }

  async requestRematch(config) {
    if (!this.roomCode) return;
    try {
      const { db, dbMod } = await ensureFirebase();
      await dbMod.update(dbMod.ref(db, `rooms/${this.roomCode}`), {
        status: 'waiting',
        config,
        setups: {
          red: { ready: false, unitsJson: '' },
          blue: { ready: false, unitsJson: '' },
        },
        seq: 0,
        actorTeam: null,
        stateJson: '',
        lastEventsJson: '[]',
        updatedAt: Date.now(),
      });
    } catch (err) {
      throw new Error(translateFirebaseError(err));
    }
  }

  async leaveRoom() {
    const code = this.roomCode;
    const team = this.team;
    await this.detachListeners();
    this.roomCode = null;
    this.team = null;
    this.clearSavedSession();
    setRoomUrlParam(null);

    if (code && team) {
      try {
        const { db, dbMod } = await ensureFirebase();
        await dbMod.set(dbMod.ref(db, `rooms/${code}/presence/${team}`), false);
      } catch {
        // Ignore best-effort offline update
      }
    }
  }
}
