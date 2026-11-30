import { buildMapGrid, isValidDeployTile } from '../data/maps.js';
import { GAME_MODES } from '../data/modes.js';
import { TERRAIN } from '../data/terrain.js';
import {
  CLASSES,
  MAX_SQUAD_SIZE,
  ROSTER,
  STARTING_BUDGET,
  TEAM_CATALOG,
  getProgressiveUnitCost,
} from '../data/units.js';
import {
  applyDamageToUnit,
  resolveMeleeOpportunityAttack,
  resolveOpportunityFire,
  resolveSingleAttack,
} from './combat.js';
import { markExploredForTeam } from './los.js';
import { computeReachableTiles, getStepApCost, isOwnFlagBlockingTile } from './pathfinding.js';
import {
  chebyshevDist,
  dirFromDelta,
  getOtherTeam,
  getTrapAt,
  getUnitAt,
  inBounds,
  tileKey,
  turnCost,
} from './types.js';

function createEmptyExplored(width, height) {
  return Array.from({ length: height }, () => Array(width).fill(false));
}

function isTileInZone(x, y, zone) {
  return Boolean(zone && x >= zone.minX && x <= zone.maxX && y >= zone.minY && y <= zone.maxY);
}

function buildObjectivesForMode(map, modeId, rng = Math.random) {
  if (modeId === 'ctf') {
    const r = map.objectives.flags.red;
    const b = map.objectives.flags.blue;
    return {
      traps: [],
      objectivesState: {
        flags: {
          red: { team: 'red', x: r.x, y: r.y, homeX: r.x, homeY: r.y, carrierId: null, atBase: true },
          blue: { team: 'blue', x: b.x, y: b.y, homeX: b.x, homeY: b.y, carrierId: null, atBase: true },
        },
        deliveryTiles: {
          red: map.objectives.flags.redDelivery.map((p) => ({ ...p })),
          blue: map.objectives.flags.blueDelivery.map((p) => ({ ...p })),
        },
      },
    };
  }
  if (modeId === 'breakthrough') {
    const traps = [];
    const w = map.width;
    const h = map.height;
    let trapIdx = 1;
    const redZone = map.deployZones?.red;
    const blueZone = map.deployZones?.blue;

    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const mx = w - 1 - x;
        const my = h - 1 - y;
        if (y * w + x > my * w + mx) continue;
        if (isTileInZone(x, y, redZone) || isTileInZone(x, y, blueZone)) continue;
        if (!TERRAIN[map.tiles[y][x]]?.trappable) continue;
        if (rng() >= 0.5) continue;

        traps.push({
          id: `trap_n_${trapIdx++}`,
          team: 'neutral',
          ownerId: null,
          x,
          y,
          dmg: 24,
          apLoss: 15,
        });
        if (
          (mx !== x || my !== y) &&
          !isTileInZone(mx, my, redZone) &&
          !isTileInZone(mx, my, blueZone) &&
          TERRAIN[map.tiles[my][mx]]?.trappable
        ) {
          traps.push({
            id: `trap_n_${trapIdx++}`,
            team: 'neutral',
            ownerId: null,
            x: mx,
            y: my,
            dmg: 24,
            apLoss: 15,
          });
        }
      }
    }

    return {
      traps,
      objectivesState: {
        targetZones: {
          red: { ...blueZone },
          blue: { ...redZone },
        },
      },
    };
  }
  if (modeId === 'koth') {
    return {
      traps: [],
      objectivesState: {
        kothPoints: map.objectives.kothPoints.map((p) => ({ ...p })),
        scores: { red: 0, blue: 0 },
        scoreTarget: 6,
      },
    };
  }
  return { traps: [], objectivesState: {} };
}

function buildUnitFromTemplate(entry, overrides = {}) {
  const cls = CLASSES[entry.classId];
  return {
    id: overrides.id ?? entry.id,
    templateId: entry.id,
    baseName: entry.name,
    name: overrides.name ?? entry.name,
    team: entry.team,
    classId: entry.classId,
    classLabel: cls.label,
    sprite: entry.sprite,
    x: overrides.x ?? entry.spawn.x,
    y: overrides.y ?? entry.spawn.y,
    facing: overrides.facing ?? entry.spawn.facing,
    deployed: overrides.deployed ?? true,
    alive: true,
    hp: cls.maxHp,
    maxHp: cls.maxHp,
    ap: cls.maxAp,
    maxAp: cls.maxAp,
    vision: cls.vision,
    armor: { ...cls.armor },
    canRun: !!cls.canRun,
    canFly: !!cls.canFly,
    flyAp: cls.flyAp ?? null,
    canSneak: !!cls.canSneak,
    sneakEnterAp: cls.sneakEnterAp ?? 0,
    sneakMoveExtraAp: cls.sneakMoveExtraAp ?? 0,
    detectsStealth: !!cls.detectsStealth,
    trapDetectRange: cls.trapDetectRange ?? 0,
    stealthDetectRange: cls.stealthDetectRange ?? cls.trapDetectRange ?? 0,
    isSprinting: false,
    isSneaking: false,
    stealthRevealed: false,
    overwatch: true,
    opportunityFiredThisTurn: false,
    meleeOpportunityUsedThisTurn: false,
    trapsRemaining: cls.maxTraps ?? 0,
    maxTraps: cls.maxTraps ?? 0,
    trapAp: cls.trapAp ?? 0,
    trapDmg: cls.trapDmg ?? 0,
    trapApLoss: cls.trapApLoss ?? 0,
    canDisarmTrap: !!cls.canDisarmTrap,
    disarmTrapAp: cls.disarmTrapAp ?? 0,
    weapon: { ...cls.weapon },
    ammo: cls.weapon.magSize,
    reserveAmmo: cls.weapon.startReserve,
    melee: cls.melee ? { ...cls.melee } : null,
    meleeName: entry.meleeName || (cls.melee ? cls.melee.name : null),
  };
}

