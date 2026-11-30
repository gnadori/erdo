import { DIRS } from '../engine/types.js';
import { gridToScreen } from './iso.js';

const spriteCache = new Map();

export function getSpriteImage(spritePath) {
  return spriteCache.get(spritePath) || null;
}

export function preloadSprites(roster) {
  const promises = roster.map(
    (entry) =>
      new Promise((resolve) => {
        if (spriteCache.has(entry.sprite)) {
          resolve();
          return;
        }
        const img = new Image();
        img.onload = () => {
          spriteCache.set(entry.sprite, img);
          resolve();
        };
        img.onerror = () => resolve();
        img.src = entry.sprite;
      })
  );
  return Promise.all(promises);
}

// Directions 4(S), 5(SW), 6(W), 7(NW) face left on screen -> flip horizontally
function shouldFlipForFacing(facing) {
  return facing === 4 || facing === 5 || facing === 6 || facing === 7;
}

export function drawFacingWedge(ctx, gx, gy, facing, cam, style = {}) {
  const f = DIRS[((facing % 8) + 8) % 8];
  const theta = Math.atan2(f.dy, f.dx);
  const spread = style.spread ?? 0.62;
  const radius = style.radius ?? 0.85;
  const origin = gridToScreen(gx, gy, cam);

  const steps = 10;
  ctx.save();
  ctx.beginPath();
  ctx.moveTo(origin.x, origin.y);
  for (let i = 0; i <= steps; i++) {
    const a = theta - spread + (2 * spread * i) / steps;
    const pt = gridToScreen(gx + Math.cos(a) * radius, gy + Math.sin(a) * radius, cam);
    ctx.lineTo(pt.x, pt.y);
  }
  ctx.closePath();

  const far = gridToScreen(gx + Math.cos(theta) * radius, gy + Math.sin(theta) * radius, cam);
  const grad = ctx.createLinearGradient(origin.x, origin.y, far.x, far.y);
  grad.addColorStop(0, style.innerColor || 'rgba(255, 224, 96, 0.42)');
  grad.addColorStop(1, style.outerColor || 'rgba(255, 224, 96, 0.05)');
  ctx.fillStyle = grad;
  ctx.fill();

  if (style.dashed) {
    ctx.setLineDash([5 * cam.zoom, 4 * cam.zoom]);
  }
  ctx.strokeStyle = style.strokeColor || 'rgba(255, 224, 96, 0.85)';
  ctx.lineWidth = Math.max(1.2, (style.lineWidth ?? 1.8) * cam.zoom);
  ctx.stroke();
  ctx.restore();
}

