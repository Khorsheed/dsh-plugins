import type { HandwritingStroke } from '../model.ts'
import { strokePathSince } from '../render.ts'

// Only the transient surface uses opaque fills. CSS applies the nib opacity once
// to the entire layer so that joins do not get darker as the pen advances.
export class LiveInk {
  private count = 0
  private path = new Path2D()
  constructor(private readonly ctx: CanvasRenderingContext2D, private readonly width: number, private readonly height: number) {
    const canvas = ctx.canvas
    ctx.setTransform(canvas.width / width, 0, 0, canvas.height / height, 0, 0)
  }

  paint(stroke: HandwritingStroke): Path2D {
    if (this.count === stroke.points.length) return this.path
    const segment = new Path2D(strokePathSince(stroke, this.count))
    if (stroke.rendering === 'direct') this.path.addPath(segment)
    else {
      if (this.count) this.clear()
      this.path = segment
    }
    this.ctx.fillStyle = stroke.color
    this.ctx.fill(segment)
    this.count = stroke.points.length
    return this.path
  }

  clear(): void {
    this.ctx.clearRect(0, 0, this.width, this.height)
  }
}