function renumberTeamNames(state, team) {
  const byClass = new Map();
  for (const u of state.units) {
    if (u.team !== team) continue;
    if (!byClass.has(u.classId)) byClass.set(u.classId, []);
    byClass.get(u.classId).push(u);
  }
  for (const list of byClass.values()) {
    if (list.length === 1) {
      list[0].name = list[0].baseName;
    } else {
      list.forEach((u, i) => {
        u.name = `${u.baseName} #${i + 1}`;
      });
    }
  }
}

export function createInitialState(mapId = 'tolgyes', options = {}) {
  const map = buildMapGrid(mapId);
  const modeId = GAME_MODES[options.modeId] ? options.modeId : 'elimination';
  const allowOpportunityFire = options.allowOpportunityFire ?? true;
  const startingBudget = options.startingBudget ?? STARTING_BUDGET;
  const skipSetup = !!options.skipSetup;
  const skipHandoff = !!options.skipHandoff;
  const objSetup = buildObjectivesForMode(map, modeId, options.rng || Math.random);

  if (skipSetup) {
    const units = ROSTER.map((entry) => buildUnitFromTemplate(entry));
    const state = {
      turnNumber: 1,
      activeTeam: 'red',
      phase: 'playing',
      nextPhaseAfterHandoff: null,
      winner: null,
      gameMode: modeId,
      allowOpportunityFire,
      startingBudget,
      skipHandoff,
      objectivesState: objSetup.objectivesState,
      map,
      units,
      budgets: { red: 0, blue: 0 },
      setupDone: { red: true, blue: true },
      deploySelectedUnitId: null,
      nextUnitSeq: units.length + 1,
      traps: objSetup.traps,
      nextTrapSeq: 1,
      explored: {
        red: createEmptyExplored(map.width, map.height),
        blue: createEmptyExplored(map.width, map.height),
      },
      selectedUnitId: units[0].id,
      stats: {
        trapsSprung: 0,
        opportunityShots: 0,
      },
      log: [`1. kör (${GAME_MODES[modeId].name}) — A Piros csapat kezd.`],
    };
    markExploredForTeam(state, 'red');
    markExploredForTeam(state, 'blue');
    return state;
  }

  return {
    turnNumber: 1,
    activeTeam: 'red',
    phase: 'shop',
    nextPhaseAfterHandoff: null,
    winner: null,
    gameMode: modeId,
    allowOpportunityFire,
    startingBudget,
    skipHandoff,
    objectivesState: objSetup.objectivesState,
    map,
    units: [],
    budgets: { red: startingBudget, blue: startingBudget },
    setupDone: { red: false, blue: false },
    deploySelectedUnitId: null,
    nextUnitSeq: 1,
    traps: objSetup.traps,
    nextTrapSeq: 1,
    explored: {
      red: createEmptyExplored(map.width, map.height),
      blue: createEmptyExplored(map.width, map.height),
    },
    selectedUnitId: null,
    stats: {
      trapsSprung: 0,
      opportunityShots: 0,
    },
    log: ['Csapattoborzás — A Piros csapat összeállítja az osztagát.'],
  };
}

function cloneState(state) {
  return JSON.parse(JSON.stringify(state));
}

function checkBreakthroughVictory(state) {
  if (state.gameMode !== 'breakthrough' || state.phase !== 'playing') return;
  const order = [state.activeTeam, getOtherTeam(state.activeTeam)];
  for (const team of order) {
    const other = getOtherTeam(team);
    const myAlive = state.units.filter(
      (u) => u.team === team && u.alive && u.deployed !== false && u.x >= 0
    );
    const enemyAlive = state.units.filter(
      (u) => u.team === other && u.alive && u.deployed !== false && u.x >= 0
    );
    const targetZone = state.objectivesState?.targetZones?.[team] || state.map.deployZones?.[other];
    if (
      myAlive.length > 0 &&
      myAlive.length >= enemyAlive.length &&
      myAlive.every((u) => isTileInZone(u.x, u.y, targetZone))
    ) {
      state.phase = 'victory';
      state.winner = team;
      const tName = team === 'red' ? 'Piros' : 'Kék';
      state.log.push(
        `Győzelem! A ${tName} csapat teljes élő osztaga (${myAlive.length} fő) bejutott az ellenfél felállási zónájába!`
      );
      return;
    }
  }
}

function checkVictory(state) {
  if (state.phase === 'victory') return;
  const redAlive = state.units.some((u) => u.team === 'red' && u.alive);
  const blueAlive = state.units.some((u) => u.team === 'blue' && u.alive);
  if (!redAlive && !blueAlive) {
    state.phase = 'victory';
    state.winner = state.activeTeam;
  } else if (!redAlive) {
    state.phase = 'victory';
    state.winner = 'blue';
    state.log.push('Győzelem! A Kék csapat kiiktatta az összes ellenfelet!');
  } else if (!blueAlive) {
    state.phase = 'victory';
    state.winner = 'red';
    state.log.push('Győzelem! A Piros csapat kiiktatta az összes ellenfelet!');
  }
  checkBreakthroughVictory(state);
}

