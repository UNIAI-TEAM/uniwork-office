/** Apply group scaling about a child's center, before the group's own rotation.
 * PowerPoint scales the visible box of a quarter-turned child: the local axes exchange factors. */
export function scaledChildSize(w: number, h: number, rot: number, sx: number, sy: number) {
  const deg = (((rot / 60000) % 180) + 180) % 180
  const exchange = sx !== sy && Math.abs(deg - 90) < 0.5
  return { w: w * (exchange ? sy : sx), h: h * (exchange ? sx : sy) }
}
