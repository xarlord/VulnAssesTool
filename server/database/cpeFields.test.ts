import { describe, it, expect } from 'vitest'
import { parseCpeFields } from './cpeFields.js'

/**
 * `cpeFields` was extracted so the two cpe_matches writers and migration 10 cannot drift apart —
 * which only helps if the extraction reproduces the migration's behaviour exactly. These cases are
 * taken from the migration's own branches (CPE 2.3, CPE 2.2, too-few-segments, unrecognised) plus
 * the underscore case that a previous defect used to destroy.
 */
describe('parseCpeFields', () => {
  it('splits a CPE 2.3 URI into part/vendor/product/version', () => {
    expect(parseCpeFields('cpe:2.3:a:apache:log4j:2.14.1:*:*:*:*:*:*:*')).toEqual({
      cpe_part: 'a',
      cpe_vendor: 'apache',
      cpe_product: 'log4j',
      cpe_version: '2.14.1',
    })
  })

  it('preserves underscores in product names', () => {
    // 68.7% of real cpe_product values contain one; a previous defect stripped them.
    expect(parseCpeFields('cpe:2.3:o:microsoft:windows_10:1909:*:*:*:*:*:*:*').cpe_product).toBe('windows_10')
    expect(parseCpeFields('cpe:2.3:a:apache:commons_text:1.9:*:*:*:*:*:*:*').cpe_product).toBe('commons_text')
  })

  it('handles the legacy CPE 2.2 form', () => {
    expect(parseCpeFields('cpe:/a:apache:struts:2.5.10')).toEqual({
      cpe_part: 'a',
      cpe_vendor: 'apache',
      cpe_product: 'struts',
      cpe_version: '2.5.10',
    })
  })

  it('fills missing 2.2 segments with null rather than undefined', () => {
    expect(parseCpeFields('cpe:/a:apache')).toEqual({
      cpe_part: 'a',
      cpe_vendor: 'apache',
      cpe_product: null,
      cpe_version: null,
    })
  })

  it('treats a wildcard version as the literal wildcard, not as absent', () => {
    // The row is still indexable by vendor/product; only range matching needs a concrete version.
    expect(parseCpeFields('cpe:2.3:a:apache:log4j:*:*:*:*:*:*:*:*').cpe_version).toBe('*')
  })

  it('returns all-null for a 2.3 URI with too few segments (matches the migration)', () => {
    expect(parseCpeFields('cpe:2.3:a:vendor:product')).toEqual({
      cpe_part: null,
      cpe_vendor: null,
      cpe_product: null,
      cpe_version: null,
    })
  })

  it('returns all-null for unrecognised input instead of throwing', () => {
    // An unparseable URI must still be storable — just not reachable on the indexed path.
    for (const input of ['not-a-cpe', '', null, undefined]) {
      expect(parseCpeFields(input)).toEqual({
        cpe_part: null,
        cpe_vendor: null,
        cpe_product: null,
        cpe_version: null,
      })
    }
  })

  it('returns a fresh object each call, so callers cannot corrupt a shared default', () => {
    const a = parseCpeFields('bad')
    a.cpe_product = 'mutated'
    expect(parseCpeFields('bad').cpe_product).toBeNull()
  })
})