function revealAdjacentStealth(state, movedUnit, events) {
  if (!movedUnit.alive) return;
  for (const other of state.units) {
    if (!other.alive || other.deployed === false || other.team === movedUnit.team) continue;
    if (chebyshevDist(movedUnit, other) <= 1) {
      if (movedUnit.isSneaking) {
        movedUnit.isSneaking = false;
        movedUnit.stealthRevealed = true;
        events.push({ type: 'stealth_revealed', unitId: movedUnit.id, x: movedUnit.x, y: movedUnit.y });
        state.log.push(`${movedUnit.name} túl közel került és lelepleződött!`);
      }
      if (other.isSneaking) {
        other.isSneaking = false;
        other.stealthRevealed = true;
        events.push({ type: 'stealth_revealed', unitId: other.id, x: other.x, y: other.y });
        state.log.push(`${other.name} lelepleződött a közvetlen közelség miatt!`);
      }
    }
  }
}

function checkTrapTrigger(state, unit, events) {
  if (!unit.alive || unit.canFly) return false;
  const trap = getTrapAt(state, unit.x, unit.y);
  if (!trap || trap.team === unit.team) return false;

  state.traps = state.traps.filter((t) => t.id !== trap.id);
  state.stats.trapsSprung += 1;

  events.push({ type: 'trap_triggered', trapId: trap.id, unitId: unit.id, x: unit.x, y: unit.y });
  const trapper = trap.ownerId ? state.units.find((u) => u.id === trap.ownerId) : null;
  const apLoss = trap.apLoss ?? trapper?.trapApLoss ?? 15;
  const rawDmg = trap.dmg ?? trapper?.trapDmg ?? 28;
  unit.ap = Math.max(0, unit.ap - apLoss);
  applyDamageToUnit(
    state,
    unit,
    rawDmg,
    'side',
    trapper?.name || 'Csapdazár',
    events,
    trap.team === 'neutral' ? 'Erdei csapda' : 'Csapda'
  );
  return true;
}

function updateCtfOnStep(state, unit, events) {
  if (state.gameMode !== 'ctf' || !state.objectivesState?.flags) return;
  const flags = state.objectivesState.flags;
  const enemyFlag = flags[getOtherTeam(unit.team)];

  if (enemyFlag.carrierId === unit.id) {
    enemyFlag.x = unit.x;
    enemyFlag.y = unit.y;
  } else if (enemyFlag.carrierId === null && enemyFlag.x === unit.x && enemyFlag.y === unit.y) {
    enemyFlag.carrierId = unit.id;
    enemyFlag.atBase = false;
    if (unit.isSneaking) {
      unit.isSneaking = false;
      unit.stealthRevealed = true;
      events.push({ type: 'stealth_revealed', unitId: unit.id, x: unit.x, y: unit.y });
    }
    events.push({ type: 'flag_pickup', flagTeam: enemyFlag.team, unitId: unit.id, x: unit.x, y: unit.y });
    state.log.push(`${unit.name} felvette az ellenfél zászlaját!`);
  }
}

function checkObjectiveVictoryAfterStep(state, unit) {
  if (!unit.alive || state.phase === 'victory') return;

  if (state.gameMode === 'ctf' && state.objectivesState?.flags) {
    const enemyFlag = state.objectivesState.flags[getOtherTeam(unit.team)];
    const delivery = state.objectivesState.deliveryTiles?.[unit.team] || [];
    if (
      enemyFlag.carrierId === unit.id &&
      delivery.some((pt) => pt.x === unit.x && pt.y === unit.y)
    ) {
      state.phase = 'victory';
      state.winner = unit.team;
      state.log.push(`Győzelem! ${unit.name} eljuttatta az ellenfél zászlaját a leadási pontra!`);
    }
  } else if (state.gameMode === 'breakthrough') {
    checkBreakthroughVictory(state);
  }
}

function buyUnitForActiveTeam(state, classId) {
  const team = state.activeTeam;
  const teamUnits = state.units.filter((u) => u.team === team);
  if (teamUnits.length >= MAX_SQUAD_SIZE) {
    return { ok: false, error: `Legfeljebb ${MAX_SQUAD_SIZE} egység vehető egy csapatba.` };
  }
  const template = TEAM_CATALOG[team]?.find((t) => t.classId === classId);
  if (!template) {
    return { ok: false, error: 'Ismeretlen egységtípus.' };
  }
  const ownedOfClass = teamUnits.filter((u) => u.classId === classId).length;
  const cost = getProgressiveUnitCost(classId, ownedOfClass);
  if (state.budgets[team] < cost) {
    return { ok: false, error: `Nincs elég aranymakk (kell: ${cost}).` };
  }

  state.budgets[team] -= cost;
  const defaultFacing = state.map.deployZones?.[team]?.defaultFacing ?? template.spawn.facing;
  const newUnit = buildUnitFromTemplate(template, {
    id: `${template.id}_${state.nextUnitSeq++}`,
    x: -1,
    y: -1,
    facing: defaultFacing,
    deployed: false,
  });
  state.units.push(newUnit);
  renumberTeamNames(state, team);
  return { ok: true, unit: newUnit, cost };
}

