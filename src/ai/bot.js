import { isValidDeployTile } from '../data/maps.js';
import { TERRAIN } from '../data/terrain.js';
import { MAX_SQUAD_SIZE, getProgressiveUnitCost } from '../data/units.js';
import { calculateHitChance, getPuffballTiles, resolveArmorDamage } from '../engine/combat.js';
import { computeCoverBonus } from '../engine/combat.js';
import { computeTeamVisibility, hasShotLine } from '../engine/los.js';
import { computeReachableTiles, isOwnFlagBlockingTile } from '../engine/pathfinding.js';
import { applyAction } from '../engine/state.js';
import {
  attackSide,
  chebyshevDist,
  dirFromDelta,
  euclideanDist,
  getOtherTeam,
  getTrapAt,
  getUnitAt,
  inBounds,
  tileKey,
  turnCost,
} from '../engine/types.js';

export const AI_DIFFICULTIES = {
  easy: { id: 'easy', label: 'Könnyű', spendRatio: 0.72, maxUnits: 4, minHitChance: 22, jitter: 16 },
  normal: { id: 'normal', label: 'Közepes', spendRatio: 1.0, maxUnits: MAX_SQUAD_SIZE, minHitChance: 28, jitter: 5 },
  hard: { id: 'hard', label: 'Nehéz', spendRatio: 1.0, maxUnits: MAX_SQUAD_SIZE, minHitChance: 30, jitter: 0 },
};

const MODE_BUY_PRIORITY = {
  elimination: ['tank', 'scout', 'sniper', 'trapper', 'scout', 'tank', 'sniper'],
  ctf: ['scout', 'sniper', 'tank', 'trapper', 'scout', 'trapper', 'sniper'],
  koth: ['tank', 'trapper', 'scout', 'sniper', 'tank', 'scout', 'trapper'],
  breakthrough: ['sniper', 'trapper', 'tank', 'scout', 'sniper', 'trapper', 'tank'],
};

const CLASS_TURN_ORDER = {
  sniper: 0,
  trapper: 1,
  tank: 2,
  scout: 3,
};

export function createAiMemory() {
  return { lastSeen: {} };
}

export function createAiTurnContext() {
  return {
    movedUnits: new Set(),
    rotatedUnits: new Set(),
    trappedUnits: new Set(),
    doneUnits: new Set(),
    unitActions: new Map(),
    totalActions: 0,
  };
}

/**
 * Updates AI Fog-of-War memory using ONLY units currently visible to aiTeam.
 */
export function updateAiMemory(state, aiTeam, memory) {
  if (!memory) return createAiMemory();
  if (!memory.lastSeen) memory.lastSeen = {};
  const vis = computeTeamVisibility(state, aiTeam);

  for (const enemy of state.units) {
    if (enemy.team === aiTeam) continue;
    if (!enemy.alive) {
      delete memory.lastSeen[enemy.id];
      continue;
    }
    if (vis.visibleEnemyIds.has(enemy.id)) {
      memory.lastSeen[enemy.id] = { x: enemy.x, y: enemy.y, turn: state.turnNumber };
    }
  }

  for (const [eid, pos] of Object.entries(memory.lastSeen)) {
    if (vis.visibleTiles.has(tileKey(pos.x, pos.y)) && !vis.visibleEnemyIds.has(eid)) {
      delete memory.lastSeen[eid];
    }
  }
  return memory;
}

function getPreferredEnemySide(x, y, map) {
  // Prefer valid facing toward map center
  const dir = dirFromDelta(Math.round(7.5 - x), Math.round(7.5 - y));
  return dir !== null ? dir : 7;
}

/**
 * Executes the AI team's entire Shop + Deploy setup phase through to Turn 1 playing.
 */
