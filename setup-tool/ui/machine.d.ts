// The washer in 3D, from the card (custom_components/lg_laundry/frontend).
declare module '*/laundry-machine-3d.js' {
  export type View = {
    update(data: Record<string, unknown>): void
    show(shown: boolean): void
    resize(): void
    destroy(): void
  }
  export const createView: (canvas: HTMLCanvasElement, kind: 'washer' | 'dryer') => View
}
