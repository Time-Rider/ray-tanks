/** Shapes for crates' guns (see `CrateModule.drawGun`), drawn in tank space: the tank's middle at the origin, facing +x. */

/** The normal barrel's color. */
export const BARREL = "#e8fffc";

/** A rounded barrel from `x` along +x, `length` long and `width` wide, centered on `y`. */
export function barrel(
  ctx: CanvasRenderingContext2D, x: number, y: number, length: number, width: number, fill: string | CanvasGradient = BARREL
): void {
  ctx.fillStyle = fill;
  ctx.beginPath();
  ctx.roundRect(x, y - width / 2, length, width, Math.min(3, width / 2));
  ctx.fill();
}

/** The normal gun, for crates that only add to it. */
export function normalBarrel(ctx: CanvasRenderingContext2D, radius: number): void {
  barrel(ctx, -radius * 0.1, 0, radius * 1.45, radius * 0.38);
}
