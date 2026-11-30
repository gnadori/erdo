import { gridToScreen } from './iso.js';

export class EffectsManager {
  constructor() {
    this.active = [];
    this.popups = [];
    this.unitOverrides = new Map();
  }

  isAnimating() {
    return this.active.length > 0;
  }

  enqueueEvents(events) {
    if (!events || events.length === 0) return;

    let timeOffset = 0;
    for (const ev of events) {
      if (ev.type === 'move' && ev.steps && ev.steps.length > 1) {
        const dur = Math.max(140, (ev.steps.length - 1) * 130);
        this.active.push({
          kind: 'move',
          unitId: ev.unitId,
          steps: ev.steps,
          canFly: !!ev.canFly,
          delay: timeOffset,
          elapsed: 0,
          duration: dur,
        });
        timeOffset += dur;
      } else if (ev.type === 'opportunity_trigger') {
        this.popups.push({
          x: ev.x,
          y: ev.y,
          text: 'REAKCIÓTŰZ!',
          color: '#ffbe47',
          elapsed: -timeOffset,
          duration: 950,
        });
      } else if (ev.type === 'melee_opportunity_trigger') {
        this.popups.push({
          x: ev.x,
          y: ev.y,
          text: 'ALKALMI CSAPÁS!',
          color: '#ff9c42',
          elapsed: -timeOffset,
          duration: 950,
        });
      } else if (ev.type === 'projectile') {
        const dur = 210;
        this.active.push({
          kind: 'projectile',
          weaponId: ev.weaponId,
          fromX: ev.fromX,
          fromY: ev.fromY,
          toX: ev.toX,
          toY: ev.toY,
          delay: timeOffset,
          elapsed: 0,
          duration: dur,
        });
        timeOffset += dur;
        if (!ev.hit && ev.weaponId !== 'puffball') {
          this.popups.push({
            x: ev.toX,
            y: ev.toY,
            text: 'MELLÉ!',
            color: '#d8dad4',
            elapsed: -timeOffset,
            duration: 800,
          });
        }
      } else if (ev.type === 'puffball_explosion') {
        const dur = 460;
        this.active.push({
          kind: 'puffball',
          tiles: ev.tiles,
          delay: timeOffset,
          elapsed: 0,
          duration: dur,
        });
        timeOffset += 220;
      } else if (ev.type === 'melee') {
        const dur = 240;
        this.active.push({
          kind: 'melee',
          toX: ev.toX,
          toY: ev.toY,
          delay: timeOffset,
          elapsed: 0,
          duration: dur,
        });
        timeOffset += dur;
        if (!ev.hit) {
          this.popups.push({
            x: ev.toX,
            y: ev.toY,
            text: 'MELLÉ!',
            color: '#d8dad4',
            elapsed: -timeOffset,
            duration: 800,
          });
        }
      } else if (ev.type === 'trap_triggered') {
        this.popups.push({
          x: ev.x,
          y: ev.y,
          text: 'CSAPDA!',
          color: '#ff6e4a',
          elapsed: -timeOffset,
          duration: 950,
        });
      } else if (ev.type === 'stealth_revealed') {
        this.popups.push({
          x: ev.x,
          y: ev.y,
          text: 'LELEPLEZVE!',
          color: '#b88cff',
          elapsed: -timeOffset,
          duration: 950,
        });
      } else if (ev.type === 'reload') {
        this.popups.push({
          x: ev.x,
          y: ev.y,
          text: 'ÚJRATÖLTÉS',
          color: '#f5d259',
          elapsed: -timeOffset,
          duration: 800,
        });
      } else if (ev.type === 'trap_destroyed') {
        this.popups.push({
          x: ev.x,
          y: ev.y,
          text: 'CSAPDA MEGSEMMISÍTVE!',
          color: '#ffb74d',
          elapsed: -timeOffset,
          duration: 950,
        });
      } else if (ev.type === 'trap_disarmed') {
        this.popups.push({
          x: ev.x,
          y: ev.y,
          text: ev.found ? 'SEMLEGESÍTVE!' : 'TISZTA',
          color: ev.found ? '#69e0a6' : '#d8e2cc',
          elapsed: -timeOffset,
          duration: ev.found ? 950 : 750,
        });
      } else if (ev.type === 'flag_pickup') {
        this.popups.push({
          x: ev.x,
          y: ev.y,
          text: 'ZÁSZLÓ FELVÉVE!',
          color: '#ffe05c',
          elapsed: -timeOffset,
          duration: 1050,
        });
      } else if (ev.type === 'flag_returned') {
        this.popups.push({
          x: ev.x,
          y: ev.y,
          text: 'ZÁSZLÓ VISSZATÉRT!',
          color: '#8de06e',
          elapsed: -timeOffset,
          duration: 1050,
        });
      } else if (ev.type === 'flag_dropped') {
        this.popups.push({
          x: ev.x,
          y: ev.y,
          text: 'ZÁSZLÓ ELEJTVE!',
          color: '#ff9666',
          elapsed: -timeOffset,
          duration: 1050,
        });
      } else if (ev.type === 'damage') {
        this.popups.push({
          x: ev.x,
          y: ev.y,
          text: `-${ev.amount}`,
          color: '#ff5247',
          elapsed: -timeOffset,
          duration: 900,
        });
      } else if (ev.type === 'kill') {
        this.popups.push({
          x: ev.x,
          y: ev.y,
          text: 'KIÜTVE!',
          color: '#ff2f2f',
          elapsed: -(timeOffset + 120),
          duration: 1100,
        });
      }
    }
  }

