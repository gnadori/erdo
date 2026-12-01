import test from 'node:test';
import assert from 'node:assert/strict';

import {
  chooseNextAiAction,
  createAiMemory,
  createAiTurnContext,
  runAiSetup,
} from '../src/ai/bot.js';
import { MAP_LIST, buildMapGrid, isValidDeployTile } from '../src/data/maps.js';
import { TERRAIN } from '../src/data/terrain.js';
import { MAX_SQUAD_SIZE, STARTING_BUDGET, getProgressiveUnitCost } from '../src/data/units.js';
import { calculateHitChance } from '../src/engine/combat.js';
import { canUnitSeeTrap, canUnitSeeUnit, hasLineOfSight, hasShotLine } from '../src/engine/los.js';
import { computeReachableTiles } from '../src/engine/pathfinding.js';
import { applyAction, createBattleStateFromSetups, createInitialState, createTeamSetupState } from '../src/engine/state.js';
import { attackSide, tileKey } from '../src/engine/types.js';
import { filterEventsForViewer, filterLogForViewer } from '../src/engine/visibilityFilter.js';
import {
  clearHotseatSave,
  clearSoloSave,
  describeHotseatSave,
  describeSoloSave,
  loadHotseatSave,
  loadSoloSave,
  saveHotseatState,
  saveSoloState,
} from '../src/net/localSave.js';
import { getOrCreatePlayerId } from '../src/net/onlineRoom.js';
import { gridToScreen, screenToGrid } from '../src/render/iso.js';

function makeFlatState() {
  const state = createInitialState('tolgyes', { skipSetup: true });
  for (let y = 0; y < state.map.height; y++) {
    for (let x = 0; x < state.map.width; x++) {
      state.map.tiles[y][x] = 'grass';
    }
  }
  state.traps = [];
  return state;
}

function getUnit(state, id) {
  return state.units.find((u) => u.id === id);
}

test('map symmetry, spawn passability, and JSON serializability', () => {
  const map = buildMapGrid('tolgyes');
  assert.equal(map.width, 16);
  assert.equal(map.height, 16);
  for (let y = 0; y < 16; y++) {
    for (let x = 0; x < 16; x++) {
      assert.equal(map.tiles[y][x], map.tiles[15 - y][15 - x]);
    }
  }

  const state = createInitialState('tolgyes', { skipSetup: true });
  for (const u of state.units) {
    const t = state.map.tiles[u.y][u.x];
    assert.ok(t === 'grass' || t === 'path', `Unit ${u.id} spawned on ${t}`);
  }
  const roundtrip = JSON.parse(JSON.stringify(state));
  assert.deepEqual(roundtrip, state);
});

test('progressive shop pricing, duplicate naming, refunds, and budget caps', () => {
  assert.equal(getProgressiveUnitCost('tank', 0), 120);
  assert.equal(getProgressiveUnitCost('tank', 1), 180);
  assert.equal(getProgressiveUnitCost('tank', 2), 240);
  assert.equal(getProgressiveUnitCost('tank', 3), 300);

  let state = createInitialState('tolgyes');
  assert.equal(state.phase, 'shop');
  assert.equal(STARTING_BUDGET, 650);
  assert.equal(state.budgets.red, 650);

  // Buy 1st Tank (120) -> 530 left
  state = applyAction(state, { type: 'BUY_UNIT', classId: 'tank' }).state;
  assert.equal(state.budgets.red, 530);
  assert.equal(state.units[0].name, 'Vaddisznó');

  // Buy 2nd Tank (180) -> 350 left, names numbered #1 and #2
  state = applyAction(state, { type: 'BUY_UNIT', classId: 'tank' }).state;
  assert.equal(state.budgets.red, 350);
  assert.equal(state.units[0].name, 'Vaddisznó #1');
  assert.equal(state.units[1].name, 'Vaddisznó #2');

  // Buy 3rd Tank (240) -> 110 left
  state = applyAction(state, { type: 'BUY_UNIT', classId: 'tank' }).state;
  assert.equal(state.budgets.red, 110);

  // 4th Tank costs 300 > 110 -> rejected
  const failBuy = applyAction(state, { type: 'BUY_UNIT', classId: 'tank' });
  assert.ok(failBuy.error);

  // Removing 1st Tank refunds highest tier paid (240) -> 350 left
  state = applyAction(state, { type: 'REMOVE_BOUGHT_UNIT', unitId: state.units[0].id }).state;
  assert.equal(state.budgets.red, 350);
  assert.equal(state.units.length, 2);
  // Remove another -> refunds 180 -> 530 left, remaining unit unnumbered
  state = applyAction(state, { type: 'REMOVE_BOUGHT_UNIT', unitId: state.units[0].id }).state;
  assert.equal(state.budgets.red, 530);
  assert.equal(state.units.length, 1);
  assert.equal(state.units[0].name, 'Vaddisznó');

  // Switching startingBudget via CONFIGURE_MATCH preserves spent amount (120)
  state = applyAction(state, { type: 'CONFIGURE_MATCH', startingBudget: 850 }).state;
  assert.equal(state.startingBudget, 850);
  assert.equal(state.budgets.red, 730);
  assert.equal(state.budgets.blue, 850);

  // Preset leaves remaining budget for custom picks (650 - 420 = 230)
  let s2 = createInitialState('tolgyes');
  s2 = applyAction(s2, { type: 'APPLY_PRESET_SQUAD' }).state;
  assert.equal(s2.units.length, 4);
  assert.equal(s2.budgets.red, 230);
  assert.equal(MAX_SQUAD_SIZE, 7);
});

test('full hot-seat setup flow: red shop -> red deploy -> handoff -> blue shop -> blue deploy -> playing', () => {
  let state = createInitialState('tolgyes');
  state = applyAction(state, { type: 'BUY_UNIT', classId: 'tank' }).state;
  state = applyAction(state, { type: 'BUY_UNIT', classId: 'scout' }).state;

  // Cannot finish deploy before placing units
  state = applyAction(state, { type: 'FINISH_SHOP' }).state;
  assert.equal(state.phase, 'deploy');
  assert.ok(applyAction(state, { type: 'FINISH_DEPLOY' }).error);

  // Invalid deploy tiles: (0,0) is a tree, (8,8) is outside red zone
  assert.equal(isValidDeployTile(state.map, 'red', 0, 0), false);
  assert.equal(isValidDeployTile(state.map, 'red', 8, 8), false);
  assert.ok(applyAction(state, { type: 'DEPLOY_UNIT', unitId: state.units[0].id, x: 0, y: 0 }).error);
  assert.ok(applyAction(state, { type: 'DEPLOY_UNIT', unitId: state.units[0].id, x: 8, y: 8 }).error);

  // Valid deploy & free 0-AP rotation
  state = applyAction(state, { type: 'DEPLOY_UNIT', unitId: state.units[0].id, x: 2, y: 2 }).state;
  state = applyAction(state, { type: 'DEPLOY_ROTATE', unitId: state.units[0].id, facing: 2 }).state;
  assert.equal(state.units[0].facing, 2);
  assert.equal(state.units[0].ap, state.units[0].maxAp);

  // Auto-deploy places remaining unplaced unit validly
  state = applyAction(state, { type: 'AUTO_DEPLOY' }).state;
  assert.equal(state.units.every((u) => u.deployed), true);

  // Red finishes deploy -> handoff to Blue shop
  state = applyAction(state, { type: 'FINISH_DEPLOY' }).state;
  assert.equal(state.phase, 'handoff');
  assert.equal(state.activeTeam, 'blue');
  assert.equal(state.nextPhaseAfterHandoff, 'shop');

  state = applyAction(state, { type: 'START_TURN' }).state;
  assert.equal(state.phase, 'shop');
  assert.equal(state.activeTeam, 'blue');

  state = applyAction(state, { type: 'APPLY_PRESET_SQUAD' }).state;
  state = applyAction(state, { type: 'FINISH_SHOP' }).state;
  assert.equal(state.phase, 'deploy');
  state = applyAction(state, { type: 'AUTO_DEPLOY' }).state;
  state = applyAction(state, { type: 'FINISH_DEPLOY' }).state;

  // Handoff into Red Turn 1 playing
  assert.equal(state.phase, 'handoff');
  assert.equal(state.activeTeam, 'red');
  assert.equal(state.nextPhaseAfterHandoff, 'playing');

  state = applyAction(state, { type: 'START_TURN' }).state;
  assert.equal(state.phase, 'playing');
  assert.equal(state.turnNumber, 1);
  assert.equal(state.units.length, 6);
});

