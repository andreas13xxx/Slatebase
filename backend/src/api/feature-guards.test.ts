import { describe, it, expect } from 'vitest'
import { Hono } from 'hono'
import { registerFeatureGuards } from './feature-guards.js'
import type { IFeatureToggleService } from '../feature-toggle/index.js'

function appWith(enabled: (name: string) => boolean): Hono {
  const app = new Hono()
  registerFeatureGuards(app, { isEnabled: enabled } as unknown as IFeatureToggleService)
  app.all('*', (c) => c.text('served'))
  return app
}

describe('registerFeatureGuards', () => {
  it.each([
    ['activity-timeline', '/api/v1/vaults/v1/activity'],
    // A second route under the same prefix: the guard once covered only the bare path.
    ['activity-timeline', '/api/v1/vaults/v1/activity/daily'],
    ['timeline', '/api/v1/timeline/days'],
    ['git-sync', '/api/v1/vaults/v1/git-sync/remotes'],
    ['bases', '/api/v1/vaults/v1/bases/query'],
    ['calendar', '/api/v1/calendar-oauth/start'],
    ['mail-import', '/api/v1/mail-oauth/start'],
    ['error-reporting', '/api/v1/error-reports'],
  ])('blocks %s at %s while the feature is off', async (feature, path) => {
    const res = await appWith((name) => name !== feature).request(path)
    expect(res.status).toBe(403)
  })

  it('lets the request through while the feature is on', async () => {
    const res = await appWith(() => true).request('/api/v1/vaults/v1/activity/daily')
    expect(await res.text()).toBe('served')
  })
})
