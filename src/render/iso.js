export const TILE_W = 88;
export const TILE_H = 44;

export function gridToScreen(gx, gy, cam) {
  const wx = (gx - gy) * (TILE_W / 2);
  const wy = (gx + gy) * (TILE_H / 2);
  return {
    x: wx * cam.zoom + cam.x,
    y: wy * cam.zoom + cam.y,
  };
}

export function screenToGrid(sx, sy, cam) {
  const wx = (sx - cam.x) / cam.zoom;
  const wy = (sy - cam.y) / cam.zoom;
  const u = wx / (TILE_W / 2); // gx - gy
  const v = wy / (TILE_H / 2); // gx + gy
  return {
    x: Math.round((u + v) / 2) || 0,
    y: Math.round((v - u) / 2) || 0,
  };
}

export function getTileDiamondPoints(gx, gy, cam, scale = 1) {
  const c = gridToScreen(gx, gy, cam);
  const hw = (TILE_W / 2) * cam.zoom * scale;
  const hh = (TILE_H / 2) * cam.zoom * scale;
  return [
    { x: c.x, y: c.y - hh },
    { x: c.x + hw, y: c.y },
    { x: c.x, y: c.y + hh },
    { x: c.x - hw, y: c.y },
  ];
}

export function traceDiamond(ctx, pts) {
  ctx.beginPath();
  ctx.moveTo(pts[0].x, pts[0].y);
  ctx.lineTo(pts[1].x, pts[1].y);
  ctx.lineTo(pts[2].x, pts[2].y);
  ctx.lineTo(pts[3].x, pts[3].y);
  ctx.closePath();
}