test('isometric gridToScreen <-> screenToGrid picking accuracy across all tiles and zoom/pan', () => {
  const cams = [
    { x: 640, y: 80, zoom: 1.0 },
    { x: 312.5, y: -45.25, zoom: 0.72 },
    { x: 920, y: 210, zoom: 1.48 },
  ];
  const offsets = [
    [0, 0],
    [12, 0],
    [-12, 0],
    [0, 6],
    [0, -6],
  ];

  for (const cam of cams) {
    for (let gy = 0; gy < 16; gy++) {
      for (let gx = 0; gx < 16; gx++) {
        const center = gridToScreen(gx, gy, cam);
        for (const [ox, oy] of offsets) {
          const picked = screenToGrid(center.x + ox * cam.zoom, center.y + oy * cam.zoom, cam);
          assert.deepEqual(picked, { x: gx, y: gy });
        }
      }
    }
  }
});

test('terrain movement AP costs, diagonal 1.5x, scout sprint, and trapper sneak', () => {
  const state = makeFlatState();
  state.map.tiles[2][4] = 'path'; // 6 AP
  state.map.tiles[2][5] = 'bush'; // 11 AP
  state.map.tiles[2][6] = 'water'; // 14 AP

  const mokus = getUnit(state, 'mokus');
  mokus.x = 3;
  mokus.y = 2;
  mokus.ap = 55;
  getUnit(state, 'vaddiszno').x = 0;
  getUnit(state, 'vaddiszno').y = 0;

  let reach = computeReachableTiles(state, 'mokus');
  assert.equal(reach.get(tileKey(4, 2)).cost, 6);
  assert.equal(reach.get(tileKey(5, 2)).cost, 17);
  assert.equal(reach.get(tileKey(6, 2)).cost, 31);
  assert.equal(reach.get(tileKey(4, 3)).cost, 12);

  const spr = applyAction(state, { type: 'TOGGLE_SPRINT', unitId: 'mokus' });
  reach = computeReachableTiles(spr.state, 'mokus');
  assert.equal(reach.get(tileKey(4, 2)).cost, 4); // round(6 * 0.6)
  assert.equal(reach.get(tileKey(5, 2)).cost, 11); // 4 + round(11 * 0.6)

  const s2 = makeFlatState();
  const sun = getUnit(s2, 'sun');
  sun.x = 4;
  sun.y = 4;
  const snk = applyAction(s2, { type: 'TOGGLE_SNEAK', unitId: 'sun' });
  assert.equal(snk.state.units.find((u) => u.id === 'sun').ap, 46);
  const sunReach = computeReachableTiles(snk.state, 'sun');
  assert.equal(sunReach.get(tileKey(5, 4)).cost, 11); // 8 grass + 3 sneak
});

test('sniper flying crosses tree/rock/water/traps at fixed 11 AP and cannot land on obstacles', () => {
  const state = makeFlatState();
  const bagoly = getUnit(state, 'bagoly');
  bagoly.x = 4;
  bagoly.y = 4;
  bagoly.ap = 45;
  state.map.tiles[4][5] = 'tree';
  state.map.tiles[4][6] = 'rock';
  state.map.tiles[4][7] = 'water';
  state.traps.push({ id: 't1', team: 'blue', ownerId: 'roka', x: 4, y: 5 });
  state.traps.push({ id: 't2', team: 'blue', ownerId: 'roka', x: 7, y: 4 });

  const reach = computeReachableTiles(state, 'bagoly');
  assert.equal(reach.has(tileKey(5, 4)), false);
  assert.equal(reach.has(tileKey(6, 4)), false);
  assert.equal(reach.get(tileKey(7, 4)).cost, 33);

  const res = applyAction(state, { type: 'MOVE', unitId: 'bagoly', toX: 7, toY: 4 });
  const movedBagoly = getUnit(res.state, 'bagoly');
  assert.equal(movedBagoly.x, 7);
  assert.equal(movedBagoly.y, 4);
  assert.equal(movedBagoly.hp, 70);
  assert.equal(res.state.traps.length, 2);
});

test('LoS: tree blocks vision and shot; rock allows vision/shot + cover; bush blocks beyond 1 tile', () => {
  const state = makeFlatState();
  state.map.tiles[5][7] = 'tree';
  assert.equal(hasLineOfSight(state.map, 5, 5, 9, 5), false);
  assert.equal(hasShotLine(state.map, 5, 5, 9, 5), false);

  state.map.tiles[5][7] = 'rock';
  assert.equal(hasLineOfSight(state.map, 5, 5, 9, 5), true);
  assert.equal(hasShotLine(state.map, 5, 5, 9, 5), true);

  state.map.tiles[5][7] = 'bush';
  assert.equal(hasLineOfSight(state.map, 5, 5, 7, 5), true);
  assert.equal(hasLineOfSight(state.map, 5, 5, 8, 5), true);
  assert.equal(hasLineOfSight(state.map, 5, 5, 9, 5), false);

  const mokus = getUnit(state, 'mokus');
  mokus.x = 5;
  mokus.y = 5;
  mokus.facing = 2;
  const borz = getUnit(state, 'borz');
  borz.x = 8;
  borz.y = 5;
  const openCalc = calculateHitChance(state, mokus, { x: 8, y: 5 }, 'aimed');
  state.map.tiles[5][7] = 'rock';
  const coverCalc = calculateHitChance(state, mokus, { x: 8, y: 5 }, 'aimed');
  assert.ok(coverCalc.chance < openCalc.chance);
});

test('stealth visibility: hidden to non-snipers, spotted by sniper within 4 tiles, revealed on adjacency or attack', () => {
  let state = makeFlatState();
  const sun = getUnit(state, 'sun');
  sun.x = 5;
  sun.y = 5;
  sun.facing = 2;
  state = applyAction(state, { type: 'TOGGLE_SNEAK', unitId: 'sun' }).state;

  const borz = getUnit(state, 'borz');
  borz.x = 8;
  borz.y = 5;
  borz.facing = 6;

  const karvaly = getUnit(state, 'karvaly');
  karvaly.x = 10;
  karvaly.y = 5;
  karvaly.facing = 6;

  assert.equal(canUnitSeeUnit(state, borz, getUnit(state, 'sun')), false);
  assert.equal(canUnitSeeUnit(state, karvaly, getUnit(state, 'sun')), false); // dist 5 > 4
  karvaly.x = 9;
  assert.equal(canUnitSeeUnit(state, karvaly, getUnit(state, 'sun')), true); // dist 4 <= 4

  const moved = applyAction(state, { type: 'MOVE', unitId: 'sun', toX: 7, toY: 5 }).state;
  assert.equal(getUnit(moved, 'sun').isSneaking, false);
  assert.equal(getUnit(moved, 'sun').stealthRevealed, true);

  let s2 = makeFlatState();
  getUnit(s2, 'sun').x = 5;
  getUnit(s2, 'sun').y = 5;
  getUnit(s2, 'borz').x = 8;
  getUnit(s2, 'borz').y = 5;
  s2 = applyAction(s2, { type: 'TOGGLE_SNEAK', unitId: 'sun' }).state;
  s2 = applyAction(s2, { type: 'ATTACK', unitId: 'sun', mode: 'snap', targetX: 8, targetY: 5 }, () => 0.1).state;
  assert.equal(getUnit(s2, 'sun').isSneaking, false);
});