export function runAiSetup(initialState, aiTeam = 'blue', difficulty = 'normal', rng = Math.random) {
  const diff = AI_DIFFICULTIES[difficulty] || AI_DIFFICULTIES.normal;
  let state = initialState;

  if (state.phase === 'handoff') {
    state = applyAction(state, { type: 'START_TURN' }, rng).state;
  }

  if (state.phase === 'shop' && state.activeTeam === aiTeam) {
    const startBudget = state.budgets[aiTeam] ?? state.startingBudget ?? 650;
    const targetReserve = Math.floor(startBudget * (1 - diff.spendRatio));
    const order = MODE_BUY_PRIORITY[state.gameMode] || MODE_BUY_PRIORITY.elimination;

    let bought = 0;
    let guard = 0;
    while (bought < diff.maxUnits && guard < 24) {
      guard++;
      const cid = order[bought % order.length];
      const owned = state.units.filter((u) => u.team === aiTeam && u.classId === cid).length;
      const cost = getProgressiveUnitCost(cid, owned);
      const remainingAfter = (state.budgets[aiTeam] ?? 0) - cost;

      if (bought > 0 && remainingAfter < targetReserve) break;
      const res = applyAction(state, { type: 'BUY_UNIT', classId: cid }, rng);
      if (res.error) {
        // Try cheapest affordable class if preferred couldn't be afforded
        let boughtFallback = false;
        for (const alt of ['scout', 'trapper', 'sniper', 'tank']) {
          const altRes = applyAction(state, { type: 'BUY_UNIT', classId: alt }, rng);
          if (!altRes.error) {
            state = altRes.state;
            bought++;
            boughtFallback = true;
            break;
          }
        }
        if (!boughtFallback) break;
      } else {
        state = res.state;
        bought++;
      }
    }

    if (state.units.filter((u) => u.team === aiTeam).length === 0) {
      state = applyAction(state, { type: 'BUY_UNIT', classId: 'scout' }, rng).state;
    }
    state = applyAction(state, { type: 'FINISH_SHOP' }, rng).state;
  }

  if (state.phase === 'deploy' && state.activeTeam === aiTeam) {
    const zone = state.map.deployZones?.[aiTeam];
    const candidates = [];
    if (zone) {
      for (let gy = zone.minY; gy <= zone.maxY; gy++) {
        for (let gx = zone.minX; gx <= zone.maxX; gx++) {
          if (!isValidDeployTile(state.map, aiTeam, gx, gy)) continue;
          if (isOwnFlagBlockingTile(state, { team: aiTeam }, gx, gy)) continue;
          candidates.push({ x: gx, y: gy, terrain: state.map.tiles[gy][gx] });
        }
      }
    }

    const aiUnits = state.units.filter((u) => u.team === aiTeam);
    // Deploy snipers/trappers with cover preference, tanks/scouts forward
    const sortedUnits = [...aiUnits].sort(
      (a, b) => (CLASS_TURN_ORDER[a.classId] ?? 9) - (CLASS_TURN_ORDER[b.classId] ?? 9)
    );

    const usedKeys = new Set();
    for (const u of sortedUnits) {
      if (u.deployed) {
        usedKeys.add(tileKey(u.x, u.y));
        continue;
      }
      let bestTile = null;
      let bestScore = -Infinity;
      for (const c of candidates) {
        if (usedKeys.has(tileKey(c.x, c.y))) continue;
        const distCenter = Math.hypot(c.x - 7.5, c.y - 7.5);
        let score = 0;
        if (u.classId === 'tank' || u.classId === 'scout') {
          score += (16 - distCenter) * 3;
          if (c.terrain === 'path') score += 4;
        } else if (u.classId === 'sniper') {
          score += distCenter * 1.4;
          if (c.terrain === 'bush') score += 5;
        } else {
          score += (14 - distCenter) * 2;
          if (c.terrain === 'bush') score += 6;
          if (c.terrain === 'path') score += 2;
        }
        score += (rng() - 0.5) * (diff.jitter * 0.25);
        if (score > bestScore) {
          bestScore = score;
          bestTile = c;
        }
      }

      if (bestTile) {
        const depRes = applyAction(
          state,
          { type: 'DEPLOY_UNIT', unitId: u.id, x: bestTile.x, y: bestTile.y },
          rng
        );
        if (!depRes.error) {
          state = depRes.state;
          usedKeys.add(tileKey(bestTile.x, bestTile.y));
          const facing = getPreferredEnemySide(bestTile.x, bestTile.y, state.map);
          const rotRes = applyAction(state, { type: 'DEPLOY_ROTATE', unitId: u.id, facing }, rng);
          if (!rotRes.error) state = rotRes.state;
        }
      }
    }

    if (state.units.some((u) => u.team === aiTeam && !u.deployed)) {
      state = applyAction(state, { type: 'AUTO_DEPLOY' }, rng).state;
    }

    const finRes = applyAction(state, { type: 'FINISH_DEPLOY' }, rng);
    if (!finRes.error) state = finRes.state;
  }

  if (state.phase === 'handoff') {
    const startRes = applyAction(state, { type: 'START_TURN' }, rng);
    if (!startRes.error) state = startRes.state;
  }

  return state;
}

