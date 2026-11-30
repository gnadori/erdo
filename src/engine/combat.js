import { TERRAIN } from '../data/terrain.js';
import {
  attackSide,
  chebyshevDist,
  dirFromDelta,
  euclideanDist,
  getUnitAt,
  inBounds,
} from './types.js';
import { canUnitSeeUnit, getLineTiles, hasShotLine } from './los.js';

export function computeCoverBonus(state, shooter, tx, ty) {
  const { width, height, tiles } = state.map;
  if (!inBounds(tx, ty, width, height)) return 0;

  let best = TERRAIN[tiles[ty][tx]].coverBonus || 0;
  if (best >= 100) best = 0; // Target wouldn't stand on a tree

  const line = getLineTiles(shooter.x, shooter.y, tx, ty);
  if (line.length >= 2) {
    const prev = line[line.length - 2];
    if (prev.x !== shooter.x || prev.y !== shooter.y) {
      const prevTerrain = TERRAIN[tiles[prev.y][prev.x]];
      if (prevTerrain.id === 'rock') {
        best = Math.max(best, prevTerrain.coverBonus);
      }
    }
  }

  return best;
}

export function getWeaponDamageRange(weapon, chebRange) {
  if (weapon.shortRangeMax != null) {
    if (chebRange <= weapon.shortRangeMax) {
      return weapon.shortDmg;
    }
    return weapon.longDmg;
  }
  return [weapon.dmgMin, weapon.dmgMax];
}

export function calculateHitChance(state, shooter, targetPos, mode) {
  if (!shooter || !shooter.alive) {
    return { valid: false, reason: 'Az egység nem aktív.' };
  }
  if (!inBounds(targetPos.x, targetPos.y, state.map.width, state.map.height)) {
    return { valid: false, reason: 'A célpont pályán kívül van.' };
  }
  if (targetPos.x === shooter.x && targetPos.y === shooter.y) {
    return { valid: false, reason: 'Önmagára nem támadhat.' };
  }

  const cheb = chebyshevDist(shooter, targetPos);
  const euclid = euclideanDist(shooter, targetPos);
  const targetUnit = getUnitAt(state, targetPos.x, targetPos.y);

  if (mode === 'melee') {
    if (!shooter.melee) {
      return { valid: false, reason: 'Nincs közelharci támadása.' };
    }
    const apCost = shooter.melee.ap;
    if (shooter.ap < apCost) {
      return { valid: false, reason: `Nincs elég AP (kell: ${apCost}).` };
    }
    if (cheb > shooter.melee.range) {
      return { valid: false, reason: 'Túl messze a közelharchoz.' };
    }
    if (!targetUnit || targetUnit.team === shooter.team) {
      return { valid: false, reason: 'Szomszédos ellenséges egységre válassz!' };
    }
    const chance = Math.max(5, Math.min(95, shooter.melee.acc));
    return {
      valid: true,
      chance,
      apCost,
      range: cheb,
      dmgMin: shooter.melee.dmgMin,
      dmgMax: shooter.melee.dmgMax,
      breakdown: [{ label: 'Közelharc alap', value: shooter.melee.acc }],
      targetUnit,
    };
  }

  const weapon = shooter.weapon;
  const apCost = mode === 'aimed' ? weapon.aimedAp : weapon.snapAp;
  if (shooter.ammo <= 0) {
    return { valid: false, reason: 'Üres a tár — töltsd újra!' };
  }
  if (shooter.ap < apCost) {
    return { valid: false, reason: `Nincs elég AP (kell: ${apCost}).` };
  }
  if (cheb < weapon.minRange || cheb > weapon.maxRange) {
    return {
      valid: false,
      reason: `Hatótávon kívül (${weapon.minRange}–${weapon.maxRange} mező).`,
    };
  }
  if (!weapon.canTargetGround && (!targetUnit || targetUnit.team === shooter.team)) {
    return { valid: false, reason: 'Ellenséges egységre célozz!' };
  }
  if (!hasShotLine(state.map, shooter.x, shooter.y, targetPos.x, targetPos.y)) {
    return { valid: false, reason: 'Fa takarja a lövésvonalat.' };
  }

  let baseAcc;
  if (weapon.shortRangeMax != null) {
    baseAcc =
      cheb <= weapon.shortRangeMax
        ? weapon.shortAcc[mode]
        : weapon.longAcc[mode];
  } else {
    baseAcc = mode === 'aimed' ? weapon.aimedAcc : weapon.snapAcc;
  }

  const breakdown = [{ label: 'Alappontosság', value: baseAcc }];
  let acc = baseAcc;

  if (weapon.closePenaltyRange && cheb <= weapon.closePenaltyRange) {
    acc -= weapon.closeAccPenalty;
    breakdown.push({ label: 'Túl közeli célpont', value: -weapon.closeAccPenalty });
  }

  if (shooter.isSprinting) {
    acc -= 20;
    breakdown.push({ label: 'Futás közben', value: -20 });
  }

  const falloffStart = weapon.id === 'cornel_rifle' ? 5 : 2;
  const falloffRate = weapon.id === 'cornel_rifle' ? 1.5 : 3;
  const distPenalty = Math.max(0, Math.round((euclid - falloffStart) * falloffRate));
  if (distPenalty > 0) {
    acc -= distPenalty;
    breakdown.push({ label: 'Távolság', value: -distPenalty });
  }

  const cover = computeCoverBonus(state, shooter, targetPos.x, targetPos.y);
  if (cover > 0 && (!weapon.canTargetGround || targetUnit)) {
    acc -= cover;
    breakdown.push({ label: 'Fedezék', value: -cover });
  }

  const chance = Math.max(5, Math.min(95, acc));
  const [dmgMin, dmgMax] = getWeaponDamageRange(weapon, cheb);

  return {
    valid: true,
    chance,
    apCost,
    range: cheb,
    dmgMin,
    dmgMax,
    breakdown,
    targetUnit,
  };
}