test('traps: max 3, sniper sees within 4 tiles, ground enemy stops, takes damage and loses 15 AP', () => {
  let state = makeFlatState();
  const sun = getUnit(state, 'sun');
  sun.x = 5;
  sun.y = 5;
  sun.ap = 50;

  state = applyAction(state, { type: 'PLACE_TRAP', unitId: 'sun', x: 6, y: 5 }).state;
  state = applyAction(state, { type: 'PLACE_TRAP', unitId: 'sun', x: 6, y: 6 }).state;
  state = applyAction(state, { type: 'PLACE_TRAP', unitId: 'sun', x: 5, y: 6 }).state;
  assert.equal(getUnit(state, 'sun').trapsRemaining, 0);
  const fourth = applyAction(state, { type: 'PLACE_TRAP', unitId: 'sun', x: 4, y: 5 });
  assert.ok(fourth.error);

  const trap = state.traps[0]; // (6,5)
  const borz = getUnit(state, 'borz');
  borz.x = 8;
  borz.y = 5;
  borz.facing = 6;
  const karvaly = getUnit(state, 'karvaly');
  karvaly.x = 10;
  karvaly.y = 5;
  karvaly.facing = 6;

  assert.equal(canUnitSeeTrap(state, borz, trap), false);
  assert.equal(canUnitSeeTrap(state, karvaly, trap), true); // dist 4 <= 4
  karvaly.x = 11;
  assert.equal(canUnitSeeTrap(state, karvaly, trap), false); // dist 5 > 4

  state = applyAction(state, { type: 'END_TURN' }).state;
  state = applyAction(state, { type: 'START_TURN' }).state;
  const borzBefore = getUnit(state, 'borz');
  borzBefore.x = 8;
  borzBefore.y = 5;
  borzBefore.ap = 40;
  for (const u of state.units) {
    if (u.team === 'red') u.ammo = 0;
  }

  const afterMove = applyAction(state, { type: 'MOVE', unitId: 'borz', toX: 4, toY: 5 }).state;
  const borzAfter = getUnit(afterMove, 'borz');
  assert.equal(borzAfter.x, 6);
  assert.equal(borzAfter.y, 5);
  assert.equal(borzAfter.hp, 120 - (28 - 7));
  assert.equal(borzAfter.ap, 40 - 16 - 15);
  assert.equal(afterMove.traps.length, 2);
});

test('weapons, ammo, reload limits, puffball 2x2 AoE, and directional armor', () => {
  let state = makeFlatState();
  const tank = getUnit(state, 'vaddiszno');
  tank.x = 4;
  tank.y = 4;
  tank.facing = 2;

  const borz = getUnit(state, 'borz');
  borz.x = 7;
  borz.y = 4;
  borz.facing = 6;
  const nyest = getUnit(state, 'nyest');
  nyest.x = 8;
  nyest.y = 5;
  const roka = getUnit(state, 'roka');
  roka.x = 7;
  roka.y = 5;
  roka.isSneaking = true;

  state = applyAction(
    state,
    { type: 'ATTACK', unitId: 'vaddiszno', mode: 'aimed', targetX: 7, targetY: 4 },
    () => 0.01
  ).state;

  assert.equal(getUnit(state, 'vaddiszno').ammo, 0);
  assert.ok(getUnit(state, 'borz').hp < 120);
  assert.ok(getUnit(state, 'nyest').hp < 75);
  assert.ok(getUnit(state, 'roka').hp < 85);
  assert.equal(getUnit(state, 'roka').isSneaking, false);

  getUnit(state, 'vaddiszno').ap = 40;
  state = applyAction(state, { type: 'RELOAD', unitId: 'vaddiszno' }).state;
  assert.equal(getUnit(state, 'vaddiszno').ap, 15);
  assert.equal(getUnit(state, 'vaddiszno').ammo, 1);
  assert.equal(getUnit(state, 'vaddiszno').reserveAmmo, 2);

  assert.equal(attackSide({ x: 8, y: 4 }, { x: 7, y: 4 }, 2), 'front');
  assert.equal(attackSide({ x: 7, y: 5 }, { x: 7, y: 4 }, 2), 'side');
  assert.equal(attackSide({ x: 6, y: 4 }, { x: 7, y: 4 }, 2), 'back');

  const bagoly = getUnit(state, 'bagoly');
  bagoly.x = 5;
  bagoly.y = 4;
  const closeCalc = calculateHitChance(state, bagoly, { x: 7, y: 4 }, 'aimed');
  bagoly.x = 2;
  const farCalc = calculateHitChance(state, bagoly, { x: 7, y: 4 }, 'aimed');
  assert.ok(farCalc.chance > closeCalc.chance + 20);
});

test('opportunity fire requires ammo + AP + not sprinting, and victory triggers on elimination', () => {
  let state = makeFlatState();
  const nyest = getUnit(state, 'nyest');
  nyest.x = 8;
  nyest.y = 6;
  nyest.facing = 6;
  nyest.ap = 55;
  nyest.ammo = 5;

  const mokus = getUnit(state, 'mokus');
  mokus.x = 5;
  mokus.y = 6;
  mokus.ap = 55;

  const res = applyAction(state, { type: 'MOVE', unitId: 'mokus', toX: 6, toY: 6 }, () => 0.01);
  assert.ok(res.events.some((e) => e.type === 'opportunity_trigger'));
  assert.ok(getUnit(res.state, 'mokus').hp < 75);
  assert.equal(getUnit(res.state, 'nyest').ammo, 4);

  const s2 = makeFlatState();
  const n2 = getUnit(s2, 'nyest');
  n2.x = 8;
  n2.y = 6;
  n2.facing = 6;
  n2.ammo = 0;
  getUnit(s2, 'mokus').x = 5;
  getUnit(s2, 'mokus').y = 6;
  const resNoAmmo = applyAction(s2, { type: 'MOVE', unitId: 'mokus', toX: 6, toY: 6 }, () => 0.01);
  assert.equal(resNoAmmo.events.some((e) => e.type === 'opportunity_trigger'), false);

  const s3 = makeFlatState();
  for (const u of s3.units) {
    if (u.team === 'blue' && u.id !== 'borz') u.alive = false;
  }
  const b3 = getUnit(s3, 'borz');
  b3.x = 5;
  b3.y = 4;
  b3.hp = 5;
  b3.armor = { front: 0, side: 0, back: 0 };
  const t3 = getUnit(s3, 'vaddiszno');
  t3.x = 4;
  t3.y = 4;
  const winRes = applyAction(s3, { type: 'ATTACK', unitId: 'vaddiszno', mode: 'melee', targetX: 5, targetY: 4 }, () => 0.01);
  assert.equal(winRes.state.phase, 'victory');
  assert.equal(winRes.state.winner, 'red');
});

