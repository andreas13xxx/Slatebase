import { afterEach, describe, expect, it } from 'vitest'
import {
  findFileViewMatch,
  getViewTypeForExtension,
  registerExtensionsForPlugin,
  unregisterAllFileViewMatchersForPlugin,
  unregisterExtensions,
  unregisterExtensionsForPlugin,
} from './file-view-registry'

describe('unregisterExtensions', () => {
  afterEach(() => {
    unregisterExtensionsForPlugin('ext-test')
    unregisterAllFileViewMatchersForPlugin('ext-test')
  })

  it('removes the mapping and the file view matcher of the given extensions only', () => {
    registerExtensionsForPlugin(['zzone', 'zztwo'], 'zz-view', 'ext-test')

    unregisterExtensions(['.ZZONE'])

    expect(getViewTypeForExtension('zzone')).toBeNull()
    expect(findFileViewMatch('a.zzone', '')).toBeNull()
    expect(getViewTypeForExtension('zztwo')).toBe('zz-view')
    expect(findFileViewMatch('a.zztwo', '')).not.toBeNull()
  })

  it('skips an extension nobody registered', () => {
    expect(() => unregisterExtensions(['never-registered'])).not.toThrow()
  })
})