function getModeGoalTargets(state, aiTeam, unit, visibility, memory) {
  const other = getOtherTeam(aiTeam);
  const targets = [];

  if (state.gameMode === 'ctf' && state.objectivesState?.flags) {
    const enemyFlag = state.objectivesState.flags[other];
    const ownFlag = state.objectivesState.flags[aiTeam];
    const delivery = state.objectivesState.deliveryTiles?.[aiTeam] || [];

    if (enemyFlag.carrierId === unit.id && delivery.length > 0) {
      for (const pt of delivery) targets.push({ x: pt.x, y: pt.y, weight: 3.2 });
      return targets;
    }
    if (ownFlag.carrierId && visibility.visibleEnemyIds.has(ownFlag.carrierId)) {
      const carrier = state.units.find((u) => u.id === ownFlag.carrierId);
      if (carrier) targets.push({ x: carrier.x, y: carrier.y, weight: 2.2 });
    }
    if (enemyFlag.carrierId === null) {
      targets.push({ x: enemyFlag.x, y: enemyFlag.y, weight: 2.0 });
    }
  } else if (state.gameMode === 'koth' && state.objectivesState?.kothPoints) {
    const unheld = [];
    for (const kp of state.objectivesState.kothPoints) {
      const occ = getUnitAt(state, kp.x, kp.y);
      if (!occ || occ.team !== aiTeam) {
        unheld.push({ x: kp.x, y: kp.y, weight: occ ? 2.4 : 2.1 });
      }
    }
    if (unheld.length > 0) return unheld;
  } else if (state.gameMode === 'breakthrough') {
    const targetZone = state.objectivesState?.targetZones?.[aiTeam] || state.map.deployZones?.[other];
    if (targetZone) {
      for (let gy = targetZone.minY; gy <= targetZone.maxY; gy++) {
        for (let gx = targetZone.minX; gx <= targetZone.maxX; gx++) {
          if (TERRAIN[state.map.tiles[gy][gx]]?.passable) {
            targets.push({ x: gx, y: gy, weight: 2.2 });
          }
        }
      }
      if (targets.length > 0) return targets;
    }
  }

  for (const eid of visibility.visibleEnemyIds) {
    const e = state.units.find((u) => u.id === eid && u.alive);
    if (e) targets.push({ x: e.x, y: e.y, weight: 1.5 });
  }
  for (const pos of Object.values(memory?.lastSeen || {})) {
    targets.push({ x: pos.x, y: pos.y, weight: 1.1 });
  }

  if (targets.length === 0) {
    const oppZone = state.map.deployZones?.[other];
    if (oppZone) {
      targets.push({
        x: Math.round((oppZone.minX + oppZone.maxX) / 2),
        y: Math.round((oppZone.minY + oppZone.maxY) / 2),
        weight: 0.9,
      });
    } else {
      targets.push({ x: 7, y: 7, weight: 0.8 });
    }
  }
  return targets;
}

function isUnitHoldingGoal(state, aiTeam, unit) {
  if (state.gameMode === 'koth' && state.objectivesState?.kothPoints) {
    return state.objectivesState.kothPoints.some((kp) => kp.x === unit.x && kp.y === unit.y);
  }
  if (state.gameMode === 'breakthrough') {
    const tz = state.objectivesState?.targetZones?.[aiTeam] || state.map.deployZones?.[getOtherTeam(aiTeam)];
    return Boolean(tz && unit.x >= tz.minX && unit.x <= tz.maxX && unit.y >= tz.minY && unit.y <= tz.maxY);
  }
  if (state.gameMode === 'ctf' && state.objectivesState?.flags) {
    const enemyFlag = state.objectivesState.flags[getOtherTeam(aiTeam)];
    return enemyFlag?.carrierId === unit.id;
  }
  return false;
}

