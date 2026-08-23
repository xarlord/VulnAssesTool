/**
 * Tests for the incremental-scan planning helpers.
 *
 * These lock two correctness properties PROD-4 / FR-18.2 depend on:
 *  - a change in the vulnerability database must be detectable so a full rescan can be forced
 *    (otherwise new CVEs against unchanged components would never be found);
 *  - merging a partial rescan back into prior results must not lose a CVE's link to an
 *    unchanged component just because a *different*, changed component was rescanned.
 */

import { describe, it, expect } from 'vitest'
import type { DatabaseStats } from '@@/types/ipc'
import type { Vulnerability } from '@@/types'
import type { Project } from '@@/types'
import { computeDbFingerprint, mergeIncrementalScanResults, shouldForceFullRescan } from './incrementalScanPlan'

const baseStats: DatabaseStats = { totalCves: 100, lastUpdate: '2026-08-01T00:00:00Z', dbSize: 2048, version: 3 }

function vuln(id: string, affectedComponents: string[], extra: Partial<Vulnerability> = {}): Vulnerability {
  return {
    id,
    source: 'nvd',
    severity: 'high',
    cvssScore: 7.5,
    cwes: [],
    description: `desc ${id}`,
    references: [],
    affectedComponents,
    ...extra,
  }
}

describe('computeDbFingerprint', () => {
  it('is stable for identical database state', () => {
    expect(computeDbFingerprint(baseStats)).toBe(computeDbFingerprint({ ...baseStats }))
  })

  it('changes when the database was updated (the FR-18.2 full-rescan trigger)', () => {
    const updated: DatabaseStats = { ...baseStats, lastUpdate: '2026-08-15T00:00:00Z', totalCves: 142 }
    expect(computeDbFingerprint(updated)).not.toBe(computeDbFingerprint(baseStats))
  })

  it('returns a sentinel for unavailable stats that never equals a real fingerprint', () => {
    const sentinel = computeDbFingerprint(null)
    expect(sentinel).not.toBe(computeDbFingerprint(baseStats))
  })
})

describe('shouldForceFullRescan', () => {
  const fp = computeDbFingerprint(baseStats)
  const project = (overrides: Partial<Project>): Project => ({ lastScannedComponents: [], ...overrides }) as Project

  it('forces a full scan when there is no prior scan this session', () => {
    expect(shouldForceFullRescan(project({ lastScannedComponents: undefined }), fp)).toBe(true)
  })

  it('allows an incremental scan when the database is unchanged since the last scan', () => {
    expect(shouldForceFullRescan(project({ lastScannedDbFingerprint: fp }), fp)).toBe(false)
  })

  it('forces a full scan when the database changed since the last scan (FR-18.2)', () => {
    const staleFingerprint = computeDbFingerprint({ ...baseStats, lastUpdate: '2020-01-01T00:00:00Z' })
    expect(shouldForceFullRescan(project({ lastScannedDbFingerprint: staleFingerprint }), fp)).toBe(true)
  })
})

describe('mergeIncrementalScanResults', () => {
  const current = new Set(['comp-a', 'comp-b', 'comp-c'])

  it('preserves a prior finding on a component that was not rescanned', () => {
    const prior = [vuln('CVE-1', ['comp-b'])]
    const merged = mergeIncrementalScanResults(prior, [], current)
    expect(merged.find((v) => v.id === 'CVE-1')?.affectedComponents).toEqual(['comp-b'])
  })

  it('keeps BOTH components when a CVE is shared by a rescanned and an unchanged component', () => {
    // CVE-1 previously affected comp-a (unchanged this round) and comp-c (rescanned).
    const prior = [vuln('CVE-1', ['comp-a', 'comp-c'])]
    // The rescan of comp-c re-finds CVE-1, but only knows about comp-c.
    const fresh = [vuln('CVE-1', ['comp-c'])]

    const merged = mergeIncrementalScanResults(prior, fresh, current)

    const found = merged.find((v) => v.id === 'CVE-1')
    expect(found).toBeDefined()
    expect(new Set(found?.affectedComponents)).toEqual(new Set(['comp-a', 'comp-c']))
  })

  it('drops a prior finding that only referenced a component no longer present', () => {
    const prior = [vuln('CVE-1', ['comp-removed'])]
    const merged = mergeIncrementalScanResults(prior, [], current)
    expect(merged.find((v) => v.id === 'CVE-1')).toBeUndefined()
  })

  it('includes a brand-new finding from the rescan', () => {
    const merged = mergeIncrementalScanResults([], [vuln('CVE-NEW', ['comp-a'])], current)
    expect(merged.find((v) => v.id === 'CVE-NEW')?.affectedComponents).toEqual(['comp-a'])
  })

  it('lets refreshed finding metadata win over the prior copy of the same CVE', () => {
    const prior = [vuln('CVE-1', ['comp-a'], { severity: 'medium', cvssScore: 5.0 })]
    const fresh = [vuln('CVE-1', ['comp-a'], { severity: 'critical', cvssScore: 9.8 })]

    const merged = mergeIncrementalScanResults(prior, fresh, current)

    const found = merged.find((v) => v.id === 'CVE-1')
    expect(found?.severity).toBe('critical')
    expect(found?.cvssScore).toBe(9.8)
  })
})
