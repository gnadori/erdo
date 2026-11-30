import { TERRAIN } from '../data/terrain.js';
import { DIRS, getUnitAt, inBounds, tileKey } from './types.js';

export function getStepApCost(unit, terrainId, isDiagonal) {
  const terrain = TERRAIN[terrainId];
  let base;
  if (unit.canFly) {
    base = unit.flyAp ?? 8;
  } else {
    if (!terrain.passable) return Infinity;
    base = terrain.moveAp;
  }

  let stepCost = isDiagonal ? Math.round(base * 1.5) : base;
  if (unit.isSprinting) {
    stepCost = Math.max(1, Math.round(stepCost * 0.6));
  }
  if (unit.isSneaking) {
    stepCost += unit.sneakMoveExtraAp ?? 3;
  }
  return stepCost;
}

export function isOwnFlagBlockingTile(state, unit, x, y) {
  if (state.gameMode !== 'ctf' || !state.objectivesState?.flags) return false;
  const ownFlag = state.objectivesState.flags[unit.team];
  return !!ownFlag && ownFlag.carrierId === null && ownFlag.x === x && ownFlag.y === y;
}

export function canLandOn(state, unit, x, y) {
  if (!inBounds(x, y, state.map.width, state.map.height)) return false;
  const terrain = TERRAIN[state.map.tiles[y][x]];
  if (!terrain.passable) return false;
  if (isOwnFlagBlockingTile(state, unit, x, y)) return false;
  const occupant = getUnitAt(state, x, y);
  return !occupant || occupant.id === unit.id;
}

export function computeReachableTiles(state, unitId) {
  const unit = state.units.find((u) => u.id === unitId);
  const result = new Map();
  if (!unit || !unit.alive || unit.ap <= 0) return result;

  const { width, height } = state.map;
  const dist = new Map();
  const parent = new Map();
  const startKey = tileKey(unit.x, unit.y);
  dist.set(startKey, 0);

  const queue = [{ x: unit.x, y: unit.y, cost: 0 }];

  while (queue.length > 0) {
    // Small 16x16 grid: linear min extraction is fast and dependency-free
    let bestIdx = 0;
    for (let i = 1; i < queue.length; i++) {
      if (queue[i].cost < queue[bestIdx].cost) bestIdx = i;
    }
    const curr = queue.splice(bestIdx, 1)[0];
    const currKey = tileKey(curr.x, curr.y);
    if (curr.cost > (dist.get(currKey) ?? Infinity)) continue;

    for (const dir of DIRS) {
      const nx = curr.x + dir.dx;
      const ny = curr.y + dir.dy;
      if (!inBounds(nx, ny, width, height)) continue;

      const terrainId = state.map.tiles[ny][nx];
      const terrain = TERRAIN[terrainId];
      if (!unit.canFly) {
        if (!terrain.passable) continue;
        if (isOwnFlagBlockingTile(state, unit, nx, ny)) continue;
        const occupant = getUnitAt(state, nx, ny);
        if (occupant && occupant.id !== unit.id) continue;
      }

      const isDiag = dir.dx !== 0 && dir.dy !== 0;
      const stepCost = getStepApCost(unit, terrainId, isDiag);
      if (!Number.isFinite(stepCost)) continue;

      const nextCost = curr.cost + stepCost;
      if (nextCost > unit.ap) continue;

      const nKey = tileKey(nx, ny);
      if (nextCost < (dist.get(nKey) ?? Infinity)) {
        dist.set(nKey, nextCost);
        parent.set(nKey, currKey);
        queue.push({ x: nx, y: ny, cost: nextCost });
      }
    }
  }

  for (const [k, cost] of dist.entries()) {
    if (k === startKey || cost <= 0) continue;
    const [xs, ys] = k.split(',');
    const tx = Number(xs);
    const ty = Number(ys);
    if (!canLandOn(state, unit, tx, ty)) continue;

    // Reconstruct path
    const path = [];
    let walkKey = k;
    while (walkKey && walkKey !== startKey) {
      const [px, py] = walkKey.split(',');
      path.push({ x: Number(px), y: Number(py) });
      walkKey = parent.get(walkKey);
    }
    path.reverse();

    result.set(k, { cost, path, landable: true });
  }

  return result;
}