function pickBestAttack(state, unit, aiTeam, diff, visibility, rng) {
  const other = getOtherTeam(aiTeam);
  const visibleEnemies = state.units.filter(
    (u) => u.alive && u.team === other && visibility.visibleEnemyIds.has(u.id)
  );
  const enemyFlagCarrierId =
    state.gameMode === 'ctf' ? state.objectivesState?.flags?.[aiTeam]?.carrierId : null;

  let best = null;
  let bestScore = -Infinity;

  // 1. Melee attacks against visible adjacent enemies
  if (unit.melee && unit.ap >= unit.melee.ap) {
    for (const enemy of visibleEnemies) {
      const calc = calculateHitChance(state, unit, { x: enemy.x, y: enemy.y }, 'melee');
      if (!calc.valid || calc.chance < diff.minHitChance) continue;
      const side = attackSide(unit, enemy, enemy.facing);
      const avgDmg = resolveArmorDamage((calc.dmgMin + calc.dmgMax) / 2, enemy, side);
      let score = (calc.chance / 100) * avgDmg * 1.35;
      if (avgDmg >= enemy.hp) score *= diff.id === 'easy' ? 1.4 : 2.2;
      if (enemy.id === enemyFlagCarrierId) score *= 1.8;
      if (side === 'back') score += 8;
      score += (rng() - 0.5) * diff.jitter;
      if (score > bestScore) {
        bestScore = score;
        best = { type: 'ATTACK', unitId: unit.id, mode: 'melee', targetX: enemy.x, targetY: enemy.y, expectedDmg: avgDmg };
      }
    }
  }

  // 2. Ranged attacks
  if (unit.ammo > 0) {
    const modes = [];
    if (unit.ap >= unit.weapon.aimedAp) modes.push('aimed');
    if (unit.ap >= unit.weapon.snapAp) modes.push('snap');

    if (unit.weapon.aoeSize === 2) {
      // Evaluate 2x2 Puffball anchors around visible enemies or spotted hostile/neutral traps
      const candidateAnchors = new Map();
      for (const enemy of visibleEnemies) {
        for (let dy = -1; dy <= 0; dy++) {
          for (let dx = -1; dx <= 0; dx++) {
            const ax = enemy.x + dx;
            const ay = enemy.y + dy;
            if (inBounds(ax, ay, state.map.width, state.map.height)) {
              candidateAnchors.set(tileKey(ax, ay), { x: ax, y: ay });
            }
          }
        }
      }
      if (state.gameMode === 'breakthrough' || visibleEnemies.length === 0) {
        for (const trap of state.traps) {
          if (trap.team === aiTeam || !visibility.visibleTrapIds.has(trap.id)) continue;
          candidateAnchors.set(tileKey(trap.x, trap.y), { x: trap.x, y: trap.y });
        }
      }

      for (const anchor of candidateAnchors.values()) {
        for (const mode of modes) {
          const calc = calculateHitChance(state, unit, anchor, mode);
          if (!calc.valid || calc.chance < diff.minHitChance) continue;
          const blastTiles = getPuffballTiles(state, anchor.x, anchor.y);

          let hitsAlly = false;
          let expectedValue = 0;
          let enemyCount = 0;

          for (const pt of blastTiles) {
            const occ = getUnitAt(state, pt.x, pt.y);
            if (occ) {
              if (occ.team === aiTeam) {
                hitsAlly = true;
              } else if (visibility.visibleEnemyIds.has(occ.id)) {
                enemyCount++;
                const avgDmg = resolveArmorDamage((calc.dmgMin + calc.dmgMax) / 2, occ, 'side');
                let ev = (calc.chance / 100) * avgDmg;
                if (avgDmg >= occ.hp) ev *= diff.id === 'easy' ? 1.3 : 2.0;
                if (occ.id === enemyFlagCarrierId) ev *= 1.8;
                expectedValue += ev;
              }
            }
            const trap = getTrapAt(state, pt.x, pt.y);
            if (trap && trap.team !== aiTeam && visibility.visibleTrapIds.has(trap.id)) {
              expectedValue += 11;
            }
          }

          if (hitsAlly || (enemyCount === 0 && expectedValue < 18)) continue;
          const apFactor = mode === 'aimed' ? 0.92 : 1.0;
          const score = expectedValue * apFactor + (rng() - 0.5) * diff.jitter;
          if (score > bestScore) {
            bestScore = score;
            best = {
              type: 'ATTACK',
              unitId: unit.id,
              mode,
              targetX: anchor.x,
              targetY: anchor.y,
              expectedDmg: expectedValue,
            };
          }
        }
      }
    } else {
      for (const enemy of visibleEnemies) {
        for (const mode of modes) {
          const calc = calculateHitChance(state, unit, { x: enemy.x, y: enemy.y }, mode);
          if (!calc.valid || calc.chance < diff.minHitChance) continue;
          const side = attackSide(unit, enemy, enemy.facing);
          const avgDmg = resolveArmorDamage((calc.dmgMin + calc.dmgMax) / 2, enemy, side);
          let score = (calc.chance / 100) * avgDmg;
          if (avgDmg >= enemy.hp && calc.chance >= 50) score *= diff.id === 'easy' ? 1.4 : 2.1;
          if (enemy.id === enemyFlagCarrierId) score *= 1.8;
          if (side === 'back') score += 6;
          // Slight AP efficiency preference: snap if close and already accurate
          if (mode === 'snap' && calc.chance >= 74 && unit.ap - unit.weapon.snapAp >= unit.weapon.snapAp) {
            score += 4;
          }
          if (mode === 'aimed' && calc.chance >= 68) score += 2;
          score += (rng() - 0.5) * diff.jitter;

          if (score > bestScore) {
            bestScore = score;
            best = {
              type: 'ATTACK',
              unitId: unit.id,
              mode,
              targetX: enemy.x,
              targetY: enemy.y,
              expectedDmg: avgDmg,
            };
          }
        }
      }
    }
  }

  return best;
}