export function resolveArmorDamage(rawDmg, target, side) {
  const mitigation = target.armor[side] ?? 0;
  return Math.max(1, rawDmg - mitigation);
}

export function rollRange(min, max, rng = Math.random) {
  return min + Math.floor(rng() * (max - min + 1));
}

export function getPuffballTiles(state, anchorX, anchorY) {
  const tiles = [];
  for (let dy = 0; dy <= 1; dy++) {
    for (let dx = 0; dx <= 1; dx++) {
      const tx = anchorX + dx;
      const ty = anchorY + dy;
      if (inBounds(tx, ty, state.map.width, state.map.height)) {
        tiles.push({ x: tx, y: ty });
      }
    }
  }
  return tiles;
}

export function applyDamageToUnit(state, target, rawDmg, side, sourceName, events, logLabel) {
  const finalDmg = resolveArmorDamage(rawDmg, target, side);
  target.hp = Math.max(0, target.hp - finalDmg);

  if (target.isSneaking) {
    target.isSneaking = false;
    target.stealthRevealed = true;
    events.push({ type: 'stealth_revealed', unitId: target.id, x: target.x, y: target.y });
  }

  events.push({
    type: 'damage',
    unitId: target.id,
    x: target.x,
    y: target.y,
    amount: finalDmg,
    side,
  });

  if (target.hp === 0) {
    target.alive = false;
    events.push({ type: 'kill', unitId: target.id, x: target.x, y: target.y });
    state.log.push(`${logLabel}: ${target.name} harcképtelenné vált! (-${finalDmg} HP)`);

    if (state.gameMode === 'ctf' && state.objectivesState?.flags) {
      for (const flag of Object.values(state.objectivesState.flags)) {
        if (flag.carrierId === target.id) {
          flag.carrierId = null;
          flag.x = target.x;
          flag.y = target.y;
          flag.atBase = flag.x === flag.homeX && flag.y === flag.homeY;
          events.push({ type: 'flag_dropped', flagTeam: flag.team, x: target.x, y: target.y });
          state.log.push(`${target.name} elejtette a ${flag.team === 'red' ? 'Piros' : 'Kék'} zászlót!`);
        }
      }
    }
  } else {
    state.log.push(`${logLabel}: ${target.name} ${finalDmg} sebzést kapott (${side === 'front' ? 'elölről' : side === 'side' ? 'oldalról' : 'hátulról'}).`);
  }
  return finalDmg;
}

