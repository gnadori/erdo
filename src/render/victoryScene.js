import { getSpriteImage } from './sprites.js';

const INK = '#241e18';

export class VictorySceneRenderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas ? canvas.getContext('2d') : null;
    this.state = null;
    this.rafId = null;
    this.startTime = 0;
    this.particles = [];
  }

  start(state) {
    if (!this.canvas || !this.ctx) return;
    this.state = state;
    this.startTime = performance.now();
    this.initParticles(state.winner);
    this.stop();
    const tick = (now) => {
      this.render((now - this.startTime) / 1000);
      this.rafId = requestAnimationFrame(tick);
    };
    this.rafId = requestAnimationFrame(tick);
  }

  stop() {
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
  }

  initParticles(winner) {
    const teamCol = winner === 'red' ? '#e6635a' : '#5897ea';
    this.particles = Array.from({ length: 28 }, (_, i) => ({
      x: ((i * 73) % 680),
      y: ((i * 41) % 320),
      vy: 14 + (i % 5) * 6,
      vx: -8 + (i % 7) * 3,
      phase: i * 0.7,
      size: 3.5 + (i % 3) * 1.5,
      kind: i % 3 === 0 ? 'spark' : 'leaf',
      col: i % 4 === 0 ? teamCol : i % 2 === 0 ? '#f6d45c' : '#85be4e',
    }));
  }

  drawBackground(ctx, W, H, t, winner) {
    const teamCol = winner === 'red' ? '#d1473f' : '#3f7fd4';

    // Warm golden-hour woodland sky
    const sky = ctx.createLinearGradient(0, 0, 0, H * 0.72);
    sky.addColorStop(0, '#fae0a2');
    sky.addColorStop(0.55, '#f6efcf');
    sky.addColorStop(1, '#d3e3b4');
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, W, H);

    // Slow rotating sunbeams behind the heroes
    ctx.save();
    ctx.translate(W / 2, H * 0.62);
    ctx.rotate(t * 0.08);
    ctx.fillStyle = 'rgba(255, 244, 188, 0.34)';
    for (let i = 0; i < 12; i++) {
      ctx.rotate(Math.PI / 6);
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(-26, -420);
      ctx.lineTo(26, -420);
      ctx.closePath();
      ctx.fill();
    }
    ctx.restore();

    // Distant woodland hills
    ctx.fillStyle = '#89ad73';
    ctx.strokeStyle = INK;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(0, H * 0.64);
    ctx.quadraticCurveTo(W * 0.25, H * 0.50, W * 0.5, H * 0.59);
    ctx.quadraticCurveTo(W * 0.78, H * 0.48, W, H * 0.62);
    ctx.lineTo(W, H);
    ctx.lineTo(0, H);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Stylized pine & oak silhouettes framing left and right
    const trees = [
      { x: 38, y: H * 0.65, s: 1.0, pine: true },
      { x: 96, y: H * 0.60, s: 0.85, pine: false },
      { x: W - 38, y: H * 0.65, s: 1.0, pine: true },
      { x: W - 98, y: H * 0.60, s: 0.88, pine: false },
    ];
    for (const tr of trees) {
      ctx.save();
      ctx.translate(tr.x, tr.y);
      ctx.scale(tr.s, tr.s);
      ctx.fillStyle = '#6c472b';
      ctx.strokeStyle = INK;
      ctx.lineWidth = 2;
      ctx.fillRect(-7, -34, 14, 38);
      ctx.strokeRect(-7, -34, 14, 38);
      if (tr.pine) {
        for (let k = 0; k < 3; k++) {
          ctx.fillStyle = k % 2 === 0 ? '#3a6c33' : '#467f3d';
          ctx.beginPath();
          ctx.moveTo(0, -96 + k * 18);
          ctx.lineTo(26 - k * 3, -52 + k * 18);
          ctx.lineTo(-26 + k * 3, -52 + k * 18);
          ctx.closePath();
          ctx.fill();
          ctx.stroke();
        }
      } else {
        for (const p of [
          { dx: -14, dy: -46, r: 16, col: '#3e7331' },
          { dx: 14, dy: -46, r: 16, col: '#488439' },
          { dx: 0, dy: -62, r: 19, col: '#549343' },
        ]) {
          ctx.fillStyle = p.col;
          ctx.beginPath();
          ctx.arc(p.dx, p.dy, p.r, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
        }
      }
      ctx.restore();
    }

    // Lush sunlit meadow foreground
    const meadow = ctx.createLinearGradient(0, H * 0.6, 0, H);
    meadow.addColorStop(0, '#6e9c4a');
    meadow.addColorStop(1, '#4f7a34');
    ctx.fillStyle = meadow;
    ctx.strokeStyle = INK;
    ctx.lineWidth = 2.4;
    ctx.beginPath();
    ctx.moveTo(0, H * 0.66);
    ctx.quadraticCurveTo(W * 0.5, H * 0.56, W, H * 0.66);
    ctx.lineTo(W, H);
    ctx.lineTo(0, H);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Grass tufts & wildflowers
    ctx.strokeStyle = '#335320';
    ctx.lineWidth = 1.6;
    for (let i = 0; i < 14; i++) {
      const gx = 32 + i * 47;
      const gy = H * 0.72 + ((i * 29) % 72);
      ctx.beginPath();
      ctx.moveTo(gx, gy);
      ctx.lineTo(gx - 4, gy - 8);
      ctx.moveTo(gx, gy);
      ctx.lineTo(gx + 3, gy - 9);
      ctx.stroke();
      if (i % 3 === 0) {
        ctx.fillStyle = i % 2 === 0 ? '#ffe77a' : '#fff5f0';
        ctx.strokeStyle = INK;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.arc(gx + 10, gy - 2, 3, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        ctx.strokeStyle = '#335320';
        ctx.lineWidth = 1.6;
      }
    }

    // Celebratory corner bunting flags
    for (const side of [-1, 1]) {
      ctx.save();
      ctx.strokeStyle = INK;
      ctx.lineWidth = 2;
      const x0 = side < 0 ? -4 : W + 4;
      const x1 = side < 0 ? 185 : W - 185;
      ctx.beginPath();
      ctx.moveTo(x0, 26);
      ctx.quadraticCurveTo((x0 + x1) / 2, 54, x1, 6);
      ctx.stroke();
      for (let i = 1; i <= 5; i++) {
        const u = i / 6;
        const bx = x0 + (x1 - x0) * u;
        const by = 26 * (1 - u) + 6 * u + Math.sin(u * Math.PI) * 18;
        ctx.fillStyle = i % 2 === 0 ? teamCol : '#f6d45c';
        ctx.beginPath();
        ctx.moveTo(bx - 8, by);
        ctx.lineTo(bx + 8, by - 3);
        ctx.lineTo(bx, by + 16);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
      }
      ctx.restore();
    }
  }

  drawCenterpiece(ctx, W, H, state) {
    const cx = W / 2;
    const cy = H * 0.64;
    const mode = state.gameMode;
    ctx.save();
    ctx.strokeStyle = INK;
    ctx.lineWidth = 2.2;

    if (mode === 'ctf') {
      // Captured enemy flag planted triumphantly
      const enemyCol = state.winner === 'red' ? '#4a8ef0' : '#e14f44';
      ctx.fillStyle = '#6f482b';
      ctx.beginPath();
      ctx.ellipse(cx, cy + 4, 22, 8, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      ctx.lineWidth = 3.2;
      ctx.beginPath();
      ctx.moveTo(cx, cy + 2);
      ctx.lineTo(cx, cy - 86);
      ctx.stroke();

      ctx.lineWidth = 2.2;
      ctx.fillStyle = enemyCol;
      ctx.beginPath();
      ctx.moveTo(cx, cy - 84);
      ctx.quadraticCurveTo(cx + 24, cy - 90, cx + 44, cy - 72);
      ctx.quadraticCurveTo(cx + 22, cy - 62, cx, cy - 58);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = '#f6d45c';
      ctx.beginPath();
      ctx.arc(cx, cy - 88, 4.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    } else if (mode === 'koth') {
      // Golden crowned stone pedestal
      ctx.fillStyle = '#8b8a82';
      ctx.beginPath();
      ctx.roundRect(cx - 26, cy - 26, 52, 28, 6);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = '#f4cb4c';
      ctx.beginPath();
      ctx.moveTo(cx - 18, cy - 26);
      ctx.lineTo(cx - 21, cy - 48);
      ctx.lineTo(cx - 8, cy - 36);
      ctx.lineTo(cx, cy - 54);
      ctx.lineTo(cx + 8, cy - 36);
      ctx.lineTo(cx + 21, cy - 48);
      ctx.lineTo(cx + 18, cy - 26);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
    } else if (mode === 'breakthrough') {
      // Woodland sanctuary archway
      ctx.fillStyle = '#7b5537';
      ctx.beginPath();
      ctx.arc(cx, cy - 18, 46, Math.PI, 0, false);
      ctx.lineTo(cx + 46, cy + 4);
      ctx.lineTo(cx + 32, cy + 4);
      ctx.lineTo(cx + 32, cy - 18);
      ctx.arc(cx, cy - 18, 32, 0, Math.PI, true);
      ctx.lineTo(cx - 32, cy + 4);
      ctx.lineTo(cx - 46, cy + 4);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = 'rgba(255, 224, 96, 0.38)';
      ctx.beginPath();
      ctx.arc(cx, cy - 18, 30, Math.PI, 0, false);
      ctx.lineTo(cx + 30, cy + 4);
      ctx.lineTo(cx - 30, cy + 4);
      ctx.closePath();
      ctx.fill();
    } else {
      // Tree stump + golden acorn trophy cup
      ctx.fillStyle = '#754e30';
      ctx.beginPath();
      ctx.roundRect(cx - 22, cy - 22, 44, 24, 5);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = '#f5cd4f';
      ctx.beginPath();
      ctx.ellipse(cx, cy - 42, 14, 16, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = '#8b5b32';
      ctx.beginPath();
      ctx.ellipse(cx, cy - 54, 16, 7, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }

    ctx.restore();
  }

  render(t) {
    const ctx = this.ctx;
    const W = this.canvas.width;
    const H = this.canvas.height;
    const state = this.state;
    if (!ctx || !state) return;

    ctx.clearRect(0, 0, W, H);
    this.drawBackground(ctx, W, H, t, state.winner);
    this.drawCenterpiece(ctx, W, H, state);

    const survivors = state.units.filter((u) => u.team === state.winner && u.alive);
    const n = survivors.length;
    if (n > 0) {
      const spriteSize = n <= 4 ? 132 : n <= 5 ? 116 : 102;
      const spreadW = Math.min(540, Math.max(120, n * (spriteSize * 0.72)));
      const baseX = W / 2;

      const slots = survivors.map((unit, idx) => {
        const u = n === 1 ? 0 : (idx / (n - 1)) * 2 - 1; // -1 .. +1
        const x = baseX + u * (spreadW / 2);
        // Gentle hero arc: center slightly farther back, outer slightly forward
        const y = H * 0.77 + (1 - Math.abs(u)) * -18;
        return { unit, x, y, u, idx };
      });

      // Draw back-to-front by Y
      slots.sort((a, b) => a.y - b.y);

      const teamCol = state.winner === 'red' ? '#d1473f' : '#3f7fd4';
      for (const s of slots) {
        const hop = Math.abs(Math.sin(t * 2.8 + s.idx * 0.9)) * 4.5;

        // Ground shadow
        ctx.save();
        ctx.fillStyle = 'rgba(18, 28, 16, 0.35)';
        ctx.beginPath();
        ctx.ellipse(s.x, s.y + 4, spriteSize * 0.24, spriteSize * 0.08, 0, 0, Math.PI * 2);
        ctx.fill();

        const img = getSpriteImage(s.unit.sprite);
        if (img) {
          ctx.save();
          ctx.translate(s.x, s.y - spriteSize * 0.88 - hop);
          // Flip right-side heroes so everyone turns warmly toward center/camera
          if (s.u > 0.08) {
            ctx.scale(-1, 1);
          }
          ctx.drawImage(img, -spriteSize / 2, 0, spriteSize, spriteSize);
          ctx.restore();
        }

        // Hand-inked parchment name ribbon under each survivor
        ctx.font = '800 11.5px "Segoe UI", system-ui, sans-serif';
        const tw = ctx.measureText(s.unit.name).width + 14;
        const ry = s.y + 10;
        ctx.fillStyle = '#f4ebd8';
        ctx.strokeStyle = INK;
        ctx.lineWidth = 1.8;
        ctx.beginPath();
        ctx.roundRect(s.x - tw / 2, ry, tw, 20, 6);
        ctx.fill();
        ctx.stroke();

        ctx.fillStyle = teamCol;
        ctx.fillRect(s.x - tw / 2 + 2, ry + 2, 4, 16);

        ctx.fillStyle = INK;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(s.unit.name, s.x + 2, ry + 10.5);
        ctx.restore();
      }
    }

    // Floating woodland leaves & golden sparkles
    ctx.save();
    for (const p of this.particles) {
      const py = (p.y + t * p.vy) % (H + 20) - 10;
      const px = (p.x + t * p.vx + Math.sin(t * 2 + p.phase) * 14 + W) % W;
      ctx.fillStyle = p.col;
      ctx.strokeStyle = INK;
      ctx.lineWidth = 1;
      if (p.kind === 'spark') {
        const pulse = 0.65 + 0.35 * Math.sin(t * 4 + p.phase);
        ctx.globalAlpha = pulse;
        ctx.beginPath();
        ctx.arc(px, py, p.size * 0.75, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      } else {
        ctx.globalAlpha = 0.88;
        ctx.save();
        ctx.translate(px, py);
        ctx.rotate(t * 1.4 + p.phase);
        ctx.beginPath();
        ctx.ellipse(0, 0, p.size * 1.3, p.size * 0.65, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        ctx.restore();
      }
    }
    ctx.restore();
  }

  exportPng() {
    if (!this.canvas) return;
    const link = document.createElement('a');
    link.download = 'erdo-osztag-gyozelem.png';
    link.href = this.canvas.toDataURL('image/png');
    link.click();
  }
}