test('all 4 maps are point-symmetric, have valid objectives, and are ground-connected', () => {
  assert.equal(MAP_LIST.length, 4);
  for (const mapDef of MAP_LIST) {
    const map = buildMapGrid(mapDef.id);
    assert.equal(map.width, 16);
    assert.equal(map.height, 16);
    for (let y = 0; y < 16; y++) {
      for (let x = 0; x < 16; x++) {
        assert.equal(map.tiles[y][x], map.tiles[15 - y][15 - x], `${map.id} symmetry at ${x},${y}`);
      }
    }

    // Verify objectives lie on valid tiles
    assert.ok(TERRAIN[map.tiles[map.objectives.flags.red.y][map.objectives.flags.red.x]].passable);
    assert.ok(TERRAIN[map.tiles[map.objectives.flags.blue.y][map.objectives.flags.blue.x]].passable);
    assert.equal(map.objectives.flags.redDelivery.length, 4);
    assert.equal(map.objectives.flags.blueDelivery.length, 4);
    for (const d of [...map.objectives.flags.redDelivery, ...map.objectives.flags.blueDelivery]) {
      assert.ok(TERRAIN[map.tiles[d.y][d.x]].passable, `${map.id} ctf delivery ${d.x},${d.y}`);
    }
    for (const g of map.objectives.breakthrough.goals) {
      assert.ok(TERRAIN[map.tiles[g.y][g.x]].passable, `${map.id} goal ${g.x},${g.y}`);
    }
    for (const t of map.objectives.breakthrough.traps) {
      assert.ok(TERRAIN[map.tiles[t.y][t.x]].trappable, `${map.id} trap ${t.x},${t.y}`);
    }
    for (const kp of map.objectives.kothPoints) {
      assert.ok(TERRAIN[map.tiles[kp.y][kp.x]].passable, `${map.id} koth ${kp.x},${kp.y}`);
    }

    // BFS walkability from Red flag (2,2) to Blue flag (13,13), goals, and KOTH points
    const visited = new Set(['2,2']);
    const q = [{ x: 2, y: 2 }];
    while (q.length > 0) {
      const cur = q.shift();
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          if (dx === 0 && dy === 0) continue;
          const nx = cur.x + dx;
          const ny = cur.y + dy;
          if (nx < 0 || ny < 0 || nx >= 16 || ny >= 16) continue;
          if (!TERRAIN[map.tiles[ny][nx]].passable) continue;
          const k = `${nx},${ny}`;
          if (!visited.has(k)) {
            visited.add(k);
            q.push({ x: nx, y: ny });
          }
        }
      }
    }
    assert.ok(visited.has('13,13'), `${map.id} Red->Blue connected`);
    for (const g of map.objectives.breakthrough.goals) {
      assert.ok(visited.has(`${g.x},${g.y}`), `${map.id} goal connected`);
    }
    for (const kp of map.objectives.kothPoints) {
      assert.ok(visited.has(`${kp.x},${kp.y}`), `${map.id} koth ${kp.id} connected`);
    }
  }
});

test('CTF mode: own flag unsteppable, dropped flag stays on ground, victory on any of 4 delivery tiles', () => {
  // 1. Cannot deploy onto own flag tile in CTF setup
  let setup = createInitialState('tolgyes', { modeId: 'ctf' });
  setup = applyAction(setup, { type: 'BUY_UNIT', classId: 'tank' }).state;
  setup = applyAction(setup, { type: 'FINISH_SHOP' }).state;
  assert.ok(applyAction(setup, { type: 'DEPLOY_UNIT', unitId: setup.units[0].id, x: 2, y: 2 }).error);

  let state = createInitialState('tolgyes', { skipSetup: true, modeId: 'ctf' });
  for (let y = 0; y < 16; y++) {
    for (let x = 0; x < 16; x++) state.map.tiles[y][x] = 'grass';
  }
  for (const u of state.units) {
    if (u.team === 'blue') u.ammo = 0;
  }

  // Own unit cannot move onto own flag tile (2,2)
  const vaddiszno = getUnit(state, 'vaddiszno');
  assert.ok(applyAction(state, { type: 'MOVE', unitId: 'vaddiszno', toX: 2, toY: 2 }).error);
  vaddiszno.x = 0;
  vaddiszno.y = 0;

  const sun = getUnit(state, 'sun');
  sun.x = 12;
  sun.y = 13;
  sun.ap = 50;
  state = applyAction(state, { type: 'TOGGLE_SNEAK', unitId: 'sun' }).state;

  // Step onto Blue flag (13,13)
  state = applyAction(state, { type: 'MOVE', unitId: 'sun', toX: 13, toY: 13 }).state;
  assert.equal(state.objectivesState.flags.blue.carrierId, 'sun');
  assert.equal(getUnit(state, 'sun').isSneaking, false);
  assert.ok(applyAction(state, { type: 'TOGGLE_SNEAK', unitId: 'sun' }).error);

  // Move carrier to (11,12) away from Blue base, then KO it
  getUnit(state, 'sun').x = 11;
  getUnit(state, 'sun').y = 12;
  state.objectivesState.flags.blue.x = 11;
  state.objectivesState.flags.blue.y = 12;

  state = applyAction(state, { type: 'END_TURN' }).state;
  state = applyAction(state, { type: 'START_TURN' }).state;
  const borz = getUnit(state, 'borz');
  borz.x = 12;
  borz.y = 12;
  borz.ap = 40;
  getUnit(state, 'sun').hp = 5;
  getUnit(state, 'sun').armor = { front: 0, side: 0, back: 0 };
  state = applyAction(state, { type: 'ATTACK', unitId: 'borz', mode: 'melee', targetX: 11, targetY: 12 }, () => 0.01).state;
  assert.equal(state.objectivesState.flags.blue.carrierId, null);
  assert.equal(state.objectivesState.flags.blue.atBase, false);
  assert.equal(state.objectivesState.flags.blue.x, 11);
  assert.equal(state.objectivesState.flags.blue.y, 12);

  // Blue still CANNOT step onto or return its own dropped flag at (11,12)!
  assert.ok(applyAction(state, { type: 'MOVE', unitId: 'borz', toX: 11, toY: 12 }).error);

  // Red Scout picks up dropped Blue flag at (11,12) and delivers it to delivery tile (3,2) -> Victory!
  const nyest = getUnit(state, 'nyest');
  nyest.x = 0;
  nyest.y = 0;
  const mokus = getUnit(state, 'mokus');
  mokus.x = 10;
  mokus.y = 12;
  state = applyAction(state, { type: 'END_TURN' }).state;
  state = applyAction(state, { type: 'START_TURN' }).state;
  state = applyAction(state, { type: 'MOVE', unitId: 'mokus', toX: 11, toY: 12 }).state;
  assert.equal(state.objectivesState.flags.blue.carrierId, 'mokus');

  // Move next to delivery tile (3,2) and step onto it
  getUnit(state, 'mokus').x = 4;
  getUnit(state, 'mokus').y = 2;
  getUnit(state, 'mokus').ap = 55;
  state = applyAction(state, { type: 'MOVE', unitId: 'mokus', toX: 3, toY: 2 }).state;
  assert.equal(state.phase, 'victory');
  assert.equal(state.winner, 'red');
});