export function resolvePuffballExplosion(state, shooter, anchorX, anchorY, events, rng = Math.random) {
  const tiles = getPuffballTiles(state, anchorX, anchorY);
  events.push({
    type: 'puffball_explosion',
    shooterId: shooter.id,
    tiles,
    anchorX,
    anchorY,
  });

  // Destroy any traps inside the 2x2 blast area
  if (state.traps && state.traps.length > 0) {
    const remaining = [];
    for (const trap of state.traps) {
      if (tiles.some((pt) => pt.x === trap.x && pt.y === trap.y)) {
        events.push({ type: 'trap_destroyed', trapId: trap.id, x: trap.x, y: trap.y });
        state.log.push(`${shooter.name} pöffeteg-robbanása megsemmisített egy csapdát!`);
      } else {
        remaining.push(trap);
      }
    }
    state.traps = remaining;
  }

  let hitAny = false;
  for (const pt of tiles) {
    const victim = getUnitAt(state, pt.x, pt.y);
    if (!victim) continue;
    hitAny = true;
    const raw = rollRange(shooter.weapon.dmgMin, shooter.weapon.dmgMax, rng);
    applyDamageToUnit(
      state,
      victim,
      raw,
      'side',
      shooter.name,
      events,
      `${shooter.name} pöffeteg-robbanása`
    );
  }
  if (!hitAny) {
    state.log.push(`${shooter.name} pöffeteg spórafelhője felrobbant, de senkit nem talált el.`);
  }
}

export function resolveSingleAttack(state, shooter, targetPos, mode, events, rng = Math.random, isOpportunity = false) {
  const calc = calculateHitChance(state, shooter, targetPos, mode);
  if (!calc.valid) return { ok: false, reason: calc.reason };

  shooter.ap -= calc.apCost;
  const newFacing = dirFromDelta(targetPos.x - shooter.x, targetPos.y - shooter.y);
  if (newFacing !== null) shooter.facing = newFacing;

  if (shooter.isSneaking) {
    shooter.isSneaking = false;
    shooter.stealthRevealed = true;
    events.push({ type: 'stealth_revealed', unitId: shooter.id, x: shooter.x, y: shooter.y });
  }

  if (mode === 'melee') {
    const roll = rng() * 100;
    const hit = roll < calc.chance;
    events.push({
      type: 'melee',
      attackerId: shooter.id,
      fromX: shooter.x,
      fromY: shooter.y,
      toX: targetPos.x,
      toY: targetPos.y,
      hit,
      isOpportunity,
    });
    if (hit && calc.targetUnit) {
      const raw = rollRange(calc.dmgMin, calc.dmgMax, rng);
      const side = attackSide(shooter, calc.targetUnit, calc.targetUnit.facing);
      applyDamageToUnit(
        state,
        calc.targetUnit,
        raw,
        side,
        shooter.name,
        events,
        `${shooter.name} (${shooter.meleeName || 'Közelharc'})`
      );
    } else {
      state.log.push(`${shooter.name} közelharci csapása mellément.`);
    }
    return { ok: true, hit };
  }

  // Ranged shot
  shooter.ammo = Math.max(0, shooter.ammo - 1);
  const roll = rng() * 100;
  const hit = roll < calc.chance;

  let impactX = targetPos.x;
  let impactY = targetPos.y;
  if (!hit && shooter.weapon.aoeSize) {
    // Scatter 1 tile on puffball miss
    const neighbors = [];
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        if (dx === 0 && dy === 0) continue;
        const nx = targetPos.x + dx;
        const ny = targetPos.y + dy;
        if (inBounds(nx, ny, state.map.width, state.map.height)) {
          neighbors.push({ x: nx, y: ny });
        }
      }
    }
    if (neighbors.length > 0) {
      const chosen = neighbors[Math.floor(rng() * neighbors.length)];
      impactX = chosen.x;
      impactY = chosen.y;
    }
  }

  events.push({
    type: 'projectile',
    attackerId: shooter.id,
    weaponId: shooter.weapon.id,
    fromX: shooter.x,
    fromY: shooter.y,
    toX: impactX,
    toY: impactY,
    hit,
    isOpportunity,
  });

  if (shooter.weapon.aoeSize) {
    if (!hit) {
      state.log.push(`${shooter.name} pöffeteg lövése kissé célt tévesztett (${impactX},${impactY})!`);
    }
    resolvePuffballExplosion(state, shooter, impactX, impactY, events, rng);
    return { ok: true, hit };
  }

  const tag = isOpportunity ? `${shooter.name} reakciótüze` : `${shooter.name} (${shooter.weapon.name})`;
  if (hit && calc.targetUnit && calc.targetUnit.alive) {
    const raw = rollRange(calc.dmgMin, calc.dmgMax, rng);
    const side = attackSide(shooter, calc.targetUnit, calc.targetUnit.facing);
    applyDamageToUnit(state, calc.targetUnit, raw, side, shooter.name, events, tag);
  } else {
    state.log.push(`${tag} célt tévesztett (${calc.chance}% esély).`);
  }

  return { ok: true, hit };
}