function evaluateStayScore(state, unit, aiTeam, diff, visibility, goalTargets) {
  let score = 0;
  const visibleEnemies = state.units.filter(
    (u) => u.alive && u.team !== aiTeam && visibility.visibleEnemyIds.has(u.id)
  );

  if (isUnitHoldingGoal(state, aiTeam, unit)) {
    score += state.gameMode === 'breakthrough' ? 120 : 65;
  }

  if (visibleEnemies.length > 0 && unit.ammo > 0 && unit.ap >= unit.weapon.snapAp) {
    for (const e of visibleEnemies) {
      const d = chebyshevDist(unit, e);
      if (d >= unit.weapon.minRange && d <= unit.weapon.maxRange && hasShotLine(state.map, unit.x, unit.y, e.x, e.y)) {
        score += 24;
        break;
      }
    }
  }

  const cover = TERRAIN[state.map.tiles[unit.y][unit.x]]?.coverBonus || 0;
  score += cover * 0.4;

  let bestGoalDist = Infinity;
  for (const g of goalTargets) {
    const d = euclideanDist(unit, g);
    if (d < bestGoalDist) bestGoalDist = d;
  }
  score -= bestGoalDist * 4;
  return score;
}

function pickBestMove(state, unit, aiTeam, diff, visibility, memory, rng) {
  const reachable = computeReachableTiles(state, unit.id);
  if (reachable.size === 0) return null;

  const goalTargets = getModeGoalTargets(state, aiTeam, unit, visibility, memory);
  const visibleEnemies = state.units.filter(
    (u) => u.alive && u.team !== aiTeam && visibility.visibleEnemyIds.has(u.id)
  );
  const isFlagCarrier =
    state.gameMode === 'ctf' && state.objectivesState?.flags?.[getOtherTeam(aiTeam)]?.carrierId === unit.id;
  const holdingGoal = isUnitHoldingGoal(state, aiTeam, unit);

  // If carrying enemy flag and in delivery range, prioritize delivery strongly!
  const stayScore = evaluateStayScore(state, unit, aiTeam, diff, visibility, goalTargets);
  let bestTile = null;
  let bestScore = stayScore + 2; // require meaningful improvement over standing still

  for (const [key, entry] of reachable.entries()) {
    const [xs, ys] = key.split(',');
    const tx = Number(xs);
    const ty = Number(ys);
    const remAp = unit.ap - entry.cost;
    let score = 0;

    // 1. Check for spotted traps along path (ground units)
    if (!unit.canFly) {
      let hitsVisibleTrap = false;
      for (const step of entry.path) {
        const trap = getTrapAt(state, step.x, step.y);
        if (trap && trap.team !== aiTeam && visibility.visibleTrapIds.has(trap.id)) {
          hitsVisibleTrap = true;
          break;
        }
      }
      if (hitsVisibleTrap) {
        if (diff.id === 'easy') score -= 60;
        else continue;
      }
    }

    // 2. Avoid melee OA disengagement on normal/hard unless Tank or Flag carrier
    if (diff.id !== 'easy' && state.allowOpportunityFire && !isFlagCarrier && unit.classId !== 'tank') {
      const steps = [{ x: unit.x, y: unit.y }, ...entry.path];
      let provokesMeleeOa = false;
      for (let i = 0; i < steps.length - 1 && !provokesMeleeOa; i++) {
        for (const e of visibleEnemies) {
          if (e.meleeOpportunityUsedThisTurn) continue;
          if (chebyshevDist(e, steps[i]) <= 1 && chebyshevDist(e, steps[i + 1]) > 1) {
            provokesMeleeOa = true;
            break;
          }
        }
      }
      if (provokesMeleeOa) score -= 65;
    }

    // 3. Distance to objective target(s)
    let bestTargetScore = -Infinity;
    for (const g of goalTargets) {
      const dist = euclideanDist({ x: tx, y: ty }, g);
      const s = -dist * 4 * (g.weight || 1);
      if (s > bestTargetScore) bestTargetScore = s;
    }
    score += bestTargetScore;

    // Bonus for stepping directly onto an objective tile
    if (state.gameMode === 'koth' && state.objectivesState?.kothPoints?.some((p) => p.x === tx && p.y === ty)) {
      score += 58;
    } else if (state.gameMode === 'breakthrough') {
      const tz = state.objectivesState?.targetZones?.[aiTeam] || state.map.deployZones?.[getOtherTeam(aiTeam)];
      if (tz && tx >= tz.minX && tx <= tz.maxX && ty >= tz.minY && ty <= tz.maxY) {
        score += holdingGoal ? 115 : 135;
      }
    } else if (state.gameMode === 'ctf') {
      const enemyFlag = state.objectivesState?.flags?.[getOtherTeam(aiTeam)];
      const delivery = state.objectivesState?.deliveryTiles?.[aiTeam] || [];
      if (isFlagCarrier && delivery.some((d) => d.x === tx && d.y === ty)) {
        score += 500;
      } else if (enemyFlag && enemyFlag.carrierId === null && tx === enemyFlag.x && ty === enemyFlag.y) {
        score += 220;
      }
    }

    // 4. Cover bonus & flanking spread
    const tileTerrain = TERRAIN[state.map.tiles[ty][tx]];
    const cover = tileTerrain?.coverBonus || 0;
    score += cover * 0.45;
    if (tileTerrain?.id === 'water') score -= 8;

    // 5. Class combat positioning relative to visible enemies
    if (visibleEnemies.length > 0 && !isFlagCarrier) {
      let canShootAfter = false;
      for (const e of visibleEnemies) {
        const cheb = chebyshevDist({ x: tx, y: ty }, e);
        if (
          remAp >= unit.weapon.snapAp &&
          unit.ammo > 0 &&
          cheb >= unit.weapon.minRange &&
          cheb <= unit.weapon.maxRange &&
          hasShotLine(state.map, tx, ty, e.x, e.y)
        ) {
          canShootAfter = true;
        }
        if (unit.classId === 'sniper') {
          if (cheb >= 5 && cheb <= 10) score += 16;
          else if (cheb <= 2) score -= 24;
        } else if (unit.classId === 'scout') {
          if (cheb >= 2 && cheb <= 4) score += 12;
        } else if (unit.classId === 'tank') {
          if (cheb <= 4) score += 14;
        } else if (unit.classId === 'trapper') {
          if (cheb >= 2 && cheb <= 5) score += 12;
        }
      }
      if (canShootAfter) score += 26;
    }

    // 6. Overwatch AP preservation on hard
    if (
      diff.id === 'hard' &&
      state.allowOpportunityFire &&
      unit.overwatch &&
      !unit.isSprinting &&
      unit.ammo > 0 &&
      remAp >= unit.weapon.snapAp
    ) {
      score += 14;
    }

    score += (rng() - 0.5) * diff.jitter;
    if (score > bestScore) {
      bestScore = score;
      bestTile = { x: tx, y: ty };
    }
  }

  return bestTile ? { type: 'MOVE', unitId: unit.id, toX: bestTile.x, toY: bestTile.y } : null;
}