test('Breakthrough mode: 50% neutral traps outside deploy zones, puffball clears traps, and full-squad >= enemy victory', () => {
  const allTrapsState = createInitialState('tolgyes', { skipSetup: true, modeId: 'breakthrough', rng: () => 0.1 });
  const redZone = allTrapsState.map.deployZones.red;
  const blueZone = allTrapsState.map.deployZones.blue;
  const inZone = (x, y, z) => x >= z.minX && x <= z.maxX && y >= z.minY && y <= z.maxY;

  let expectedEligible = 0;
  for (let y = 0; y < 16; y++) {
    for (let x = 0; x < 16; x++) {
      if (inZone(x, y, redZone) || inZone(x, y, blueZone)) continue;
      if (TERRAIN[allTrapsState.map.tiles[y][x]].trappable) expectedEligible += 1;
    }
  }
  assert.equal(allTrapsState.traps.length, expectedEligible);
  assert.equal(
    allTrapsState.traps.some((t) => inZone(t.x, t.y, redZone) || inZone(t.x, t.y, blueZone)),
    false
  );

  const noTrapsState = createInitialState('tolgyes', { skipSetup: true, modeId: 'breakthrough', rng: () => 0.9 });
  assert.equal(noTrapsState.traps.length, 0);

  // Sniper spots neutral trap at <= 4 tiles and not at 5 tiles, puffball destroys traps in 2x2
  let state = createInitialState('tolgyes', { skipSetup: true, modeId: 'breakthrough', rng: () => 0.1 });
  for (let y = 0; y < 16; y++) {
    for (let x = 0; x < 16; x++) state.map.tiles[y][x] = 'grass';
  }
  const sampleTrap = state.traps.find((t) => t.x === 6 && t.y === 6);
  assert.ok(sampleTrap);
  const bagoly = getUnit(state, 'bagoly');
  bagoly.x = 2;
  bagoly.y = 6;
  bagoly.facing = 2;
  assert.equal(canUnitSeeTrap(state, bagoly, sampleTrap), true); // dist 4
  bagoly.x = 1;
  assert.equal(canUnitSeeTrap(state, bagoly, sampleTrap), false); // dist 5

  const tank = getUnit(state, 'vaddiszno');
  tank.x = 3;
  tank.y = 6;
  tank.ap = 40;
  const beforeTrapCount = state.traps.length;
  state = applyAction(state, { type: 'ATTACK', unitId: 'vaddiszno', mode: 'aimed', targetX: 6, targetY: 6 }, () => 0.01).state;
  assert.ok(state.traps.length < beforeTrapCount);

  // Breakthrough victory conditions:
  // 1) Partial squad in Blue deploy zone does NOT win
  let s1 = createInitialState('tolgyes', { skipSetup: true, modeId: 'breakthrough', rng: () => 0.9 });
  for (let y = 0; y < 16; y++) {
    for (let x = 0; x < 16; x++) s1.map.tiles[y][x] = 'grass';
  }
  for (const u of s1.units) {
    if (u.team === 'blue') u.ammo = 0;
  }
  getUnit(s1, 'sun').alive = false;
  getUnit(s1, 'bagoly').alive = false;
  getUnit(s1, 'vaddiszno').x = 12;
  getUnit(s1, 'vaddiszno').y = 12;
  getUnit(s1, 'mokus').x = 10;
  getUnit(s1, 'mokus').y = 12;
  s1 = applyAction(s1, { type: 'MOVE', unitId: 'mokus', toX: 11, toY: 12 }).state;
  // Both living Red units (2) are in Blue zone, BUT Blue has 4 alive -> 2 < 4 -> NO win yet!
  assert.equal(s1.phase, 'playing');

  // 2) All 2 living Red units in Blue zone with 3 living Blue units (2 < 3) still NO win; killing 1 Blue unit makes 2 >= 2 -> Red wins immediately!
  getUnit(s1, 'karvaly').alive = false;
  getUnit(s1, 'borz').x = 12;
  getUnit(s1, 'borz').y = 13;
  getUnit(s1, 'borz').hp = 5;
  getUnit(s1, 'borz').armor = { front: 0, side: 0, back: 0 };
  getUnit(s1, 'nyest').x = 15;
  getUnit(s1, 'nyest').y = 15;
  getUnit(s1, 'roka').x = 14;
  getUnit(s1, 'roka').y = 15;
  getUnit(s1, 'vaddiszno').ap = 40;
  const winAfterKill = applyAction(s1, { type: 'ATTACK', unitId: 'vaddiszno', mode: 'melee', targetX: 12, targetY: 13 }, () => 0.01).state;
  assert.equal(winAfterKill.phase, 'victory');
  assert.equal(winAfterKill.winner, 'red');

  // 3) Moving last living unit into enemy deploy zone (including flying Sniper) when >= enemy alive triggers win
  let s2 = createInitialState('tolgyes', { skipSetup: true, modeId: 'breakthrough', rng: () => 0.9 });
  for (let y = 0; y < 16; y++) {
    for (let x = 0; x < 16; x++) s2.map.tiles[y][x] = 'grass';
  }
  for (const id of ['vaddiszno', 'mokus', 'sun', 'borz', 'nyest', 'roka']) {
    getUnit(s2, id).alive = false;
  }
  // Red has 1 alive (bagoly flying), Blue has 1 alive (karvaly) -> 1 >= 1 when bagoly enters Blue deploy zone
  getUnit(s2, 'karvaly').ammo = 0;
  getUnit(s2, 'karvaly').x = 15;
  getUnit(s2, 'karvaly').y = 15;
  const sBagoly = getUnit(s2, 'bagoly');
  sBagoly.x = 10;
  sBagoly.y = 12;
  sBagoly.ap = 45;
  const winOnStep = applyAction(s2, { type: 'MOVE', unitId: 'bagoly', toX: 11, toY: 12 }).state;
  assert.equal(winOnStep.phase, 'victory');
  assert.equal(winOnStep.winner, 'red');
});

test('KOTH mode: holding points scores at start of turn and reaches 6 points to win', () => {
  let state = createInitialState('tolgyes', { skipSetup: true, modeId: 'koth' });
  const kp1 = state.objectivesState.kothPoints[0];
  const kp2 = state.objectivesState.kothPoints[1];

  getUnit(state, 'mokus').x = kp1.x;
  getUnit(state, 'mokus').y = kp1.y;
  getUnit(state, 'sun').x = kp2.x;
  getUnit(state, 'sun').y = kp2.y;
  state.objectivesState.scores.red = 4;

  // Red ends turn -> Blue turn (Blue holds 0)
  state = applyAction(state, { type: 'END_TURN' }).state;
  assert.equal(state.objectivesState.scores.blue, 0);
  state = applyAction(state, { type: 'START_TURN' }).state;

  // Blue ends turn -> Red starts turn holding 2 points -> 4 + 2 = 6 -> Red wins!
  state = applyAction(state, { type: 'END_TURN' }).state;
  assert.equal(state.objectivesState.scores.red, 6);
  assert.equal(state.phase, 'victory');
  assert.equal(state.winner, 'red');
});

test('opportunity fire: max 1 shot per defender per turn, toggleable globally and per unit, disabled on sneak', () => {
  // 1. Multi-step enemy move only triggers 1 shot from defender in the same turn
  let state = makeFlatState();
  const nyest = getUnit(state, 'nyest');
  nyest.x = 8;
  nyest.y = 6;
  nyest.facing = 6;
  nyest.ap = 55;
  nyest.ammo = 5;

  const mokus = getUnit(state, 'mokus');
  mokus.x = 4;
  mokus.y = 6;
  mokus.ap = 55;

  const multiRes = applyAction(state, { type: 'MOVE', unitId: 'mokus', toX: 7, toY: 6 }, () => 0.01);
  const triggers = multiRes.events.filter((e) => e.type === 'opportunity_trigger');
  assert.equal(triggers.length, 1);
  assert.equal(getUnit(multiRes.state, 'nyest').ammo, 4);
  assert.equal(getUnit(multiRes.state, 'nyest').opportunityFiredThisTurn, true);

  // Resets on END_TURN
  let turned = applyAction(multiRes.state, { type: 'END_TURN' }).state;
  assert.equal(getUnit(turned, 'nyest').opportunityFiredThisTurn, false);

  // 2. Per-unit TOGGLE_OVERWATCH suppresses opportunity fire at 0 AP
  let s2 = makeFlatState();
  const bagoly = getUnit(s2, 'bagoly');
  const beforeAp = bagoly.ap;
  s2 = applyAction(s2, { type: 'TOGGLE_OVERWATCH', unitId: 'bagoly' }).state;
  assert.equal(getUnit(s2, 'bagoly').overwatch, false);
  assert.equal(getUnit(s2, 'bagoly').ap, beforeAp);

  // Entering stealth disables overwatch
  s2 = applyAction(s2, { type: 'TOGGLE_SNEAK', unitId: 'sun' }).state;
  assert.equal(getUnit(s2, 'sun').overwatch, false);

  // Move blue unit in front of bagoly (which has overwatch=false) -> no shot
  s2 = applyAction(s2, { type: 'END_TURN' }).state;
  s2 = applyAction(s2, { type: 'START_TURN' }).state;
  getUnit(s2, 'vaddiszno').overwatch = false;
  getUnit(s2, 'mokus').overwatch = false;
  const b2 = getUnit(s2, 'borz');
  b2.x = 4;
  b2.y = 2;
  const noOverwatchMove = applyAction(s2, { type: 'MOVE', unitId: 'borz', toX: 3, toY: 2 }, () => 0.01);
  assert.equal(noOverwatchMove.events.some((e) => e.type === 'opportunity_trigger'), false);

  // 3. Global allowOpportunityFire: false disables all reaction fire and blocks TOGGLE_OVERWATCH
  const s3 = createInitialState('tolgyes', { skipSetup: true, allowOpportunityFire: false });
  for (let y = 0; y < 16; y++) {
    for (let x = 0; x < 16; x++) s3.map.tiles[y][x] = 'grass';
  }
  assert.ok(applyAction(s3, { type: 'TOGGLE_OVERWATCH', unitId: 'vaddiszno' }).error);
  const n3 = getUnit(s3, 'nyest');
  n3.x = 8;
  n3.y = 6;
  n3.facing = 6;
  getUnit(s3, 'mokus').x = 5;
  getUnit(s3, 'mokus').y = 6;
  const disabledRes = applyAction(s3, { type: 'MOVE', unitId: 'mokus', toX: 6, toY: 6 }, () => 0.01);
  assert.equal(disabledRes.events.some((e) => e.type === 'opportunity_trigger'), false);
});