export function resolveOpportunityFire(state, actingUnit, events, rng = Math.random) {
  if (!state.allowOpportunityFire || !actingUnit.alive) return;

  const defenders = state.units
    .filter(
      (u) =>
        u.alive &&
        u.deployed !== false &&
        u.team !== actingUnit.team &&
        u.overwatch &&
        !u.opportunityFiredThisTurn &&
        !u.isSprinting &&
        u.ammo > 0 &&
        u.ap >= u.weapon.snapAp
    )
    .sort((a, b) => euclideanDist(a, actingUnit) - euclideanDist(b, actingUnit));

  for (const defender of defenders) {
    if (!actingUnit.alive) break;
    const cheb = chebyshevDist(defender, actingUnit);
    if (cheb < defender.weapon.minRange || cheb > defender.weapon.maxRange) continue;
    if (!canUnitSeeUnit(state, defender, actingUnit)) continue;
    if (!hasShotLine(state.map, defender.x, defender.y, actingUnit.x, actingUnit.y)) continue;

    defender.opportunityFiredThisTurn = true;
    events.push({
      type: 'opportunity_trigger',
      defenderId: defender.id,
      targetId: actingUnit.id,
      x: defender.x,
      y: defender.y,
    });
    resolveSingleAttack(
      state,
      defender,
      { x: actingUnit.x, y: actingUnit.y },
      'snap',
      events,
      rng,
      true
    );
  }
}

export function resolveMeleeOpportunityAttack(state, movingUnit, prevPos, nextPos, events, rng = Math.random) {
  if (!state.allowOpportunityFire || !movingUnit.alive) return;

  const defenders = state.units.filter(
    (u) =>
      u.alive &&
      u.deployed !== false &&
      u.team !== movingUnit.team &&
      !u.meleeOpportunityUsedThisTurn &&
      chebyshevDist(u, prevPos) <= 1 &&
      chebyshevDist(u, nextPos) > 1
  );

  for (const defender of defenders) {
    if (!movingUnit.alive) break;

    defender.meleeOpportunityUsedThisTurn = true;
    const newFacing = dirFromDelta(prevPos.x - defender.x, prevPos.y - defender.y);
    if (newFacing !== null) defender.facing = newFacing;

    if (defender.isSneaking) {
      defender.isSneaking = false;
      defender.stealthRevealed = true;
      events.push({ type: 'stealth_revealed', unitId: defender.id, x: defender.x, y: defender.y });
    }

    const meleeSpec = defender.melee || { name: 'Alkalmi csapás', dmgMin: 12, dmgMax: 16, acc: 72 };
    const hit = rng() * 100 < meleeSpec.acc;

    events.push({
      type: 'melee_opportunity_trigger',
      defenderId: defender.id,
      targetId: movingUnit.id,
      x: defender.x,
      y: defender.y,
    });
    events.push({
      type: 'melee',
      attackerId: defender.id,
      fromX: defender.x,
      fromY: defender.y,
      toX: prevPos.x,
      toY: prevPos.y,
      hit,
      isOpportunity: true,
    });

    if (hit) {
      const raw = rollRange(meleeSpec.dmgMin, meleeSpec.dmgMax, rng);
      const side = attackSide(defender, prevPos, movingUnit.facing);
      applyDamageToUnit(
        state,
        movingUnit,
        raw,
        side,
        defender.name,
        events,
        `${defender.name} (Alkalmi támadás)`
      );
    } else {
      state.log.push(`${defender.name} alkalmi közelharci csapása mellément.`);
    }
  }
}
