/*
 * Animation math helpers used by the cat engine.
 */

export const clamp = (v: number, min: number, max: number) => Math.max(min, Math.min(max, v))

/** Frame-rate independent exponential approach: from `cur` towards `target`. */
export const damp = (cur: number, target: number, dt: number, tau: number) =>
  cur + -(target - cur) * Math.expm1(-dt / tau)

/** Damped spring integrated with small fixed substeps. */
export class Spring {
  hz: number
  damp: number
  x: number
  v: number

  constructor(hz: number, damp: number) {
    this.hz = hz
    this.damp = damp
    this.x = 0
    this.v = 0
  }

  step(target: number, dt: number): number {
    const steps = Math.max(1, Math.ceil(240 * dt))
    const n = dt / steps
    const r = 2 * Math.PI * this.hz
    for (let i = 0; i < steps; i++) {
      this.v += (r * r * (target - this.x) - 2 * r * this.damp * this.v) * n
      this.x += this.v * n
    }
    return this.x
  }
}