function pickDisarmTrapAction(state, unit, aiTeam, visibility) {
  if (!unit.canDisarmTrap || unit.ap < unit.disarmTrapAp) return null;
  for (let dy = -1; dy <= 1; dy++) {
    for (let dx = -1; dx <= 1; dx++) {
      const tx = unit.x + dx;
      const ty = unit.y + dy;
      if (!inBounds(tx, ty, state.map.width, state.map.height)) continue;
      if (!TERRAIN[state.map.tiles[ty][tx]]?.trappable) continue;
      const trap = getTrapAt(state, tx, ty);
      if (trap && trap.team !== aiTeam && visibility.visibleTrapIds.has(trap.id)) {
        return { type: 'DISARM_TRAP', unitId: unit.id, x: tx, y: ty };
      }
    }
  }
  return null;
}

function pickPlaceTrapAction(state, unit, aiTeam, diff, visibility, memory, turnCtx) {
  if (diff.id === 'easy') return null;
  if (unit.maxTraps <= 0 || unit.trapsRemaining <= 0 || unit.ap < unit.trapAp) return null;
  if (turnCtx.trappedUnits.has(unit.id)) return null;

  const other = getOtherTeam(aiTeam);
  const interestPts = [];
  if (state.gameMode === 'koth' && state.objectivesState?.kothPoints) {
    for (const kp of state.objectivesState.kothPoints) interestPts.push(kp);
  } else if (state.gameMode === 'ctf' && state.objectivesState?.flags) {
    interestPts.push(state.objectivesState.flags[aiTeam]);
  }
  for (const eid of visibility.visibleEnemyIds) {
    const e = state.units.find((u) => u.id === eid && u.alive);
    if (e) interestPts.push(e);
  }
  for (const pos of Object.values(memory?.lastSeen || {})) {
    interestPts.push(pos);
  }
  if (interestPts.length === 0) return null;

  let bestTile = null;
  let bestScore = -Infinity;
  for (let dy = -1; dy <= 1; dy++) {
    for (let dx = -1; dx <= 1; dx++) {
      const tx = unit.x + dx;
      const ty = unit.y + dy;
      if (!inBounds(tx, ty, state.map.width, state.map.height)) continue;
      if (!TERRAIN[state.map.tiles[ty][tx]]?.trappable) continue;
      if (isOwnFlagBlockingTile(state, { team: aiTeam }, tx, ty)) continue;
      if (getTrapAt(state, tx, ty)) continue;
      const occ = getUnitAt(state, tx, ty);
      if (occ && occ.team !== aiTeam) continue;

      let minDist = Infinity;
      for (const ip of interestPts) {
        const d = chebyshevDist({ x: tx, y: ty }, ip);
        if (d < minDist) minDist = d;
      }
      if (minDist > 5) continue;
      // Avoid placing directly under own feet if standing there
      const selfPenalty = tx === unit.x && ty === unit.y ? -2 : 0;
      const pathBonus = state.map.tiles[ty][tx] === 'path' ? 4 : 0;
      const score = (6 - minDist) * 2 + pathBonus + selfPenalty;
      if (score > bestScore) {
        bestScore = score;
        bestTile = { x: tx, y: ty };
      }
    }
  }

  return bestTile ? { type: 'PLACE_TRAP', unitId: unit.id, x: bestTile.x, y: bestTile.y } : null;
}