export function applyAction(prevState, action, rng = Math.random) {
  if (!action || !action.type) {
    return { state: prevState, events: [], error: 'Érvénytelen művelet.' };
  }

  if (action.type === 'RESTART') {
    const opts = {
      modeId: action.modeId || prevState.gameMode,
      allowOpportunityFire: action.allowOpportunityFire ?? prevState.allowOpportunityFire ?? true,
      startingBudget: action.startingBudget ?? prevState.startingBudget ?? STARTING_BUDGET,
      skipHandoff: action.skipHandoff ?? prevState.skipHandoff ?? false,
      ...(action.options || {}),
    };
    const fresh = createInitialState(action.mapId || prevState.map.id, opts);
    return { state: fresh, events: [{ type: 'restart' }] };
  }

  if (action.type === 'SKIP_TO_QUICK_BATTLE') {
    const quick = createInitialState(action.mapId || prevState.map.id, {
      modeId: action.modeId || prevState.gameMode,
      allowOpportunityFire: action.allowOpportunityFire ?? prevState.allowOpportunityFire ?? true,
      startingBudget: action.startingBudget ?? prevState.startingBudget ?? STARTING_BUDGET,
      skipHandoff: action.skipHandoff ?? prevState.skipHandoff ?? false,
      skipSetup: true,
    });
    return { state: quick, events: [{ type: 'restart' }] };
  }

  const state = cloneState(prevState);
  const events = [];

  if (action.type === 'START_TURN') {
    if (state.phase === 'handoff') {
      state.phase = state.nextPhaseAfterHandoff || 'playing';
      state.nextPhaseAfterHandoff = null;
      if (state.phase === 'playing') {
        markExploredForTeam(state, state.activeTeam);
      }
    }
    return { state, events };
  }

  // Shop phase actions
  if (state.phase === 'shop') {
    const team = state.activeTeam;
    if (action.type === 'CONFIGURE_MATCH') {
      if (team !== 'red') {
        return { state: prevState, events: [], error: 'Csak a Piros csapat választhat pályát és módot.' };
      }
      const nextMapId = action.mapId || state.map.id;
      const nextModeId = GAME_MODES[action.modeId] ? action.modeId : state.gameMode;
      const newMap = buildMapGrid(nextMapId);
      const objSetup = buildObjectivesForMode(newMap, nextModeId, rng);
      state.map = newMap;
      state.gameMode = nextModeId;
      state.traps = objSetup.traps;
      state.objectivesState = objSetup.objectivesState;
      state.explored = {
        red: createEmptyExplored(newMap.width, newMap.height),
        blue: createEmptyExplored(newMap.width, newMap.height),
      };
      if (typeof action.allowOpportunityFire === 'boolean') {
        state.allowOpportunityFire = action.allowOpportunityFire;
      }
      if (typeof action.startingBudget === 'number' && action.startingBudget > 0) {
        const prevBudget = state.startingBudget ?? STARTING_BUDGET;
        const nextBudget = action.startingBudget;
        const spent = prevBudget - state.budgets.red;
        if (spent <= nextBudget) {
          state.budgets.red = nextBudget - spent;
        } else {
          state.units = state.units.filter((u) => u.team !== 'red');
          state.budgets.red = nextBudget;
        }
        state.budgets.blue = nextBudget;
        state.startingBudget = nextBudget;
      }
      return {
        state,
        events: [
          {
            type: 'match_configured',
            mapId: nextMapId,
            modeId: nextModeId,
            allowOpportunityFire: state.allowOpportunityFire,
            startingBudget: state.startingBudget,
          },
        ],
      };
    }
    if (action.type === 'BUY_UNIT') {
      const res = buyUnitForActiveTeam(state, action.classId);
      if (!res.ok) return { state: prevState, events: [], error: res.error };
      return { state, events: [{ type: 'unit_bought', unitId: res.unit.id, cost: res.cost }] };
    }
    if (action.type === 'REMOVE_BOUGHT_UNIT') {
      const idx = state.units.findIndex((u) => u.id === action.unitId && u.team === team);
      if (idx === -1) return { state: prevState, events: [], error: 'Az egység nem található.' };
      const removed = state.units[idx];
      const ownedCount = state.units.filter((u) => u.team === team && u.classId === removed.classId).length;
      const refund = getProgressiveUnitCost(removed.classId, ownedCount - 1);
      state.units.splice(idx, 1);
      state.budgets[team] += refund;
      renumberTeamNames(state, team);
      return { state, events: [{ type: 'unit_removed', unitId: removed.id, refund }] };
    }
    if (action.type === 'APPLY_PRESET_SQUAD') {
      state.units = state.units.filter((u) => u.team !== team);
      state.budgets[team] = state.startingBudget ?? STARTING_BUDGET;
      for (const cid of ['tank', 'scout', 'sniper', 'trapper']) {
        buyUnitForActiveTeam(state, cid);
      }
      return { state, events: [{ type: 'preset_applied', team }] };
    }
    if (action.type === 'FINISH_SHOP') {
      const teamUnits = state.units.filter((u) => u.team === team);
      if (teamUnits.length === 0) {
        return { state: prevState, events: [], error: 'Legalább 1 egységet válassz a csapathoz!' };
      }
      state.phase = 'deploy';
      state.deploySelectedUnitId = teamUnits[0].id;
      return { state, events: [{ type: 'shop_finished', team }] };
    }
    return { state: prevState, events: [], error: 'Vásárlás fázisban ez nem használható.' };
  }

  // Deploy phase actions
  if (state.phase === 'deploy') {
    const team = state.activeTeam;
    if (action.type === 'SELECT_DEPLOY_UNIT') {
      const u = state.units.find((x) => x.id === action.unitId && x.team === team);
      if (!u) return { state: prevState, events: [], error: 'Nem választható egység.' };
      state.deploySelectedUnitId = u.id;
      return { state, events };
    }
    if (action.type === 'DEPLOY_UNIT') {
      const u = state.units.find((x) => x.id === action.unitId && x.team === team);
      if (!u) return { state: prevState, events: [], error: 'Válassz egy lerakandó egységet!' };
      if (!isValidDeployTile(state.map, team, action.x, action.y)) {
        return { state: prevState, events: [], error: 'Csak a saját kijelölt felállási zóna járható mezőire teheted!' };
      }
      if (isOwnFlagBlockingTile(state, u, action.x, action.y)) {
        return { state: prevState, events: [], error: 'A saját zászló mezőjére nem állhatsz!' };
      }
      const occupant = getUnitAt(state, action.x, action.y);
      if (occupant && occupant.id !== u.id) {
        return { state: prevState, events: [], error: 'Ezen a mezőn már áll egy egység.' };
      }
      if (!u.deployed) {
        u.facing = state.map.deployZones[team].defaultFacing;
      }
      u.x = action.x;
      u.y = action.y;
      u.deployed = true;

      const nextUnplaced = state.units.find((x) => x.team === team && !x.deployed);
      state.deploySelectedUnitId = nextUnplaced ? nextUnplaced.id : u.id;
      return { state, events: [{ type: 'unit_deployed', unitId: u.id, x: u.x, y: u.y }] };
    }
    if (action.type === 'DEPLOY_ROTATE') {
      const u = state.units.find((x) => x.id === action.unitId && x.team === team && x.deployed);
      if (!u) return { state: prevState, events: [], error: 'Előbb helyezd le az egységet!' };
      u.facing = ((action.facing % 8) + 8) % 8;
      return { state, events: [{ type: 'rotate', unitId: u.id, facing: u.facing }] };
    }
    if (action.type === 'AUTO_DEPLOY') {
      const zone = state.map.deployZones[team];
      const candidates = [];
      for (let gy = zone.minY; gy <= zone.maxY; gy++) {
        for (let gx = zone.minX; gx <= zone.maxX; gx++) {
          if (!isValidDeployTile(state.map, team, gx, gy)) continue;
          if (isOwnFlagBlockingTile(state, { team }, gx, gy)) continue;
          if (getUnitAt(state, gx, gy)) continue;
          const t = state.map.tiles[gy][gx];
          const tScore = t === 'path' ? 0 : t === 'grass' ? 1 : 2;
          const centerDist = Math.abs(gx - 7.5) + Math.abs(gy - 7.5);
          candidates.push({ x: gx, y: gy, tScore, centerDist });
        }
      }
      candidates.sort((a, b) => a.tScore - b.tScore || a.centerDist - b.centerDist);
      const unplaced = state.units.filter((x) => x.team === team && !x.deployed);
      for (let i = 0; i < unplaced.length && i < candidates.length; i++) {
        const u = unplaced[i];
        u.x = candidates[i].x;
        u.y = candidates[i].y;
        u.facing = zone.defaultFacing;
        u.deployed = true;
      }
      const firstUnit = state.units.find((x) => x.team === team);
      state.deploySelectedUnitId = firstUnit ? firstUnit.id : null;
      return { state, events: [{ type: 'auto_deployed', team }] };
    }
    if (action.type === 'FINISH_DEPLOY') {
      const teamUnits = state.units.filter((u) => u.team === team);
      if (teamUnits.some((u) => !u.deployed)) {
        return { state: prevState, events: [], error: 'Minden egységet le kell raknod a felállási zónába!' };
      }
      state.setupDone[team] = true;
      state.deploySelectedUnitId = null;

      if (team === 'red') {
        state.activeTeam = 'blue';
        state.phase = 'handoff';
        state.nextPhaseAfterHandoff = 'shop';
        state.log.push('A Piros csapat felállt — Kék csapat toborzása következik.');
      } else {
        markExploredForTeam(state, 'red');
        markExploredForTeam(state, 'blue');
        state.activeTeam = 'red';
        const firstRed = state.units.find((u) => u.team === 'red' && u.alive);
        state.selectedUnitId = firstRed ? firstRed.id : null;
        state.phase = 'handoff';
        state.nextPhaseAfterHandoff = 'playing';
        state.log.push(`1. kör (${GAME_MODES[state.gameMode].name}) — Mindkét csapat felállt! A Piros csapat kezd.`);
      }
      return { state, events: [{ type: 'deploy_finished', team }] };
    }
    return { state: prevState, events: [], error: 'Felállás fázisban ez nem használható.' };
  }

  if (state.phase !== 'playing') {
    return { state: prevState, events: [], error: 'Jelenleg nem adható ki parancs.' };
  }

  if (action.type === 'END_TURN') {
    const nextTeam = getOtherTeam(state.activeTeam);
    if (nextTeam === 'red') {
      state.turnNumber += 1;
    }
    state.activeTeam = nextTeam;

    for (const u of state.units) {
      if (!u.alive) continue;
      u.opportunityFiredThisTurn = false;
      u.meleeOpportunityUsedThisTurn = false;
      if (u.team !== nextTeam) continue;
      u.ap = u.maxAp;
      u.isSprinting = false;
      u.stealthRevealed = false;
      if (u.isSneaking) {
        const adjEnemy = state.units.some(
          (e) => e.alive && e.team !== nextTeam && chebyshevDist(u, e) <= 1
        );
        if (adjEnemy) {
          u.isSneaking = false;
          u.stealthRevealed = true;
        }
      }
    }

    // KOTH: Score +1 per hill point held by nextTeam at start of their turn
    if (state.gameMode === 'koth' && state.objectivesState?.kothPoints) {
      let gained = 0;
      for (const pt of state.objectivesState.kothPoints) {
        const holder = getUnitAt(state, pt.x, pt.y);
        if (holder && holder.team === nextTeam) {
          gained += 1;
        }
      }
      if (gained > 0) {
        state.objectivesState.scores[nextTeam] += gained;
        const tName = nextTeam === 'red' ? 'Piros' : 'Kék';
        state.log.push(`${tName} csapat +${gained} Domb pontot szerzett! (${state.objectivesState.scores[nextTeam]}/${state.objectivesState.scoreTarget})`);
        events.push({ type: 'koth_scored', team: nextTeam, gained });
        if (state.objectivesState.scores[nextTeam] >= state.objectivesState.scoreTarget) {
          state.phase = 'victory';
          state.winner = nextTeam;
          state.log.push(`Győzelem! A ${tName} csapat elérte a ${state.objectivesState.scoreTarget} Domb pontot!`);
          return { state, events };
        }
      }
    }

    if (state.skipHandoff) {
      state.phase = 'playing';
      state.nextPhaseAfterHandoff = null;
    } else {
      state.phase = 'handoff';
      state.nextPhaseAfterHandoff = 'playing';
    }

    const firstAlive = state.units.find((u) => u.team === nextTeam && u.alive);
    state.selectedUnitId = firstAlive ? firstAlive.id : null;
    state.log.push(`${state.turnNumber}. kör — ${nextTeam === 'red' ? 'Piros' : 'Kék'} csapat következik.`);
    markExploredForTeam(state, nextTeam);
    return { state, events: [...events, { type: 'end_turn', nextTeam }] };
  }

  if (action.type === 'SELECT_UNIT') {
    const unit = state.units.find(
      (u) => u.id === action.unitId && u.alive && u.team === state.activeTeam
    );
    if (!unit) return { state: prevState, events: [], error: 'Nem választható egység.' };
    state.selectedUnitId = unit.id;
    return { state, events };
  }

  const unit = state.units.find((u) => u.id === action.unitId);
  if (!unit || !unit.alive || unit.team !== state.activeTeam) {
    return { state: prevState, events: [], error: 'Csak saját, aktív egység irányítható.' };
  }

  if (action.type === 'ROTATE') {
    const targetDir = ((action.facing % 8) + 8) % 8;
    const cost = turnCost(unit.facing, targetDir);
    if (cost === 0) return { state, events };
    if (unit.ap < cost) {
      return { state: prevState, events: [], error: `Nincs elég AP a forduláshoz (kell: ${cost}).` };
    }
    unit.ap -= cost;
    unit.facing = targetDir;
    events.push({ type: 'rotate', unitId: unit.id, facing: targetDir });
    markExploredForTeam(state, state.activeTeam);
    return { state, events };
  }

  if (action.type === 'MOVE') {
    const reachable = computeReachableTiles(state, unit.id);
    const entry = reachable.get(tileKey(action.toX, action.toY));
    if (!entry) {
      return { state: prevState, events: [], error: 'Ide nem tudsz elmozdulni.' };
    }

    const stepTrace = [{ x: unit.x, y: unit.y }];
    for (const step of entry.path) {
      if (!unit.alive || state.phase === 'victory') break;
      const prevPos = { x: unit.x, y: unit.y };
      const beforeMeleeOa = events.length;
      resolveMeleeOpportunityAttack(state, unit, prevPos, step, events, rng);
      state.stats.opportunityShots += events
        .slice(beforeMeleeOa)
        .filter((e) => e.type === 'melee_opportunity_trigger').length;
      if (!unit.alive) break;

      const dx = step.x - unit.x;
      const dy = step.y - unit.y;
      const stepFacing = dirFromDelta(dx, dy);
      if (stepFacing !== null) unit.facing = stepFacing;

      const isDiag = dx !== 0 && dy !== 0;
      const terrainId = state.map.tiles[step.y][step.x];
      const stepCost = getStepApCost(unit, terrainId, isDiag);

      unit.ap = Math.max(0, unit.ap - stepCost);
      unit.x = step.x;
      unit.y = step.y;
      stepTrace.push({ x: step.x, y: step.y });

      updateCtfOnStep(state, unit, events);
      revealAdjacentStealth(state, unit, events);
      const sprang = checkTrapTrigger(state, unit, events);
      const beforeOpp = events.length;
      if (unit.alive) {
        resolveOpportunityFire(state, unit, events, rng);
      }
      state.stats.opportunityShots += events
        .slice(beforeOpp)
        .filter((e) => e.type === 'opportunity_trigger').length;

      markExploredForTeam(state, state.activeTeam);
      checkObjectiveVictoryAfterStep(state, unit);
      if (sprang || !unit.alive || state.phase === 'victory') break;
    }

    events.unshift({
      type: 'move',
      unitId: unit.id,
      steps: stepTrace,
      canFly: unit.canFly,
    });
    checkVictory(state);
    return { state, events };
  }

  if (action.type === 'ATTACK') {
    const mode = action.mode || 'snap';
    const res = resolveSingleAttack(
      state,
      unit,
      { x: action.targetX, y: action.targetY },
      mode,
      events,
      rng,
      false
    );
    if (!res.ok) {
      return { state: prevState, events: [], error: res.reason };
    }

    if (unit.alive) {
      const beforeOpp = events.length;
      resolveOpportunityFire(state, unit, events, rng);
      state.stats.opportunityShots += events
        .slice(beforeOpp)
        .filter((e) => e.type === 'opportunity_trigger').length;
    }
    markExploredForTeam(state, state.activeTeam);
    checkVictory(state);
    return { state, events };
  }

  if (action.type === 'RELOAD') {
    const w = unit.weapon;
    if (unit.ammo >= w.magSize) {
      return { state: prevState, events: [], error: 'A tár már tele van.' };
    }
    if (!w.infiniteReserve && (unit.reserveAmmo ?? 0) <= 0) {
      return { state: prevState, events: [], error: 'Elfogyott a tartalék töltény!' };
    }
    if (unit.ap < w.reloadAp) {
      return { state: prevState, events: [], error: `Nincs elég AP az újratöltéshez (kell: ${w.reloadAp}).` };
    }
    unit.ap -= w.reloadAp;
    unit.ammo = w.magSize;
    if (!w.infiniteReserve) {
      unit.reserveAmmo -= 1;
    }
    events.push({ type: 'reload', unitId: unit.id, x: unit.x, y: unit.y });
    state.log.push(`${unit.name} újratöltött (${w.name}).`);
    return { state, events };
  }

  if (action.type === 'TOGGLE_SPRINT') {
    if (!unit.canRun) {
      return { state: prevState, events: [], error: 'Ez az egység nem tud futni.' };
    }
    if (unit.isSprinting) {
      return { state: prevState, events: [], error: 'A futás már aktív ebben a körben.' };
    }
    unit.isSprinting = true;
    events.push({ type: 'sprint_on', unitId: unit.id, x: unit.x, y: unit.y });
    state.log.push(`${unit.name} futásba kapcsolt.`);
    return { state, events };
  }

  if (action.type === 'TOGGLE_SNEAK') {
    if (!unit.canSneak) {
      return { state: prevState, events: [], error: 'Ez az egység nem tud osonni.' };
    }
    if (unit.isSneaking) {
      unit.isSneaking = false;
      events.push({ type: 'sneak_off', unitId: unit.id, x: unit.x, y: unit.y });
      state.log.push(`${unit.name} abbahagyta az osonást.`);
      return { state, events };
    }
    if (
      state.gameMode === 'ctf' &&
      state.objectivesState?.flags &&
      Object.values(state.objectivesState.flags).some((f) => f.carrierId === unit.id)
    ) {
      return { state: prevState, events: [], error: 'A zászlóvivő nem tud osonni!' };
    }
    if (unit.stealthRevealed) {
      return { state: prevState, events: [], error: 'Ebben a körben már lelepleződött!' };
    }
    const adjEnemy = state.units.some(
      (e) => e.alive && e.team !== unit.team && chebyshevDist(unit, e) <= 1
    );
    if (adjEnemy) {
      return { state: prevState, events: [], error: 'Ellenség mellett közvetlenül nem tudsz elbújni.' };
    }
    if (unit.ap < unit.sneakEnterAp) {
      return { state: prevState, events: [], error: `Nincs elég AP az osonáshoz (kell: ${unit.sneakEnterAp}).` };
    }
    unit.ap -= unit.sneakEnterAp;
    unit.isSneaking = true;
    unit.overwatch = false;
    events.push({ type: 'sneak_on', unitId: unit.id, x: unit.x, y: unit.y });
    state.log.push(`${unit.name} osonni kezdett (őrtűz kikapcsolva).`);
    return { state, events };
  }

  if (action.type === 'TOGGLE_OVERWATCH') {
    if (!state.allowOpportunityFire) {
      return { state: prevState, events: [], error: 'A reakciótűz ezen a meccsen ki van kapcsolva.' };
    }
    unit.overwatch = !unit.overwatch;
    events.push({ type: 'overwatch_toggle', unitId: unit.id, enabled: unit.overwatch });
    state.log.push(`${unit.name} őrtüze ${unit.overwatch ? 'bekapcsolva' : 'kikapcsolva'}.`);
    return { state, events };
  }

  if (action.type === 'PLACE_TRAP') {
    if (unit.maxTraps <= 0) {
      return { state: prevState, events: [], error: 'Ez az egység nem tud csapdát rakni.' };
    }
    if (unit.trapsRemaining <= 0) {
      return { state: prevState, events: [], error: 'Elfogyott az összes csapda.' };
    }
    if (unit.ap < unit.trapAp) {
      return { state: prevState, events: [], error: `Nincs elég AP a csapdához (kell: ${unit.trapAp}).` };
    }
    const tx = action.x;
    const ty = action.y;
    if (!inBounds(tx, ty, state.map.width, state.map.height)) {
      return { state: prevState, events: [], error: 'Pályán kívüli mező.' };
    }
    if (chebyshevDist(unit, { x: tx, y: ty }) > 1) {
      return { state: prevState, events: [], error: 'Csak saját vagy szomszédos mezőre rakható.' };
    }
    const terrain = TERRAIN[state.map.tiles[ty][tx]];
    if (!terrain.trappable) {
      return { state: prevState, events: [], error: 'Erre a terepre nem tehető csapda.' };
    }
    if (getTrapAt(state, tx, ty)) {
      return { state: prevState, events: [], error: 'Itt már van egy csapda.' };
    }
    const occupant = getUnitAt(state, tx, ty);
    if (occupant && occupant.team !== unit.team) {
      return { state: prevState, events: [], error: 'Ellenség alá nem tehető csapda.' };
    }

    unit.ap -= unit.trapAp;
    unit.trapsRemaining -= 1;
    const trap = {
      id: `trap_${state.nextTrapSeq++}`,
      team: unit.team,
      ownerId: unit.id,
      x: tx,
      y: ty,
    };
    state.traps.push(trap);
    events.push({ type: 'trap_placed', trapId: trap.id, unitId: unit.id, x: tx, y: ty });
    state.log.push(`${unit.name} csapdát állított (${tx},${ty}).`);

    if (unit.alive) {
      const beforeOpp = events.length;
      resolveOpportunityFire(state, unit, events, rng);
      state.stats.opportunityShots += events
        .slice(beforeOpp)
        .filter((e) => e.type === 'opportunity_trigger').length;
    }
    checkVictory(state);
    return { state, events };
  }

  if (action.type === 'DISARM_TRAP') {
    if (!unit.canDisarmTrap) {
      return { state: prevState, events: [], error: 'Ez az egység nem tud csapdát semlegesíteni.' };
    }
    if (unit.ap < unit.disarmTrapAp) {
      return {
        state: prevState,
        events: [],
        error: `Nincs elég AP a semlegesítéshez (kell: ${unit.disarmTrapAp}).`,
      };
    }
    const tx = action.x;
    const ty = action.y;
    if (!inBounds(tx, ty, state.map.width, state.map.height)) {
      return { state: prevState, events: [], error: 'Pályán kívüli mező.' };
    }
    if (chebyshevDist(unit, { x: tx, y: ty }) > 1) {
      return {
        state: prevState,
        events: [],
        error: 'Csak saját vagy szomszédos mezőn semlegesíthetsz csapdát.',
      };
    }
    const terrain = TERRAIN[state.map.tiles[ty][tx]];
    if (!terrain.trappable) {
      return { state: prevState, events: [], error: 'Ezen a terepen nem lehet csapda.' };
    }
    const trap = getTrapAt(state, tx, ty);
    if (trap && trap.team === unit.team) {
      return { state: prevState, events: [], error: 'Saját csapdát nem semlegesíthetsz.' };
    }

    unit.ap -= unit.disarmTrapAp;
    if (trap) {
      state.traps = state.traps.filter((t) => t.id !== trap.id);
      events.push({
        type: 'trap_disarmed',
        trapId: trap.id,
        unitId: unit.id,
        x: tx,
        y: ty,
        found: true,
      });
      state.log.push(`${unit.name} semlegesített egy csapdát (${tx},${ty}).`);
    } else {
      events.push({
        type: 'trap_disarmed',
        trapId: null,
        unitId: unit.id,
        x: tx,
        y: ty,
        found: false,
      });
      state.log.push(`${unit.name} átvizsgálta a mezőt (${tx},${ty}) — nem volt csapda.`);
    }

    if (unit.alive) {
      const beforeOpp = events.length;
      resolveOpportunityFire(state, unit, events, rng);
      state.stats.opportunityShots += events
        .slice(beforeOpp)
        .filter((e) => e.type === 'opportunity_trigger').length;
    }
    checkVictory(state);
    return { state, events };
  }

  return { state: prevState, events: [], error: 'Ismeretlen parancs.' };
}

