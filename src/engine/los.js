import { TERRAIN } from '../data/terrain.js';
import { DIRS, chebyshevDist, euclideanDist, inBounds, tileKey } from './types.js';

export function getLineTiles(x0, y0, x1, y1) {
  const pts = [];
  let cx = x0;
  let cy = y0;
  const dx = Math.abs(x1 - x0);
  const dy = Math.abs(y1 - y0);
  const sx = x0 < x1 ? 1 : -1;
  const sy = y0 < y1 ? 1 : -1;
  let err = dx - dy;

  while (true) {
    pts.push({ x: cx, y: cy });
    if (cx === x1 && cy === y1) break;
    const e2 = 2 * err;
    if (e2 > -dy) {
      err -= dy;
      cx += sx;
    }
    if (e2 < dx) {
      err += dx;
      cy += sy;
    }
  }
  return pts;
}

const CONE_COS = Math.cos((65 * Math.PI) / 180);

export function isInVisionCone(observer, tx, ty) {
  const dx = tx - observer.x;
  const dy = ty - observer.y;
  if (dx === 0 && dy === 0) return true;
  if (Math.max(Math.abs(dx), Math.abs(dy)) <= 1) return true;
  const dist = Math.hypot(dx, dy);
  if (dist > observer.vision) return false;
  const f = DIRS[((observer.facing % 8) + 8) % 8];
  const fLen = Math.hypot(f.dx, f.dy);
  const dot = (dx / dist) * (f.dx / fLen) + (dy / dist) * (f.dy / fLen);
  return dot >= CONE_COS;
}

export function hasLineOfSight(map, x0, y0, x1, y1) {
  const line = getLineTiles(x0, y0, x1, y1);
  let firstBushIdx = -1;
  const lastIdx = line.length - 1;

  for (let i = 1; i < lastIdx; i++) {
    const pt = line[i];
    const terrain = TERRAIN[map.tiles[pt.y][pt.x]];
    if (terrain.blocksLos) return false;
    if (terrain.bushLos) {
      if (firstBushIdx !== -1) {
        return false;
      }
      firstBushIdx = i;
    }
  }

  if (firstBushIdx !== -1 && lastIdx - firstBushIdx > 1) {
    return false;
  }
  return true;
}

export function hasShotLine(map, x0, y0, x1, y1) {
  const line = getLineTiles(x0, y0, x1, y1);
  for (let i = 1; i < line.length - 1; i++) {
    const pt = line[i];
    const terrain = TERRAIN[map.tiles[pt.y][pt.x]];
    if (terrain.blocksLos) return false;
  }
  return true;
}

export function canUnitSeeTile(state, observer, tx, ty) {
  if (!observer.alive || observer.deployed === false || observer.x < 0) return false;
  if (!inBounds(tx, ty, state.map.width, state.map.height)) return false;
  if (!isInVisionCone(observer, tx, ty)) return false;
  return hasLineOfSight(state.map, observer.x, observer.y, tx, ty);
}

export function canUnitSeeUnit(state, observer, target) {
  if (!observer.alive || !target.alive) return false;
  if (observer.deployed === false || target.deployed === false) return false;
  if (observer.x < 0 || target.x < 0) return false;
  if (observer.team === target.team) return true;
  if (!canUnitSeeTile(state, observer, target.x, target.y)) return false;

  if (target.isSneaking && !target.stealthRevealed) {
    if (observer.detectsStealth) {
      const range = observer.stealthDetectRange ?? observer.trapDetectRange ?? 4;
      if (euclideanDist(observer, target) <= range) return true;
    }
    return chebyshevDist(observer, target) <= 1;
  }
  return true;
}

export function canUnitSeeTrap(state, observer, trap) {
  if (!observer.alive || observer.deployed === false || observer.x < 0) return false;
  if (trap.team === observer.team) return true;
  if (!observer.detectsStealth) return false;
  if (euclideanDist(observer, trap) > (observer.trapDetectRange ?? 4)) return false;
  return canUnitSeeTile(state, observer, trap.x, trap.y);
}

export function computeTeamVisibility(state, team) {
  const visibleTiles = new Set();
  const visibleEnemyIds = new Set();
  const visibleTrapIds = new Set();

  const teamUnits = state.units.filter((u) => u.alive && u.deployed !== false && u.x >= 0 && u.team === team);
  const { width, height } = state.map;

  for (const unit of teamUnits) {
    const r = unit.vision;
    const minX = Math.max(0, unit.x - r);
    const maxX = Math.min(width - 1, unit.x + r);
    const minY = Math.max(0, unit.y - r);
    const maxY = Math.min(height - 1, unit.y + r);

    for (let y = minY; y <= maxY; y++) {
      for (let x = minX; x <= maxX; x++) {
        if (canUnitSeeTile(state, unit, x, y)) {
          visibleTiles.add(tileKey(x, y));
        }
      }
    }
  }

  for (const enemy of state.units) {
    if (!enemy.alive || enemy.deployed === false || enemy.x < 0 || enemy.team === team) continue;
    if (teamUnits.some((u) => canUnitSeeUnit(state, u, enemy))) {
      visibleEnemyIds.add(enemy.id);
    }
  }

  for (const trap of state.traps) {
    if (trap.team === team || teamUnits.some((u) => canUnitSeeTrap(state, u, trap))) {
      visibleTrapIds.add(trap.id);
    }
  }

  return { visibleTiles, visibleEnemyIds, visibleTrapIds };
}

export function markExploredForTeam(state, team) {
  const { visibleTiles } = computeTeamVisibility(state, team);
  const explored = state.explored[team];
  for (const key of visibleTiles) {
    const [xs, ys] = key.split(',');
    explored[Number(ys)][Number(xs)] = true;
  }
}
