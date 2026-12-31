import { describe, it, expect, vi } from 'vitest'
import { FeatureRegistry } from './feature-registry.js'
import { FeatureToggleService } from './feature-toggle-service.js'

function registry(): FeatureRegistry {
  const r = new FeatureRegistry()
  r.register({ name: 'alpha', description: 'a', defaultEnabled: false, type: 'hot' })
  r.register({ name: 'beta', description: 'b', defaultEnabled: false, type: 'hot' })
  return r
}

describe('FeatureToggleService persistence', () => {
  it('keeps a saved choice that an env variable overrides when another toggle is saved', () => {
    const onPersist = vi.fn(async () => undefined)
    const service = new FeatureToggleService(registry(), {}, { alpha: true }, { SLATEBASE_FEATURE_ALPHA: 'false' })
    service.setPersistCallback(onPersist)
    expect(service.isEnabled('alpha')).toBe(false)

    service.setEnabled('beta', true)

    expect(onPersist).toHaveBeenCalledWith({ alpha: true, beta: true })
  })
})