/**
 * Create an isolated local setup state (shop -> deploy) for one team in online mode.
 */
export function createTeamSetupState(config = {}, team = 'red') {
  const state = createInitialState(config.mapId || 'tolgyes', {
    modeId: config.modeId || 'elimination',
    allowOpportunityFire: config.allowOpportunityFire ?? true,
    startingBudget: config.startingBudget ?? STARTING_BUDGET,
    skipHandoff: true,
  });
  state.activeTeam = team;
  state.phase = 'shop';
  state.onlineSetupTeam = team;
  state.log = [
    `Csapattoborzás — A ${team === 'red' ? 'Piros' : 'Kék'} csapat összeállítja az osztagát.`,
  ];
  return state;
}

/**
 * Merge Red and Blue deployed squads from parallel online setup into Turn 1 battle state.
 */
export function createBattleStateFromSetups(config = {}, redUnits = [], blueUnits = [], rng = Math.random) {
  if (!Array.isArray(redUnits) || redUnits.length === 0 || !Array.isArray(blueUnits) || blueUnits.length === 0) {
    throw new Error('Mindkét csapatnak legalább 1 harcost kell állítania.');
  }
  const allRaw = [...redUnits, ...blueUnits];
  if (allRaw.some((u) => !u.deployed)) {
    throw new Error('Minden harcosnak el kell foglalnia a helyét a pályán.');
  }

  const map = buildMapGrid(config.mapId || 'tolgyes');
  const modeId = GAME_MODES[config.modeId] ? config.modeId : 'elimination';
  const allowOpportunityFire = config.allowOpportunityFire ?? true;
  const startingBudget = config.startingBudget ?? STARTING_BUDGET;
  const objSetup = buildObjectivesForMode(map, modeId, rng);

  const seenIds = new Set();
  const sanitizeUnit = (raw, team) => {
    const u = JSON.parse(JSON.stringify(raw));
    u.team = team;
    let uid = u.id || `${u.templateId || u.classId}_${team}`;
    if (seenIds.has(uid)) {
      let suffix = 2;
      while (seenIds.has(`${uid}_${suffix}`)) suffix++;
      uid = `${uid}_${suffix}`;
    }
    seenIds.add(uid);
    u.id = uid;
    u.alive = true;
    u.deployed = true;
    u.ap = u.maxAp;
    u.isSprinting = false;
    u.isSneaking = false;
    u.stealthRevealed = false;
    u.opportunityFiredThisTurn = false;
    u.meleeOpportunityUsedThisTurn = false;
    return u;
  };

  const cleanRed = redUnits.map((u) => sanitizeUnit(u, 'red'));
  const cleanBlue = blueUnits.map((u) => sanitizeUnit(u, 'blue'));
  const units = [...cleanRed, ...cleanBlue];

  const state = {
    turnNumber: 1,
    activeTeam: 'red',
    phase: 'playing',
    nextPhaseAfterHandoff: null,
    winner: null,
    gameMode: modeId,
    allowOpportunityFire,
    startingBudget,
    skipHandoff: true,
    objectivesState: objSetup.objectivesState,
    map,
    units,
    budgets: { red: 0, blue: 0 },
    setupDone: { red: true, blue: true },
    deploySelectedUnitId: null,
    nextUnitSeq: units.length + 1,
    traps: objSetup.traps,
    nextTrapSeq: 1,
    explored: {
      red: createEmptyExplored(map.width, map.height),
      blue: createEmptyExplored(map.width, map.height),
    },
    selectedUnitId: cleanRed[0].id,
    stats: {
      trapsSprung: 0,
      opportunityShots: 0,
    },
    log: [`1. kör (${GAME_MODES[modeId].name}) — Mindkét csapat felállt! A Piros csapat kezd.`],
  };
  markExploredForTeam(state, 'red');
  markExploredForTeam(state, 'blue');
  return state;
}