test('melee opportunity attack on disengagement: 0 AP/ammo, max once per turn, stops fleeing unit on KO, ignores staying adjacent', () => {
  let state = makeFlatState();
  for (const u of state.units) {
    if (u.team === 'blue') {
      u.ammo = 0;
      u.ap = 0;
    }
  }

  const borz = getUnit(state, 'borz');
  borz.x = 6;
  borz.y = 5;

  const mokus = getUnit(state, 'mokus');
  mokus.x = 5;
  mokus.y = 5;
  mokus.ap = 55;

  // Staying adjacent (5,5) -> (5,4) does NOT trigger melee opportunity attack
  const stayAdj = applyAction(state, { type: 'MOVE', unitId: 'mokus', toX: 5, toY: 4 }, () => 0.01);
  assert.equal(stayAdj.events.some((e) => e.type === 'melee_opportunity_trigger'), false);
  assert.equal(getUnit(stayAdj.state, 'mokus').hp, 75);

  // Stepping away (5,4) -> (3,4) leaves adjacency of (6,5) -> triggers free melee OA even with 0 AP & 0 ammo
  const flee = applyAction(stayAdj.state, { type: 'MOVE', unitId: 'mokus', toX: 3, toY: 4 }, () => 0.01);
  assert.equal(flee.events.filter((e) => e.type === 'melee_opportunity_trigger').length, 1);
  assert.ok(getUnit(flee.state, 'mokus').hp < 75);
  assert.equal(getUnit(flee.state, 'borz').meleeOpportunityUsedThisTurn, true);

  // Another unit stepping away from borz in the same turn is NOT hit again
  const sun = getUnit(flee.state, 'sun');
  sun.x = 7;
  sun.y = 5;
  sun.ap = 50;
  const secondFlee = applyAction(flee.state, { type: 'MOVE', unitId: 'sun', toX: 8, toY: 5 }, () => 0.01);
  assert.equal(secondFlee.events.some((e) => e.type === 'melee_opportunity_trigger'), false);

  // If fleeing unit dies from melee OA, it falls at prevPos and never enters destination
  let s2 = makeFlatState();
  for (const u of s2.units) {
    if (u.team === 'blue') {
      u.ammo = 0;
      u.ap = 0;
    }
  }
  getUnit(s2, 'borz').x = 6;
  getUnit(s2, 'borz').y = 5;
  const weakMokus = getUnit(s2, 'mokus');
  weakMokus.x = 5;
  weakMokus.y = 5;
  weakMokus.hp = 5;
  const fatalFlee = applyAction(s2, { type: 'MOVE', unitId: 'mokus', toX: 3, toY: 5 }, () => 0.01);
  assert.equal(getUnit(fatalFlee.state, 'mokus').alive, false);
  assert.equal(getUnit(fatalFlee.state, 'mokus').x, 5);
  assert.equal(getUnit(fatalFlee.state, 'mokus').y, 5);
});

test('online mode: skipHandoff bypasses handoff curtain on END_TURN while keeping KOTH victory', () => {
  let state = createInitialState('tolgyes', { skipSetup: true, skipHandoff: true, modeId: 'koth' });
  assert.equal(state.phase, 'playing');
  assert.equal(state.activeTeam, 'red');

  state = applyAction(state, { type: 'END_TURN' }).state;
  assert.equal(state.phase, 'playing');
  assert.equal(state.nextPhaseAfterHandoff, null);
  assert.equal(state.activeTeam, 'blue');

  const kp1 = state.objectivesState.kothPoints[0];
  const kp2 = state.objectivesState.kothPoints[1];
  getUnit(state, 'mokus').x = kp1.x;
  getUnit(state, 'mokus').y = kp1.y;
  getUnit(state, 'sun').x = kp2.x;
  getUnit(state, 'sun').y = kp2.y;
  state.objectivesState.scores.red = 4;

  state = applyAction(state, { type: 'END_TURN' }).state;
  assert.equal(state.phase, 'victory');
  assert.equal(state.winner, 'red');
});

test('online parallel setup: createTeamSetupState + createBattleStateFromSetups builds clean Turn 1 state', () => {
  const cfg = {
    mapId: 'labirintus',
    modeId: 'ctf',
    startingBudget: 650,
    allowOpportunityFire: true,
  };

  let redSetup = createTeamSetupState(cfg, 'red');
  assert.equal(redSetup.activeTeam, 'red');
  assert.equal(redSetup.phase, 'shop');
  redSetup = applyAction(redSetup, { type: 'BUY_UNIT', classId: 'tank' }).state;
  redSetup = applyAction(redSetup, { type: 'BUY_UNIT', classId: 'scout' }).state;
  redSetup = applyAction(redSetup, { type: 'FINISH_SHOP' }).state;
  redSetup = applyAction(redSetup, { type: 'AUTO_DEPLOY' }).state;

  let blueSetup = createTeamSetupState(cfg, 'blue');
  assert.equal(blueSetup.activeTeam, 'blue');
  assert.equal(blueSetup.phase, 'shop');
  blueSetup = applyAction(blueSetup, { type: 'APPLY_PRESET_SQUAD' }).state;
  blueSetup = applyAction(blueSetup, { type: 'FINISH_SHOP' }).state;
  blueSetup = applyAction(blueSetup, { type: 'AUTO_DEPLOY' }).state;

  const battle = createBattleStateFromSetups(cfg, redSetup.units, blueSetup.units);
  assert.equal(battle.phase, 'playing');
  assert.equal(battle.turnNumber, 1);
  assert.equal(battle.activeTeam, 'red');
  assert.equal(battle.skipHandoff, true);
  assert.equal(battle.gameMode, 'ctf');
  assert.equal(battle.map.id, 'labirintus');
  assert.equal(battle.units.length, 6);
  const ids = new Set(battle.units.map((u) => u.id));
  assert.equal(ids.size, 6);
  assert.ok(battle.units.every((u) => u.deployed && u.alive));
  assert.deepEqual(JSON.parse(JSON.stringify(battle)), battle);
});

