import { computeTeamVisibility } from './los.js';
import { tileKey } from './types.js';

/**
 * Filter a batch of engine events for a single player perspective in online mode
 * so Fog of War actions (unseen movement, trap placement, enemy stealth) are not leaked.
 */
export function filterEventsForViewer(prevState, nextState, events, viewTeam) {
  if (!events || events.length === 0 || !viewTeam) return [];

  const visBefore =
    prevState && (prevState.phase === 'playing' || prevState.phase === 'victory')
      ? computeTeamVisibility(prevState, viewTeam)
      : null;
  const visAfter =
    nextState && (nextState.phase === 'playing' || nextState.phase === 'victory')
      ? computeTeamVisibility(nextState, viewTeam)
      : null;

  const findUnit = (id) =>
    nextState?.units?.find((u) => u.id === id) ||
    prevState?.units?.find((u) => u.id === id) ||
    null;

  const isOwn = (unitId) => {
    if (!unitId) return false;
    return findUnit(unitId)?.team === viewTeam;
  };

  const isTileVis = (x, y) => {
    if (typeof x !== 'number' || typeof y !== 'number') return false;
    const key = tileKey(x, y);
    return Boolean(visBefore?.visibleTiles.has(key) || visAfter?.visibleTiles.has(key));
  };

  const isEnemyVisible = (unitId) => {
    if (!unitId) return false;
    return Boolean(visBefore?.visibleEnemyIds.has(unitId) || visAfter?.visibleEnemyIds.has(unitId));
  };

  const filtered = [];
  for (const ev of events) {
    if (!ev || !ev.type) continue;

    switch (ev.type) {
      case 'move': {
        if (isOwn(ev.unitId)) {
          filtered.push(ev);
          break;
        }
        if (!isEnemyVisible(ev.unitId) || !Array.isArray(ev.steps)) break;
        let firstIdx = -1;
        let lastIdx = -1;
        for (let i = 0; i < ev.steps.length; i++) {
          const s = ev.steps[i];
          if (isTileVis(s.x, s.y)) {
            if (firstIdx === -1) firstIdx = i;
            lastIdx = i;
          }
        }
        if (firstIdx !== -1 && lastIdx - firstIdx >= 1) {
          filtered.push({ ...ev, steps: ev.steps.slice(firstIdx, lastIdx + 1) });
        }
        break;
      }

      case 'projectile':
        if (
          isOwn(ev.attackerId) ||
          isOwn(ev.targetId) ||
          isTileVis(ev.fromX, ev.fromY) ||
          isTileVis(ev.toX, ev.toY)
        ) {
          filtered.push(ev);
        }
        break;

      case 'puffball_explosion':
        if (Array.isArray(ev.tiles) && ev.tiles.some((pt) => isTileVis(pt.x, pt.y))) {
          filtered.push(ev);
        }
        break;

      case 'melee':
        if (isOwn(ev.attackerId) || isOwn(ev.targetId) || isTileVis(ev.toX, ev.toY)) {
          filtered.push(ev);
        }
        break;

      case 'trap_placed':
        if (isOwn(ev.unitId)) {
          filtered.push(ev);
        }
        break;

      case 'trap_triggered':
      case 'trap_destroyed':
      case 'trap_disarmed':
      case 'stealth_revealed':
      case 'damage':
      case 'kill':
      case 'opportunity_trigger':
      case 'melee_opportunity_trigger':
        if (
          isOwn(ev.unitId) ||
          isOwn(ev.targetId) ||
          isOwn(ev.defenderId) ||
          isTileVis(ev.x, ev.y)
        ) {
          filtered.push(ev);
        }
        break;

      case 'flag_pickup':
      case 'flag_dropped':
      case 'flag_returned':
      case 'koth_scored':
      case 'end_turn':
        filtered.push(ev);
        break;

      case 'reload':
      case 'sprint_on':
      case 'sneak_off':
      case 'rotate':
      case 'overwatch_toggle':
        if (isOwn(ev.unitId) || visAfter?.visibleEnemyIds.has(ev.unitId)) {
          filtered.push(ev);
        }
        break;

      case 'sneak_on':
        if (isOwn(ev.unitId)) {
          filtered.push(ev);
        }
        break;

      default:
        break;
    }
  }

  return filtered;
}

/**
 * Filter sensitive enemy actions (trap placement, entering stealth) from the combat log in online mode.
 */
export function filterLogForViewer(state, viewTeam, isOnline) {
  const log = state?.log || [];
  if (!isOnline || !viewTeam) return log;

  const enemyNames = [];
  for (const u of state.units || []) {
    if (u.team === viewTeam) continue;
    if (u.name && !enemyNames.includes(u.name)) enemyNames.push(u.name);
    if (u.baseName && !enemyNames.includes(u.baseName)) enemyNames.push(u.baseName);
  }

  return log.filter((line) => {
    if (typeof line !== 'string') return false;
    const isSensitive =
      line.includes('csapdát állított') ||
      line.includes('osonni kezdett') ||
      line.includes('átvizsgálta a mezőt');
    if (!isSensitive) return true;
    const startsWithEnemy = enemyNames.some((name) => line.startsWith(name));
    return !startsWithEnemy;
  });
}