function pickRotationAction(state, unit, aiTeam, diff, visibility, memory, turnCtx) {
  if (turnCtx.rotatedUnits.has(unit.id) || unit.ap < 1) return null;

  const targets = getGoalAndThreatPoints(state, aiTeam, visibility, memory);
  if (targets.length === 0) return null;

  targets.sort((a, b) => euclideanDist(unit, a) - euclideanDist(unit, b));
  const nearest = targets[0];
  const desiredFacing = dirFromDelta(nearest.x - unit.x, nearest.y - unit.y);
  if (desiredFacing === null || desiredFacing === unit.facing) return null;

  const cost = turnCost(unit.facing, desiredFacing);
  if (cost <= 0 || cost > unit.ap) return null;

  if (
    diff.id === 'hard' &&
    state.allowOpportunityFire &&
    unit.overwatch &&
    !unit.isSprinting &&
    unit.ammo > 0 &&
    unit.ap >= unit.weapon.snapAp &&
    unit.ap - cost < unit.weapon.snapAp
  ) {
    return null;
  }

  return { type: 'ROTATE', unitId: unit.id, facing: desiredFacing };
}

function getGoalAndThreatPoints(state, aiTeam, visibility, memory) {
  const pts = [];
  for (const eid of visibility.visibleEnemyIds) {
    const e = state.units.find((u) => u.id === eid && u.alive);
    if (e) pts.push({ x: e.x, y: e.y });
  }
  if (pts.length > 0) return pts;

  for (const pos of Object.values(memory?.lastSeen || {})) {
    pts.push({ x: pos.x, y: pos.y });
  }
  if (pts.length > 0) return pts;

  const oppZone = state.map.deployZones?.[getOtherTeam(aiTeam)];
  if (oppZone) {
    pts.push({
      x: Math.round((oppZone.minX + oppZone.maxX) / 2),
      y: Math.round((oppZone.minY + oppZone.maxY) / 2),
    });
  }
  return pts;
}