test('visibilityFilter hides Fog-of-War enemy traps, stealth, and unseen moves while passing visible events', () => {
  const prevState = makeFlatState();
  const nextState = makeFlatState();

  const vaddiszno = getUnit(prevState, 'vaddiszno');
  vaddiszno.x = 2;
  vaddiszno.y = 2;
  vaddiszno.facing = 2;
  getUnit(nextState, 'vaddiszno').x = 2;
  getUnit(nextState, 'vaddiszno').y = 2;
  getUnit(nextState, 'vaddiszno').facing = 2;

  for (const id of ['mokus', 'bagoly', 'sun']) {
    getUnit(prevState, id).alive = false;
    getUnit(nextState, id).alive = false;
  }

  const borzPrev = getUnit(prevState, 'borz');
  borzPrev.x = 14;
  borzPrev.y = 14;
  const borzNext = getUnit(nextState, 'borz');
  borzNext.x = 13;
  borzNext.y = 14;

  const nyestPrev = getUnit(prevState, 'nyest');
  nyestPrev.x = 4;
  nyestPrev.y = 2;
  const nyestNext = getUnit(nextState, 'nyest');
  nyestNext.x = 5;
  nyestNext.y = 2;

  const events = [
    { type: 'move', unitId: 'borz', steps: [{ x: 14, y: 14 }, { x: 13, y: 14 }], canFly: false },
    { type: 'trap_placed', trapId: 't_blue', unitId: 'roka', x: 12, y: 12 },
    { type: 'sneak_on', unitId: 'roka', x: 12, y: 12 },
    { type: 'move', unitId: 'nyest', steps: [{ x: 4, y: 2 }, { x: 5, y: 2 }], canFly: false },
    { type: 'projectile', weaponId: 'acorn_pistol', attackerId: 'nyest', targetId: 'vaddiszno', fromX: 5, fromY: 2, toX: 2, toY: 2, hit: true },
    { type: 'damage', unitId: 'vaddiszno', x: 2, y: 2, amount: 12 },
    { type: 'flag_pickup', flagTeam: 'red', unitId: 'nyest', x: 5, y: 2 },
  ];

  const redEvents = filterEventsForViewer(prevState, nextState, events, 'red');
  assert.equal(redEvents.some((e) => e.unitId === 'borz'), false);
  assert.equal(redEvents.some((e) => e.type === 'trap_placed'), false);
  assert.equal(redEvents.some((e) => e.type === 'sneak_on'), false);
  assert.equal(redEvents.some((e) => e.type === 'move' && e.unitId === 'nyest'), true);
  assert.equal(redEvents.some((e) => e.type === 'projectile'), true);
  assert.equal(redEvents.some((e) => e.type === 'damage'), true);
  assert.equal(redEvents.some((e) => e.type === 'flag_pickup'), true);

  nextState.log = [
    'Róka csapdát állított (12,12).',
    'Róka osonni kezdett (őrtűz kikapcsolva).',
    'Sün csapdát állított (3,3).',
    'Nyest eltalálta: Vaddisznó (-12 HP).',
  ];
  const redLog = filterLogForViewer(nextState, 'red', true);
  assert.equal(redLog.length, 2);
  assert.ok(redLog.some((l) => l.startsWith('Sün')));
  assert.ok(redLog.some((l) => l.startsWith('Nyest')));
});

test('localSave & playerId persistence: empty shop skipped, active match saved/loaded, victory clears', () => {
  const mem = new Map();
  const mockStorage = {
    getItem: (k) => (mem.has(k) ? mem.get(k) : null),
    setItem: (k, v) => mem.set(k, String(v)),
    removeItem: (k) => mem.delete(k),
  };

  // Persistent player ID reuses same ID across calls on same storage
  const pid1 = getOrCreatePlayerId(mockStorage);
  const pid2 = getOrCreatePlayerId(mockStorage);
  assert.ok(pid1);
  assert.equal(pid1, pid2);

  // Empty untouched shop is NOT saved
  let s = createInitialState('tolgyes');
  assert.equal(saveHotseatState(s, mockStorage), false);
  assert.equal(loadHotseatSave(mockStorage), null);

  // Buying a unit in shop saves state
  s = applyAction(s, { type: 'BUY_UNIT', classId: 'tank' }).state;
  assert.equal(saveHotseatState(s, mockStorage), true);
  let loaded = loadHotseatSave(mockStorage);
  assert.ok(loaded);
  assert.equal(loaded.state.units.length, 1);
  assert.equal(describeHotseatSave(loaded), 'Toborzás — Piros');

  // Playing state saves & describes turn/team
  const playing = createInitialState('tolgyes', { skipSetup: true });
  playing.turnNumber = 3;
  playing.activeTeam = 'blue';
  assert.equal(saveHotseatState(playing, mockStorage), true);
  loaded = loadHotseatSave(mockStorage);
  assert.equal(describeHotseatSave(loaded), '3. kör — Kék');
  assert.deepEqual(loaded.state, playing);

  // Victory automatically clears saved hot-seat match
  playing.phase = 'victory';
  playing.winner = 'blue';
  assert.equal(saveHotseatState(playing, mockStorage), false);
  assert.equal(loadHotseatSave(mockStorage), null);

  // Manual clear removes any existing save
  playing.phase = 'playing';
  saveHotseatState(playing, mockStorage);
  assert.ok(loadHotseatSave(mockStorage));
  clearHotseatSave(mockStorage);
  assert.equal(loadHotseatSave(mockStorage), null);
});

test('trapper can disarm enemy and neutral traps (10 AP, range <= 1) without breaking stealth, cannot disarm own traps', () => {
  let state = makeFlatState();
  for (const u of state.units) {
    if (u.team === 'blue') u.ammo = 0;
  }

  const mokus = getUnit(state, 'mokus');
  mokus.x = 2;
  mokus.y = 2;
  const sun = getUnit(state, 'sun');
  sun.x = 5;
  sun.y = 5;
  sun.ap = 50;

  // Place own trap at (4,5), add neutral trap at (6,5) and enemy trap at (5,6) and distant trap at (8,8)
  state = applyAction(state, { type: 'PLACE_TRAP', unitId: 'sun', x: 4, y: 5 }).state; // 35 AP left
  state.traps.push({ id: 't_neutral', team: 'neutral', ownerId: null, x: 6, y: 5, dmg: 24, apLoss: 15 });
  state.traps.push({ id: 't_enemy', team: 'blue', ownerId: 'roka', x: 5, y: 6 });
  state.traps.push({ id: 't_far', team: 'blue', ownerId: 'roka', x: 8, y: 8 });

  // Enter stealth (4 AP -> 31 AP)
  state = applyAction(state, { type: 'TOGGLE_SNEAK', unitId: 'sun' }).state;
  assert.equal(getUnit(state, 'sun').ap, 31);
  assert.equal(getUnit(state, 'sun').isSneaking, true);

  // Non-trapper cannot disarm
  assert.ok(applyAction(state, { type: 'DISARM_TRAP', unitId: 'mokus', x: 2, y: 3 }).error);

  // Cannot disarm own trap without losing AP
  const ownErr = applyAction(state, { type: 'DISARM_TRAP', unitId: 'sun', x: 4, y: 5 });
  assert.ok(ownErr.error);
  assert.equal(getUnit(state, 'sun').ap, 31);

  // Cannot disarm beyond range 1 without losing AP
  const farErr = applyAction(state, { type: 'DISARM_TRAP', unitId: 'sun', x: 8, y: 8 });
  assert.ok(farErr.error);
  assert.equal(getUnit(state, 'sun').ap, 31);

  // Disarm adjacent neutral trap (10 AP, stealth preserved!)
  const neutralRes = applyAction(state, { type: 'DISARM_TRAP', unitId: 'sun', x: 6, y: 5 });
  assert.equal(neutralRes.error, undefined);
  assert.equal(getUnit(neutralRes.state, 'sun').ap, 21);
  assert.equal(getUnit(neutralRes.state, 'sun').isSneaking, true);
  assert.equal(neutralRes.state.traps.some((t) => t.id === 't_neutral'), false);
  assert.ok(neutralRes.events.some((e) => e.type === 'trap_disarmed' && e.found === true));

  // Disarm adjacent enemy trap (10 AP)
  const enemyRes = applyAction(neutralRes.state, { type: 'DISARM_TRAP', unitId: 'sun', x: 5, y: 6 });
  assert.equal(getUnit(enemyRes.state, 'sun').ap, 11);
  assert.equal(enemyRes.state.traps.some((t) => t.id === 't_enemy'), false);
  assert.ok(enemyRes.events.some((e) => e.type === 'trap_disarmed' && e.found === true));

  // Sweep empty trappable tile (10 AP, found: false)
  const emptyRes = applyAction(enemyRes.state, { type: 'DISARM_TRAP', unitId: 'sun', x: 6, y: 6 });
  assert.equal(getUnit(emptyRes.state, 'sun').ap, 1);
  assert.ok(emptyRes.events.some((e) => e.type === 'trap_disarmed' && e.found === false));

  // Blue viewer log filters out enemy empty sweep line
  const blueLog = filterLogForViewer(emptyRes.state, 'blue', true);
  assert.equal(blueLog.some((l) => l.includes('átvizsgálta a mezőt')), false);
});

