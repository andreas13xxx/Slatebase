import { describe, expect, it } from 'vitest'
import { fitMarkers, project, unproject } from './mapMath'

describe('mapMath', () => {
  it('projects and unprojects to the same point', () => {
    const p = project(51.3174, 9.5096, 14)
    const back = unproject(p.x, p.y, 14)
    expect(back.lat).toBeCloseTo(51.3174, 6)
    expect(back.lon).toBeCloseTo(9.5096, 6)
  })

  it('fits one marker at a close zoom and many markers wider', () => {
    const one = fitMarkers([{ lat: 50, lon: 8 }], 800, 600)
    const many = fitMarkers([{ lat: 50, lon: 8 }, { lat: 53, lon: 13 }], 800, 600)
    expect(one.zoom).toBe(16)
    expect(many.zoom).toBeLessThan(one.zoom)
    expect(many.lat).toBeCloseTo(51.5, 5)
  })

  it('has a default view without markers', () => {
    expect(fitMarkers([], 800, 600).zoom).toBe(5)
  })
})