/**
 * Picks the single next legal action for the AI team during its turn,
 * strictly observing Fog of War (visible units/traps + lastSeen memory).
 */
export function chooseNextAiAction(
  state,
  aiTeam = 'blue',
  difficulty = 'normal',
  memory = createAiMemory(),
  turnCtx = createAiTurnContext(),
  rng = Math.random
) {
  if (!state || state.phase !== 'playing' || state.activeTeam !== aiTeam || turnCtx.totalActions >= 36) {
    return { type: 'END_TURN' };
  }

  const diff = AI_DIFFICULTIES[difficulty] || AI_DIFFICULTIES.normal;
  updateAiMemory(state, aiTeam, memory);
  const visibility = computeTeamVisibility(state, aiTeam);

  const candidates = state.units
    .filter(
      (u) =>
        u.team === aiTeam &&
        u.alive &&
        u.deployed !== false &&
        !turnCtx.doneUnits.has(u.id) &&
        (turnCtx.unitActions.get(u.id) ?? 0) < 5
    )
    .sort((a, b) => (CLASS_TURN_ORDER[a.classId] ?? 9) - (CLASS_TURN_ORDER[b.classId] ?? 9));

  for (const unit of candidates) {
    // 1. Disarm adjacent spotted trap (high priority safety action for Trapper)
    const disarm = pickDisarmTrapAction(state, unit, aiTeam, visibility);
    if (disarm) return disarm;

    // 2. Attack visible targets (Melee / Puffball AoE / Aimed / Snap)
    const bestAttack = pickBestAttack(state, unit, aiTeam, diff, visibility, rng);
    if (bestAttack && bestAttack.type === 'ATTACK') {
      // Reload check before falling back if empty, or take shot now
      const { expectedDmg, ...attackAction } = bestAttack;
      return attackAction;
    }

    // 3. Reload if empty and able
    if (
      unit.ammo <= 0 &&
      (unit.weapon.infiniteReserve || (unit.reserveAmmo ?? 0) > 0) &&
      unit.ap >= unit.weapon.reloadAp
    ) {
      return { type: 'RELOAD', unitId: unit.id };
    }

    // 4. Place trap near key point or known threats (normal/hard Trapper)
    const placeTrap = pickPlaceTrapAction(state, unit, aiTeam, diff, visibility, memory, turnCtx);
    if (placeTrap) {
      turnCtx.trappedUnits.add(unit.id);
      return placeTrap;
    }

    // 5. Sprint / Sneak activation before moving
    if (!turnCtx.movedUnits.has(unit.id) && unit.ap > 0) {
      const isCarryingFlag =
        state.gameMode === 'ctf' &&
        state.objectivesState?.flags?.[getOtherTeam(aiTeam)]?.carrierId === unit.id;

      if (unit.canRun && !unit.isSprinting) {
        const goals = getModeGoalTargets(state, aiTeam, unit, visibility, memory);
        const minDist = goals.reduce((m, g) => Math.min(m, euclideanDist(unit, g)), Infinity);
        if (isCarryingFlag || (minDist >= 4.5 && !bestAttack)) {
          return { type: 'TOGGLE_SPRINT', unitId: unit.id };
        }
      }

      if (
        diff.id !== 'easy' &&
        unit.canSneak &&
        !unit.isSneaking &&
        !unit.stealthRevealed &&
        !isCarryingFlag &&
        unit.ap >= unit.sneakEnterAp + 14
      ) {
        const adjEnemy = state.units.some(
          (e) => e.alive && e.team !== aiTeam && chebyshevDist(unit, e) <= 1
        );
        if (!adjEnemy) {
          return { type: 'TOGGLE_SNEAK', unitId: unit.id };
        }
      }

      // 6. Tactical Movement
      const moveAction = pickBestMove(state, unit, aiTeam, diff, visibility, memory, rng);
      if (moveAction) {
        turnCtx.movedUnits.add(unit.id);
        return moveAction;
      }
      turnCtx.movedUnits.add(unit.id);
    }

    // 7. End-of-unit facing toward nearest threat / objective
    const rotAction = pickRotationAction(state, unit, aiTeam, diff, visibility, memory, turnCtx);
    if (rotAction) {
      turnCtx.rotatedUnits.add(unit.id);
      return rotAction;
    }

    turnCtx.doneUnits.add(unit.id);
  }

  return { type: 'END_TURN' };
}