test('AI setup (runAiSetup) configures and deploys valid squads across all 4 modes and 3 difficulties', () => {
  for (const modeId of ['elimination', 'ctf', 'koth', 'breakthrough']) {
    for (const diff of ['easy', 'normal', 'hard']) {
      let state = createInitialState('tolgyes', { modeId, skipHandoff: true });
      state = applyAction(state, { type: 'APPLY_PRESET_SQUAD' }).state;
      state = applyAction(state, { type: 'FINISH_SHOP' }).state;
      state = applyAction(state, { type: 'AUTO_DEPLOY' }).state;
      state = applyAction(state, { type: 'FINISH_DEPLOY' }).state;

      state = runAiSetup(state, 'blue', diff, () => 0.4);
      assert.equal(state.phase, 'playing');
      assert.equal(state.activeTeam, 'red');
      assert.equal(state.skipHandoff, true);

      const blueUnits = state.units.filter((u) => u.team === 'blue');
      assert.ok(blueUnits.length >= 1 && blueUnits.length <= MAX_SQUAD_SIZE);
      assert.ok(state.budgets.blue >= 0);
      for (const u of blueUnits) {
        assert.equal(u.deployed, true);
        assert.ok(isValidDeployTile(state.map, 'blue', u.x, u.y));
        if (modeId === 'ctf') {
          const bFlag = state.objectivesState.flags.blue;
          assert.equal(u.x === bFlag.x && u.y === bFlag.y, false);
        }
      }
    }
  }
});

test('AI combat & Fog-of-War fairness: attacks visible targets, never cheats stealth, avoids spotted traps, terminates turn', () => {
  // 1. Attacks visible Red enemy when in range
  let s1 = makeFlatState();
  s1.skipHandoff = true;
  s1 = applyAction(s1, { type: 'END_TURN' }).state; // Blue turn
  assert.equal(s1.activeTeam, 'blue');
  getUnit(s1, 'vaddiszno').x = 8;
  getUnit(s1, 'vaddiszno').y = 8;
  getUnit(s1, 'nyest').x = 11;
  getUnit(s1, 'nyest').y = 8;
  getUnit(s1, 'nyest').facing = 6; // facing west toward (8,8)

  const mem1 = createAiMemory();
  const ctx1 = createAiTurnContext();
  const act1 = chooseNextAiAction(s1, 'blue', 'hard', mem1, ctx1, () => 0.2);
  assert.equal(act1.type, 'ATTACK');
  assert.equal(act1.targetX, 8);
  assert.equal(act1.targetY, 8);

  // 2. Does NOT know about sneaking Trapper far away in Fog of War
  let s2 = makeFlatState();
  s2.skipHandoff = true;
  const sun = getUnit(s2, 'sun');
  sun.x = 3;
  sun.y = 3;
  sun.facing = 2;
  s2 = applyAction(s2, { type: 'TOGGLE_SNEAK', unitId: 'sun' }).state;
  for (const id of ['vaddiszno', 'mokus', 'bagoly']) {
    getUnit(s2, id).alive = false;
  }
  s2 = applyAction(s2, { type: 'END_TURN' }).state;
  getUnit(s2, 'borz').x = 11;
  getUnit(s2, 'borz').y = 11;
  getUnit(s2, 'borz').facing = 7;

  const mem2 = createAiMemory();
  updateCheck: {
    const ctx2 = createAiTurnContext();
    const act2 = chooseNextAiAction(s2, 'blue', 'hard', mem2, ctx2, () => 0.5);
    assert.equal(mem2.lastSeen.sun, undefined);
    assert.notEqual(act2.type, 'ATTACK');
    break updateCheck;
  }

  // 3. Full AI turn terminates cleanly with END_TURN without hitting spotted trap
  let s3 = makeFlatState();
  s3.skipHandoff = true;
  s3 = applyAction(s3, { type: 'END_TURN' }).state;
  getUnit(s3, 'karvaly').x = 13;
  getUnit(s3, 'karvaly').y = 12;
  getUnit(s3, 'karvaly').facing = 6;
  getUnit(s3, 'nyest').x = 12;
  getUnit(s3, 'nyest').y = 12;
  getUnit(s3, 'nyest').facing = 6;
  // Red trap right in front of Nyest at (11,12), spotted by Karvaly within 4 tiles
  s3.traps.push({ id: 't_vis', team: 'red', ownerId: 'sun', x: 11, y: 12 });

  const mem3 = createAiMemory();
  const ctx3 = createAiTurnContext();
  let steps = 0;
  let ended = false;
  while (steps < 40 && s3.phase === 'playing' && s3.activeTeam === 'blue') {
    const act = chooseNextAiAction(s3, 'blue', 'hard', mem3, ctx3, () => 0.3);
    const res = applyAction(s3, act);
    assert.equal(res.error, undefined);
    s3 = res.state;
    ctx3.totalActions += 1;
    if (act.unitId) ctx3.unitActions.set(act.unitId, (ctx3.unitActions.get(act.unitId) ?? 0) + 1);
    steps++;
    if (act.type === 'END_TURN') {
      ended = true;
      break;
    }
  }
  assert.ok(ended || s3.phase === 'victory');
  // Spotted trap at (11,12) was NOT triggered by Nyest!
  assert.equal(s3.traps.some((t) => t.id === 't_vis'), true);
});

test('soloSave persistence saves, restores difficulty + state, and clears on victory', () => {
  const mem = new Map();
  const mockStorage = {
    getItem: (k) => (mem.has(k) ? mem.get(k) : null),
    setItem: (k, v) => mem.set(k, String(v)),
    removeItem: (k) => mem.delete(k),
  };

  const state = createInitialState('tolgyes', { skipSetup: true, skipHandoff: true });
  state.turnNumber = 4;
  assert.equal(saveSoloState(state, 'hard', mockStorage), true);

  const loaded = loadSoloSave(mockStorage);
  assert.ok(loaded);
  assert.equal(loaded.difficulty, 'hard');
  assert.equal(describeSoloSave(loaded), '4. kör — Nehéz AI');
  assert.deepEqual(loaded.state, state);

  state.phase = 'victory';
  state.winner = 'red';
  assert.equal(saveSoloState(state, 'hard', mockStorage), false);
  assert.equal(loadSoloSave(mockStorage), null);

  state.phase = 'playing';
  saveSoloState(state, 'easy', mockStorage);
  assert.equal(describeSoloSave(loadSoloSave(mockStorage)), '4. kör — Könnyű AI');
  clearSoloSave(mockStorage);
  assert.equal(loadSoloSave(mockStorage), null);
});
