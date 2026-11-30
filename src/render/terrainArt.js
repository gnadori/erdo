import { TILE_H, TILE_W, getTileDiamondPoints, gridToScreen, traceDiamond } from './iso.js';

const INK = '#241e18';

export function hashTile(gx, gy) {
  let h = (gx * 374761393 + gy * 668265263) ^ 0x5bf03635;
  h = (h ^ (h >> 13)) * 1274126177;
  return ((h ^ (h >> 16)) >>> 0) / 4294967295;
}

export function drawGroundTile(ctx, gx, gy, terrainId, cam, isVisible, isExplored) {
  const pts = getTileDiamondPoints(gx, gy, cam);
  const c = gridToScreen(gx, gy, cam);
  const z = cam.zoom;
  const seed = hashTile(gx, gy);

  if (!isExplored) {
    traceDiamond(ctx, pts);
    ctx.fillStyle = '#18241a';
    ctx.fill();
    ctx.strokeStyle = 'rgba(42, 62, 44, 0.45)';
    ctx.lineWidth = Math.max(1, z);
    ctx.stroke();
    return;
  }

  let fill = '#6d944e';
  let shade = '#628844';
  if (terrainId === 'path') {
    fill = '#c7a46c';
    shade = '#b69056';
  } else if (terrainId === 'water') {
    fill = '#4f869c';
    shade = '#3e6f84';
  } else if (terrainId === 'bush') {
    fill = '#5f8743';
    shade = '#537838';
  } else if (terrainId === 'rock' || terrainId === 'tree') {
    fill = '#668c48';
    shade = '#597d3e';
  } else if (seed > 0.55) {
    fill = '#739b53';
  }

  // Tile top face
  traceDiamond(ctx, pts);
  ctx.fillStyle = fill;
  ctx.fill();

  // Subtle inner 1-step cel rim
  ctx.strokeStyle = shade;
  ctx.lineWidth = Math.max(1, 1.3 * z);
  ctx.stroke();

  // Hand-drawn ground details
  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  if (terrainId === 'grass' || terrainId === 'bush') {
    const tufts = seed > 0.45 ? 2 : 1;
    ctx.strokeStyle = '#3b5927';
    ctx.lineWidth = Math.max(1, 1.4 * z);
    for (let i = 0; i < tufts; i++) {
      const ox = (hashTile(gx + i * 7, gy) - 0.5) * 28 * z;
      const oy = (hashTile(gx, gy + i * 11) - 0.5) * 12 * z;
      ctx.beginPath();
      ctx.moveTo(c.x + ox, c.y + oy + 2 * z);
      ctx.lineTo(c.x + ox - 3 * z, c.y + oy - 4 * z);
      ctx.moveTo(c.x + ox, c.y + oy + 2 * z);
      ctx.lineTo(c.x + ox + 2.5 * z, c.y + oy - 5 * z);
      ctx.stroke();
    }
    if (terrainId === 'grass' && seed > 0.82) {
      ctx.fillStyle = seed > 0.91 ? '#f5e27a' : '#f4eff0';
      ctx.strokeStyle = INK;
      ctx.lineWidth = Math.max(0.8, 0.9 * z);
      ctx.beginPath();
      ctx.arc(c.x + 8 * z, c.y - 2 * z, 2.6 * z, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }
  } else if (terrainId === 'path') {
    ctx.fillStyle = '#9b7745';
    ctx.strokeStyle = INK;
    ctx.lineWidth = Math.max(0.8, 0.9 * z);
    for (let i = 0; i < 3; i++) {
      const ox = (hashTile(gx + i * 3, gy * 2) - 0.5) * 32 * z;
      const oy = (hashTile(gx * 2, gy + i * 5) - 0.5) * 14 * z;
      ctx.beginPath();
      ctx.ellipse(c.x + ox, c.y + oy, 3.2 * z, 1.8 * z, 0.2, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }
  } else if (terrainId === 'water') {
    // Muddy bank outline + animated-feel cartoon ripples
    const inner = getTileDiamondPoints(gx, gy, cam, 0.86);
    traceDiamond(ctx, inner);
    ctx.strokeStyle = '#7e6d4d';
    ctx.lineWidth = Math.max(1.2, 2.2 * z);
    ctx.stroke();

    ctx.strokeStyle = '#a7dce8';
    ctx.lineWidth = Math.max(1, 1.6 * z);
    for (let i = -1; i <= 1; i += 2) {
      const oy = i * 5 * z;
      ctx.beginPath();
      ctx.moveTo(c.x - 14 * z, c.y + oy);
      ctx.quadraticCurveTo(c.x - 4 * z, c.y + oy - 3 * z, c.x + 5 * z, c.y + oy);
      ctx.quadraticCurveTo(c.x + 11 * z, c.y + oy + 2 * z, c.x + 16 * z, c.y + oy - 1 * z);
      ctx.stroke();
    }
  }

  ctx.restore();

  // Dim explored-but-currently-unseen tiles (Fog of War)
  if (!isVisible) {
    traceDiamond(ctx, pts);
    ctx.fillStyle = 'rgba(14, 24, 17, 0.46)';
    ctx.fill();
  }
}

export function drawTileHighlight(ctx, gx, gy, cam, fillStyle, strokeStyle, lineWidth = 2) {
  const pts = getTileDiamondPoints(gx, gy, cam, 0.92);
  traceDiamond(ctx, pts);
  if (fillStyle) {
    ctx.fillStyle = fillStyle;
    ctx.fill();
  }
  if (strokeStyle) {
    ctx.strokeStyle = strokeStyle;
    ctx.lineWidth = lineWidth * cam.zoom;
    ctx.stroke();
  }
}

export function drawTrapProp(ctx, gx, gy, cam, teamColor) {
  const c = gridToScreen(gx, gy, cam);
  const z = cam.zoom;
  ctx.save();
  ctx.translate(c.x, c.y + 1 * z);

  // Subtle warning ring
  ctx.strokeStyle = teamColor;
  ctx.lineWidth = Math.max(1.2, 1.8 * z);
  ctx.beginPath();
  ctx.ellipse(0, 0, 15 * z, 7.5 * z, 0, 0, Math.PI * 2);
  ctx.stroke();

  // Hand-inked woodland jaw/snare trap icon
  ctx.fillStyle = '#5e5b59';
  ctx.strokeStyle = INK;
  ctx.lineWidth = Math.max(1.2, 1.8 * z);
  ctx.beginPath();
  ctx.ellipse(0, 0, 10 * z, 5 * z, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();

  // Trigger teeth
  ctx.fillStyle = '#d4b46c';
  ctx.beginPath();
  ctx.arc(0, 0, 3.3 * z, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
  ctx.restore();
}

export function drawBushProp(ctx, gx, gy, cam, alpha = 1) {
  const c = gridToScreen(gx, gy, cam);
  const z = cam.zoom;
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.lineJoin = 'round';
  ctx.strokeStyle = INK;
  ctx.lineWidth = Math.max(1.4, 2 * z);

  // Soft base shadow
  ctx.fillStyle = 'rgba(20, 30, 18, 0.25)';
  ctx.beginPath();
  ctx.ellipse(c.x, c.y + 4 * z, 24 * z, 11 * z, 0, 0, Math.PI * 2);
  ctx.fill();

  const blobs = [
    { dx: -12, dy: -3, r: 11, col: '#3e6c2b' },
    { dx: 12, dy: -2, r: 10.5, col: '#457630' },
    { dx: 0, dy: -9, r: 13, col: '#528739' },
    { dx: -5, dy: -1, r: 9.5, col: '#4b7e34' },
    { dx: 6, dy: 0, r: 9, col: '#5b9241' },
  ];
  for (const b of blobs) {
    ctx.fillStyle = b.col;
    ctx.beginPath();
    ctx.arc(c.x + b.dx * z, c.y + b.dy * z, b.r * z, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  }
  ctx.restore();
}

export function drawRockProp(ctx, gx, gy, cam) {
  const c = gridToScreen(gx, gy, cam);
  const z = cam.zoom;
  const seed = hashTile(gx, gy);
  ctx.save();
  ctx.lineJoin = 'round';
  ctx.strokeStyle = INK;
  ctx.lineWidth = Math.max(1.5, 2.1 * z);

  ctx.fillStyle = 'rgba(20, 30, 18, 0.28)';
  ctx.beginPath();
  ctx.ellipse(c.x + 2 * z, c.y + 5 * z, 24 * z, 11 * z, 0, 0, Math.PI * 2);
  ctx.fill();

  if (seed > 0.5) {
    // Fallen moss-covered log
    ctx.fillStyle = '#7b5537';
    ctx.beginPath();
    ctx.moveTo(c.x - 22 * z, c.y + 4 * z);
    ctx.lineTo(c.x + 14 * z, c.y - 10 * z);
    ctx.lineTo(c.x + 22 * z, c.y - 2 * z);
    ctx.lineTo(c.x - 14 * z, c.y + 12 * z);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Cut wood ring end
    ctx.fillStyle = '#cfa97a';
    ctx.beginPath();
    ctx.ellipse(c.x - 18 * z, c.y + 8 * z, 5 * z, 6.5 * z, -0.3, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // Moss cap
    ctx.fillStyle = '#5a8e3d';
    ctx.beginPath();
    ctx.ellipse(c.x + 2 * z, c.y - 3 * z, 11 * z, 4.5 * z, -0.35, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  } else {
    // Chunky cartoon woodland boulder
    ctx.fillStyle = '#8b8a82';
    ctx.beginPath();
    ctx.moveTo(c.x - 20 * z, c.y + 4 * z);
    ctx.lineTo(c.x - 14 * z, c.y - 13 * z);
    ctx.lineTo(c.x + 3 * z, c.y - 18 * z);
    ctx.lineTo(c.x + 19 * z, c.y - 7 * z);
    ctx.lineTo(c.x + 21 * z, c.y + 4 * z);
    ctx.lineTo(c.x + 2 * z, c.y + 10 * z);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // 1-step cel highlight
    ctx.fillStyle = '#a4a39a';
    ctx.beginPath();
    ctx.moveTo(c.x - 12 * z, c.y - 11 * z);
    ctx.lineTo(c.x + 3 * z, c.y - 15 * z);
    ctx.lineTo(c.x + 14 * z, c.y - 6 * z);
    ctx.lineTo(c.x - 1 * z, c.y - 2 * z);
    ctx.closePath();
    ctx.fill();
  }
  ctx.restore();
}

export function drawTreeProp(ctx, gx, gy, cam, alpha = 1) {
  const c = gridToScreen(gx, gy, cam);
  const z = cam.zoom;
  const seed = hashTile(gx, gy);
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.lineJoin = 'round';
  ctx.strokeStyle = INK;
  ctx.lineWidth = Math.max(1.5, 2.2 * z);

  // Ground shadow
  ctx.fillStyle = 'rgba(18, 28, 16, 0.34)';
  ctx.beginPath();
  ctx.ellipse(c.x + 4 * z, c.y + 4 * z, 28 * z, 13 * z, 0, 0, Math.PI * 2);
  ctx.fill();

  // Trunk
  ctx.fillStyle = '#6e472b';
  ctx.beginPath();
  ctx.moveTo(c.x - 8 * z, c.y + 4 * z);
  ctx.quadraticCurveTo(c.x - 5 * z, c.y - 16 * z, c.x - 6 * z, c.y - 34 * z);
  ctx.lineTo(c.x + 6 * z, c.y - 34 * z);
  ctx.quadraticCurveTo(c.x + 5 * z, c.y - 16 * z, c.x + 9 * z, c.y + 4 * z);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  if (seed > 0.45) {
    // Plump oak canopy
    const puffs = [
      { dx: -16, dy: -42, r: 17, col: '#315d26' },
      { dx: 16, dy: -41, r: 16, col: '#38682b' },
      { dx: 0, dy: -58, r: 20, col: '#437b33' },
      { dx: -9, dy: -50, r: 15, col: '#4b8639' },
      { dx: 10, dy: -49, r: 14, col: '#528f3e' },
    ];
    for (const p of puffs) {
      ctx.fillStyle = p.col;
      ctx.beginPath();
      ctx.arc(c.x + p.dx * z, c.y + p.dy * z, p.r * z, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }
  } else {
    // Layered pine tree
    const tiers = [
      { base: -22, tip: -52, half: 24, col: '#2d5729' },
      { base: -38, tip: -68, half: 19, col: '#386a32' },
      { base: -54, tip: -82, half: 13, col: '#447c3c' },
    ];
    for (const t of tiers) {
      ctx.fillStyle = t.col;
      ctx.beginPath();
      ctx.moveTo(c.x, c.y + t.tip * z);
      ctx.lineTo(c.x + t.half * z, c.y + t.base * z);
      ctx.quadraticCurveTo(c.x, c.y + (t.base + 5) * z, c.x - t.half * z, c.y + t.base * z);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
    }
  }

  ctx.restore();
}

export function drawFlagProp(ctx, gx, gy, cam, team, atBase = true) {
  const c = gridToScreen(gx, gy, cam);
  const z = cam.zoom;
  const col = team === 'red' ? '#e14f44' : '#4a8ef0';

  ctx.save();
  if (atBase) {
    ctx.strokeStyle = col;
    ctx.lineWidth = Math.max(1.4, 2.2 * z);
    ctx.fillStyle = team === 'red' ? 'rgba(225, 79, 68, 0.18)' : 'rgba(74, 142, 240, 0.18)';
    ctx.beginPath();
    ctx.ellipse(c.x, c.y + 1 * z, 22 * z, 11 * z, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  }

  // Flagpole
  ctx.strokeStyle = INK;
  ctx.lineWidth = Math.max(1.8, 2.8 * z);
  ctx.beginPath();
  ctx.moveTo(c.x, c.y + 2 * z);
  ctx.lineTo(c.x, c.y - 42 * z);
  ctx.stroke();

  // Pennant
  ctx.fillStyle = col;
  ctx.lineWidth = Math.max(1.4, 2 * z);
  ctx.beginPath();
  ctx.moveTo(c.x, c.y - 41 * z);
  ctx.quadraticCurveTo(c.x + 14 * z, c.y - 44 * z, c.x + 24 * z, c.y - 34 * z);
  ctx.quadraticCurveTo(c.x + 13 * z, c.y - 29 * z, c.x, c.y - 26 * z);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  // Gold finial
  ctx.fillStyle = '#f5d259';
  ctx.beginPath();
  ctx.arc(c.x, c.y - 43 * z, 3.2 * z, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
  ctx.restore();
}

export function drawCtfDeliveryProp(ctx, gx, gy, cam, team) {
  const pts = getTileDiamondPoints(gx, gy, cam, 0.92);
  const c = gridToScreen(gx, gy, cam);
  const z = cam.zoom;
  const rimCol = team === 'red' ? '#ff7c6e' : '#73b4ff';
  const fillCol = team === 'red' ? 'rgba(255, 214, 92, 0.34)' : 'rgba(255, 224, 98, 0.34)';

  ctx.save();
  traceDiamond(ctx, pts);
  ctx.fillStyle = fillCol;
  ctx.fill();
  ctx.strokeStyle = '#ffe05c';
  ctx.lineWidth = Math.max(1.8, 2.8 * z);
  ctx.stroke();

  const inner = getTileDiamondPoints(gx, gy, cam, 0.72);
  traceDiamond(ctx, inner);
  ctx.strokeStyle = rimCol;
  ctx.lineWidth = Math.max(1.2, 1.8 * z);
  ctx.stroke();

  if (z >= 0.65) {
    ctx.font = `900 ${Math.round(10 * z)}px system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.strokeStyle = INK;
    ctx.lineWidth = 3 * z;
    ctx.strokeText('IDE', c.x, c.y);
    ctx.fillStyle = '#ffe97a';
    ctx.fillText('IDE', c.x, c.y);
  }
  ctx.restore();
}

export function drawGoalProp(ctx, gx, gy, cam) {
  const pts = getTileDiamondPoints(gx, gy, cam, 0.9);
  const c = gridToScreen(gx, gy, cam);
  const z = cam.zoom;
  ctx.save();
  traceDiamond(ctx, pts);
  ctx.fillStyle = 'rgba(246, 212, 92, 0.28)';
  ctx.fill();
  ctx.strokeStyle = '#ffd95e';
  ctx.lineWidth = Math.max(1.6, 2.4 * z);
  ctx.stroke();

  ctx.strokeStyle = INK;
  ctx.fillStyle = '#ffe585';
  ctx.lineWidth = Math.max(1, 1.5 * z);
  ctx.beginPath();
  ctx.ellipse(c.x, c.y, 11 * z, 5.5 * z, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
  ctx.restore();
}

export function drawKothPointProp(ctx, gx, gy, cam, label, holderTeam = null) {
  const pts = getTileDiamondPoints(gx, gy, cam, 0.92);
  const c = gridToScreen(gx, gy, cam);
  const z = cam.zoom;
  const col =
    holderTeam === 'red'
      ? '#e14f44'
      : holderTeam === 'blue'
        ? '#4a8ef0'
        : '#f2c74b';
  const fill =
    holderTeam === 'red'
      ? 'rgba(225, 79, 68, 0.25)'
      : holderTeam === 'blue'
        ? 'rgba(74, 142, 240, 0.25)'
        : 'rgba(242, 199, 75, 0.24)';

  ctx.save();
  traceDiamond(ctx, pts);
  ctx.fillStyle = fill;
  ctx.fill();
  ctx.strokeStyle = col;
  ctx.lineWidth = Math.max(1.6, 2.4 * z);
  ctx.stroke();

  ctx.fillStyle = col;
  ctx.strokeStyle = INK;
  ctx.lineWidth = Math.max(1.2, 1.8 * z);
  ctx.beginPath();
  ctx.ellipse(c.x, c.y, 13 * z, 6.5 * z, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();

  if (label && z >= 0.65) {
    ctx.font = `900 ${Math.round(10 * z)}px system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#1d1712';
    ctx.fillText(label, c.x, c.y + 0.5 * z);
  }
  ctx.restore();
}

export function getMapScreenBounds(width, height) {
  return {
    minX: -(height) * (TILE_W / 2) - 80,
    maxX: width * (TILE_W / 2) + 80,
    minY: -120,
    maxY: (width + height) * (TILE_H / 2) + 80,
  };
}
