/**
 * Incremental-scan planning helpers.
 *
 * Support wiring {@link IncrementalScanService} into the project scan (PROD-4 / FR-18.1)
 * without the correctness hazard the code review flagged:
 *  - {@link computeDbFingerprint} lets the scan detect that the vulnerability database
 *    changed since the last scan and force a full rescan (FR-18.2) — otherwise a CVE newly
 *    published against an unchanged component would never be found.
 *  - {@link mergeIncrementalScanResults} folds the results of a partial rescan back into the
 *    prior findings so unchanged components keep their vulnerabilities and a CVE shared with a
 *    rescanned component keeps every component it affects.
 *
 * @module incrementalScanPlan
 */

import type { DatabaseStats } from '@@/types/ipc'
import type { Project, Vulnerability } from '@@/types'

/**
 * A compact string identifying the vulnerability database's current state. Two scans of the
 * same project produce an incremental rescan only when this is unchanged between them.
 * `null` stats (the query failed) yield a sentinel that never equals a real fingerprint, so
 * an unknown database state conservatively forces a full rescan.
 */
export function computeDbFingerprint(stats: DatabaseStats | null): string {
  if (!stats) return 'db:unavailable'
  return `db:${stats.version}|${stats.lastUpdate ?? 'null'}|${stats.totalCves}`
}

/**
 * Whether the next scan of `project` must be a full scan rather than incremental. True when there
 * is no prior scan this session, or the vulnerability database changed since the last scan
 * (FR-18.2) — a database change can introduce CVEs against components that did not themselves
 * change, so those components must be rescanned too.
 */
export function shouldForceFullRescan(project: Project, currentDbFingerprint: string): boolean {
  if (!project.lastScannedComponents) return true
  return project.lastScannedDbFingerprint !== currentDbFingerprint
}

/** Restrict a finding's per-component match-quality map to the components it still lists. */
function trimMatchQuality(vuln: Vulnerability, keptComponents: string[]): Vulnerability['matchQuality'] {
  if (!vuln.matchQuality) return undefined
  const trimmed: NonNullable<Vulnerability['matchQuality']> = {}
  for (const id of keptComponents) {
    const q = vuln.matchQuality[id]
    if (q) trimmed[id] = q
  }
  return trimmed
}

/**
 * Merge the fresh findings from a partial rescan into the prior findings.
 *
 * Prior findings are kept (their metadata is the fallback) but trimmed to components that still
 * exist; fresh findings are unioned in by CVE id, adding their components and letting their
 * (newer) metadata win. This mirrors the full-scan merge — prior findings the rescan didn't
 * re-report are retained — while never scanning the unchanged components.
 *
 * @param prior - the project's vulnerabilities before this scan
 * @param fresh - findings produced by rescanning only the changed components
 * @param currentComponentIds - ids of all components currently in the project
 */
export function mergeIncrementalScanResults(
  prior: Vulnerability[],
  fresh: Vulnerability[],
  currentComponentIds: Set<string>,
): Vulnerability[] {
  const byId = new Map<string, Vulnerability>()

  // Seed with prior findings, dropping references to components that no longer exist.
  for (const pv of prior) {
    const kept = pv.affectedComponents.filter((id) => currentComponentIds.has(id))
    if (kept.length === 0) continue
    byId.set(pv.id, { ...pv, affectedComponents: [...kept], matchQuality: trimMatchQuality(pv, kept) })
  }

  // Union fresh findings in: newer metadata wins, components and match-quality accumulate.
  for (const fv of fresh) {
    const kept = fv.affectedComponents.filter((id) => currentComponentIds.has(id))
    const existing = byId.get(fv.id)
    if (!existing) {
      byId.set(fv.id, { ...fv, affectedComponents: [...kept], matchQuality: trimMatchQuality(fv, kept) })
      continue
    }
    const mergedComponents = Array.from(new Set([...existing.affectedComponents, ...kept]))
    byId.set(fv.id, {
      ...fv,
      affectedComponents: mergedComponents,
      matchQuality: { ...existing.matchQuality, ...trimMatchQuality(fv, kept) },
    })
  }

  return Array.from(byId.values())
}