  update(dtMs) {
    this.unitOverrides.clear();

    const nextActive = [];
    for (const item of this.active) {
      if (item.delay > 0) {
        item.delay -= dtMs;
        // Hold moving unit at start position until its segment begins
        if (item.kind === 'move') {
          this.unitOverrides.set(item.unitId, {
            x: item.steps[0].x,
            y: item.steps[0].y,
            hoverLift: item.canFly ? 12 : 0,
          });
        }
        nextActive.push(item);
        continue;
      }

      item.elapsed += dtMs;
      const t = Math.min(1, item.elapsed / item.duration);

      if (item.kind === 'move') {
        const segCount = item.steps.length - 1;
        const scaled = t * segCount;
        const idx = Math.min(segCount - 1, Math.floor(scaled));
        const localT = scaled - idx;
        const a = item.steps[idx];
        const b = item.steps[idx + 1];
        const x = a.x + (b.x - a.x) * localT;
        const y = a.y + (b.y - a.y) * localT;
        const lift = item.canFly ? 14 + Math.sin(t * Math.PI * segCount) * 5 : Math.abs(Math.sin(localT * Math.PI)) * 5;
        this.unitOverrides.set(item.unitId, { x, y, hoverLift: lift });
      }

      if (item.elapsed < item.duration) {
        nextActive.push(item);
      }
    }
    this.active = nextActive;

    const nextPopups = [];
    for (const p of this.popups) {
      p.elapsed += dtMs;
      if (p.elapsed < p.duration) {
        nextPopups.push(p);
      }
    }
    this.popups = nextPopups;
  }

  renderWorldFX(ctx, cam) {
    const z = cam.zoom;

    for (const item of this.active) {
      if (item.delay > 0) continue;
      const t = Math.min(1, item.elapsed / item.duration);

      if (item.kind === 'projectile') {
        const from = gridToScreen(item.fromX, item.fromY, cam);
        const to = gridToScreen(item.toX, item.toY, cam);
        const sx = from.x + (to.x - from.x) * t;
        const arc = item.weaponId === 'puffball' ? Math.sin(t * Math.PI) * 55 * z : Math.sin(t * Math.PI) * 14 * z;
        const sy = from.y - 22 * z + (to.y - from.y) * t - arc;

        ctx.save();
        ctx.strokeStyle = '#1f1a15';
        ctx.lineWidth = Math.max(1.2, 1.8 * z);
        if (item.weaponId === 'puffball') {
          ctx.fillStyle = '#a29e4c';
          ctx.beginPath();
          ctx.arc(sx, sy, 7 * z, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
        } else if (item.weaponId === 'blueberry_pistol') {
          ctx.fillStyle = '#4c6bd4';
          ctx.beginPath();
          ctx.arc(sx, sy, 4.5 * z, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
        } else if (item.weaponId === 'cornel_rifle') {
          ctx.fillStyle = '#d43a3a';
          ctx.beginPath();
          ctx.arc(sx, sy, 4.5 * z, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
        } else {
          ctx.fillStyle = '#9b6735';
          ctx.beginPath();
          ctx.arc(sx, sy, 4.8 * z, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
        }
        ctx.restore();
      } else if (item.kind === 'puffball') {
        ctx.save();
        const alpha = 1 - t * 0.85;
        ctx.globalAlpha = Math.max(0, alpha);
        for (const pt of item.tiles) {
          const c = gridToScreen(pt.x, pt.y, cam);
          const rad = (12 + t * 24) * z;
          ctx.fillStyle = t < 0.4 ? '#c7bf58' : '#96a54f';
          ctx.strokeStyle = '#241e18';
          ctx.lineWidth = Math.max(1.2, 1.8 * z);
          for (let k = 0; k < 3; k++) {
            const ang = k * 2.1 + t * 1.5;
            const ox = Math.cos(ang) * 9 * z * t;
            const oy = Math.sin(ang) * 5 * z * t - 10 * z * t;
            ctx.beginPath();
            ctx.arc(c.x + ox, c.y + oy, rad * (0.7 + k * 0.14), 0, Math.PI * 2);
            ctx.fill();
            ctx.stroke();
          }
        }
        ctx.restore();
      } else if (item.kind === 'melee') {
        const c = gridToScreen(item.toX, item.toY, cam);
        ctx.save();
        ctx.globalAlpha = 1 - t;
        ctx.strokeStyle = '#fff5cf';
        ctx.lineWidth = 4 * z;
        ctx.beginPath();
        ctx.arc(c.x, c.y - 18 * z, 22 * z, -Math.PI * 0.8 + t * 0.7, Math.PI * 0.15 + t * 0.7);
        ctx.stroke();
        ctx.restore();
      }
    }

    // Floating combat popups
    ctx.save();
    ctx.textAlign = 'center';
    ctx.font = `800 ${Math.round(14 * Math.max(0.85, z))}px system-ui, sans-serif`;
    for (const p of this.popups) {
      if (p.elapsed < 0) continue;
      const t = Math.min(1, p.elapsed / p.duration);
      const c = gridToScreen(p.x, p.y, cam);
      const py = c.y - 54 * z - t * 28 * z;
      ctx.globalAlpha = Math.max(0, 1 - Math.pow(t, 1.8));
      ctx.strokeStyle = '#181410';
      ctx.lineWidth = 4;
      ctx.strokeText(p.text, c.x, py);
      ctx.fillStyle = p.color;
      ctx.fillText(p.text, c.x, py);
    }
    ctx.restore();
  }
}