export function drawUnitSprite(ctx, unit, cam, opts = {}) {
  const {
    isSelected = false,
    drawX = unit.x,
    drawY = unit.y,
    hoverLift = 0,
    carryingFlagTeam = null,
    allowOpportunityFire = true,
  } = opts;

  const c = gridToScreen(drawX, drawY, cam);
  const z = cam.zoom;
  const teamCol = unit.team === 'red' ? '#d1473f' : '#3f7fd4';
  const ringFill = unit.team === 'red' ? 'rgba(209, 71, 63, 0.26)' : 'rgba(63, 127, 212, 0.26)';

  ctx.save();

  // Isometric ground facing wedge (crystal-clear direction indicator)
  drawFacingWedge(ctx, drawX, drawY, unit.facing, cam, {
    radius: isSelected ? 0.92 : 0.72,
    spread: 0.62,
    innerColor: isSelected
      ? 'rgba(255, 224, 96, 0.44)'
      : unit.team === 'red'
        ? 'rgba(225, 86, 78, 0.34)'
        : 'rgba(82, 152, 236, 0.34)',
    outerColor: isSelected
      ? 'rgba(255, 224, 96, 0.06)'
      : unit.team === 'red'
        ? 'rgba(225, 86, 78, 0.04)'
        : 'rgba(82, 152, 236, 0.04)',
    strokeColor: isSelected
      ? 'rgba(255, 228, 108, 0.92)'
      : unit.team === 'red'
        ? 'rgba(235, 110, 102, 0.72)'
        : 'rgba(110, 176, 250, 0.72)',
    lineWidth: isSelected ? 2.1 : 1.5,
  });

  // Isometric base ring
  ctx.fillStyle = ringFill;
  ctx.strokeStyle = isSelected ? '#ffd452' : teamCol;
  ctx.lineWidth = (isSelected ? 3.2 : 2.2) * z;
  ctx.beginPath();
  ctx.ellipse(c.x, c.y + 2 * z, 24 * z, 12 * z, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();

  // Bold protruding 8-direction arrowhead in isometric grid space
  const f = DIRS[((unit.facing % 8) + 8) % 8];
  const theta = Math.atan2(f.dy, f.dx);
  const tip = gridToScreen(drawX + Math.cos(theta) * 0.68, drawY + Math.sin(theta) * 0.68, cam);
  const baseL = gridToScreen(drawX + Math.cos(theta - 0.30) * 0.40, drawY + Math.sin(theta - 0.30) * 0.40, cam);
  const baseR = gridToScreen(drawX + Math.cos(theta + 0.30) * 0.40, drawY + Math.sin(theta + 0.30) * 0.40, cam);

  ctx.fillStyle = isSelected ? '#ffe05c' : '#f7f1de';
  ctx.strokeStyle = '#181410';
  ctx.lineWidth = Math.max(1.2, 1.8 * z);
  ctx.beginPath();
  ctx.moveTo(tip.x, tip.y);
  ctx.lineTo(baseL.x, baseL.y);
  ctx.lineTo(baseR.x, baseR.y);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  if (isSelected && z >= 0.7) {
    const lblPt = gridToScreen(drawX + Math.cos(theta) * 0.88, drawY + Math.sin(theta) * 0.88, cam);
    ctx.font = `900 ${Math.round(10 * z)}px system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.strokeStyle = '#181410';
    ctx.lineWidth = 3 * z;
    ctx.strokeText(f.name, lblPt.x, lblPt.y);
    ctx.fillStyle = '#ffe578';
    ctx.fillText(f.name, lblPt.x, lblPt.y);
  }

  // Contact shadow
  ctx.fillStyle = 'rgba(15, 22, 14, 0.34)';
  ctx.beginPath();
  ctx.ellipse(c.x, c.y + 3 * z, (18 - hoverLift * 0.2) * z, (8 - hoverLift * 0.1) * z, 0, 0, Math.PI * 2);
  ctx.fill();

  // Character sprite
  const img = spriteCache.get(unit.sprite);
  const spriteSize = 96 * z;
  const footAnchorY = c.y + 6 * z - hoverLift * z;

  if (unit.isSneaking) {
    ctx.globalAlpha = 0.56;
  }

  if (img) {
    ctx.save();
    ctx.translate(c.x, footAnchorY - spriteSize * 0.88);
    if (shouldFlipForFacing(unit.facing)) {
      ctx.scale(-1, 1);
    }
    ctx.drawImage(img, -spriteSize / 2, 0, spriteSize, spriteSize);
    ctx.restore();
  } else {
    ctx.fillStyle = teamCol;
    ctx.beginPath();
    ctx.arc(c.x, footAnchorY - 24 * z, 14 * z, 0, Math.PI * 2);
    ctx.fill();
  }

  ctx.globalAlpha = 1;

  // Compact HP bar & status badges above unit
  const barW = 42 * z;
  const barH = 5.5 * z;
  const barX = c.x - barW / 2;
  const barY = footAnchorY - spriteSize * 0.92 - 6 * z;

  ctx.fillStyle = '#1b1612';
  ctx.fillRect(barX - 1 * z, barY - 1 * z, barW + 2 * z, barH + 2 * z);
  const hpPct = Math.max(0, Math.min(1, unit.hp / unit.maxHp));
  ctx.fillStyle = hpPct > 0.5 ? '#7bd158' : hpPct > 0.25 ? '#eab949' : '#e14f44';
  ctx.fillRect(barX, barY, barW * hpPct, barH);

  // Small ammo pips under HP bar
  const magSize = unit.weapon.magSize;
  const pipW = Math.min(6 * z, (barW - (magSize - 1) * 2 * z) / magSize);
  const pipY = barY + barH + 2.5 * z;
  for (let i = 0; i < magSize; i++) {
    ctx.fillStyle = i < unit.ammo ? '#f6d468' : 'rgba(30, 26, 20, 0.75)';
    ctx.strokeStyle = '#1b1612';
    ctx.lineWidth = Math.max(0.7, 0.8 * z);
    ctx.fillRect(barX + i * (pipW + 2 * z), pipY, pipW, 3.2 * z);
  }

  // Carried enemy flag icon above HP bar
  if (carryingFlagTeam) {
    const flagCol = carryingFlagTeam === 'red' ? '#e14f44' : '#4a8ef0';
    const fx = c.x;
    const fy = barY - 6 * z;
    ctx.strokeStyle = '#1b1612';
    ctx.lineWidth = Math.max(1.2, 2 * z);
    ctx.beginPath();
    ctx.moveTo(fx, fy);
    ctx.lineTo(fx, fy - 18 * z);
    ctx.stroke();

    ctx.fillStyle = flagCol;
    ctx.beginPath();
    ctx.moveTo(fx, fy - 18 * z);
    ctx.lineTo(fx + 14 * z, fy - 13 * z);
    ctx.lineTo(fx, fy - 8 * z);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  }

  const badges = [];
  if (unit.isSprinting) badges.push({ text: 'FUT', bg: '#e89c38' });
  if (unit.isSneaking) badges.push({ text: 'OSON', bg: '#7b5cc4' });
  if (
    allowOpportunityFire &&
    unit.overwatch &&
    !unit.opportunityFiredThisTurn &&
    !unit.isSprinting &&
    unit.ammo > 0 &&
    unit.ap >= unit.weapon.snapAp
  ) {
    badges.push({ text: 'ŐR', bg: '#3e8064' });
  }

  if (badges.length > 0 && z >= 0.65) {
    let bx = barX + barW + 4 * z;
    ctx.font = `700 ${Math.round(9 * z)}px system-ui, sans-serif`;
    ctx.textBaseline = 'middle';
    for (const b of badges) {
      const tw = ctx.measureText(b.text).width + 6 * z;
      ctx.fillStyle = b.bg;
      ctx.strokeStyle = '#1b1612';
      ctx.lineWidth = Math.max(0.8, z);
      ctx.fillRect(bx, barY - 1 * z, tw, 11 * z);
      ctx.strokeRect(bx, barY - 1 * z, tw, 11 * z);
      ctx.fillStyle = '#fff';
      ctx.fillText(b.text, bx + 3 * z, barY + 4.8 * z);
      bx += tw + 2 * z;
    }
  }

  ctx.restore();
}
