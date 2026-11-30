export const DIRS = [
  { id: 0, name: 'É', dx: 0, dy: -1 },
  { id: 1, name: 'ÉK', dx: 1, dy: -1 },
  { id: 2, name: 'K', dx: 1, dy: 0 },
  { id: 3, name: 'DK', dx: 1, dy: 1 },
  { id: 4, name: 'D', dx: 0, dy: 1 },
  { id: 5, name: 'DNy', dx: -1, dy: 1 },
  { id: 6, name: 'Ny', dx: -1, dy: 0 },
  { id: 7, name: 'ÉNy', dx: -1, dy: -1 },
];

export function inBounds(x, y, width, height) {
  return x >= 0 && y >= 0 && x < width && y < height;
}

export function chebyshevDist(a, b) {
  return Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y));
}

export function euclideanDist(a, b) {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

export function turnCost(fromDir, toDir) {
  const diff = Math.abs(((fromDir % 8) + 8) % 8 - (((toDir % 8) + 8) % 8));
  return Math.min(diff, 8 - diff);
}

export function dirFromDelta(dx, dy) {
  if (dx === 0 && dy === 0) return null;
  const angle = Math.atan2(dy, dx); // 0 = East, +pi/2 = South
  const octant = Math.round(angle / (Math.PI / 4));
  // Convert East=0 clockwise octant to North=0 clockwise (N=0, NE=1, E=2, SE=3, S=4, SW=5, W=6, NW=7)
  return ((octant + 2) % 8 + 8) % 8;
}

export function attackSide(attackerPos, targetPos, targetFacing) {
  const vx = attackerPos.x - targetPos.x;
  const vy = attackerPos.y - targetPos.y;
  const len = Math.hypot(vx, vy);
  if (len === 0) return 'front';
  const f = DIRS[((targetFacing % 8) + 8) % 8];
  const fLen = Math.hypot(f.dx, f.dy);
  const dot = (vx / len) * (f.dx / fLen) + (vy / len) * (f.dy / fLen);
  if (dot >= 0.69) return 'front';
  if (dot <= -0.69) return 'back';
  return 'side';
}

export function getUnitAt(state, x, y) {
  return state.units.find((u) => u.alive && u.deployed !== false && u.x === x && u.y === y) || null;
}

export function getTrapAt(state, x, y) {
  return state.traps.find((t) => t.x === x && t.y === y) || null;
}

export function getOtherTeam(team) {
  return team === 'red' ? 'blue' : 'red';
}

export function tileKey(x, y) {
  return `${x},${y}`;
}
