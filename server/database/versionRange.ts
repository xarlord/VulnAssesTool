/**
 * NVD version-range matching (FR-03.1).
 *
 * NVD applicability rows frequently mark a product vulnerable across a version
 * RANGE (cpe23_uri with version='*' plus version_start/end bound columns) rather
 * than by literal version. These helpers let searchCVEsByCPE decide whether a
 * concrete component version falls inside such a range.
 */

import { parseCpeFields } from './cpeFields.js'

/** The four optional NVD version-range bound columns for a single cpe_matches row. */
export interface VersionRange {
  versionStartIncluding?: string
  versionStartExcluding?: string
  versionEndIncluding?: string
  versionEndExcluding?: string
}

/** One vulnerable applicability configuration for a CVE+product: the cpe23_uri plus its bounds. */
export interface ApplicabilityRow {
  cpe23Uri: string
  range: VersionRange
}

/**
 * Compare two version strings by numeric segment value.
 *
 * Best-effort, NOT full semver: segments are split on '.' and '-', compared
 * numerically when both sides are pure digits and lexically otherwise, with
 * missing trailing segments treated as 0. This handles the overwhelmingly
 * common `MAJOR.MINOR.PATCH` NVD case correctly; exotic pre-release/build
 * suffixes (e.g. '2.0-beta9') are ordered heuristically, matching the PRD's
 * "fuzzy matching" wording.
 *
 * @returns negative if a < b, 0 if equal, positive if a > b.
 */
export function compareVersions(a: string, b: string): number {
  const aParts = splitVersion(a)
  const bParts = splitVersion(b)
  const length = Math.max(aParts.length, bParts.length)

  for (let i = 0; i < length; i++) {
    const aSeg = aParts[i] ?? '0'
    const bSeg = bParts[i] ?? '0'
    if (aSeg === bSeg) continue

    const aNum = Number(aSeg)
    const bNum = Number(bSeg)
    const bothNumeric = /^\d+$/.test(aSeg) && /^\d+$/.test(bSeg)

    if (bothNumeric) {
      if (aNum !== bNum) return aNum < bNum ? -1 : 1
    } else {
      return aSeg < bSeg ? -1 : 1
    }
  }
  return 0
}

/**
 * Whether `version` falls inside the given NVD version range.
 *
 * A range with no bounds at all is treated as always-in-range, matching NVD's
 * "always vulnerable" semantics (a cpe23_uri with version='*' and no bound
 * columns means every version of the product is affected).
 */
export function isVersionInRange(version: string, range: VersionRange): boolean {
  const { versionStartIncluding, versionStartExcluding, versionEndIncluding, versionEndExcluding } = range

  if (versionStartIncluding !== undefined && compareVersions(version, versionStartIncluding) < 0) {
    return false
  }
  if (versionStartExcluding !== undefined && compareVersions(version, versionStartExcluding) <= 0) {
    return false
  }
  if (versionEndIncluding !== undefined && compareVersions(version, versionEndIncluding) > 0) {
    return false
  }
  if (versionEndExcluding !== undefined && compareVersions(version, versionEndExcluding) >= 0) {
    return false
  }
  return true
}

/** Whether a bound object carries at least one of the four range bounds. */
function hasAnyBound(range: VersionRange): boolean {
  return (
    range.versionStartIncluding !== undefined ||
    range.versionStartExcluding !== undefined ||
    range.versionEndIncluding !== undefined ||
    range.versionEndExcluding !== undefined
  )
}

/**
 * Whether a CVE with the given product-scoped applicability rows affects `version`.
 *
 * NVD lists a CVE as several vulnerable configurations; the CVE affects a version if ANY single
 * configuration covers it (union). A configuration covers `version` when:
 *  - it carries version bounds and `version` falls inside them (`isVersionInRange`); or
 *  - it has no bounds and its cpe23_uri names a wildcard/absent version — NVD's "all versions
 *    vulnerable"; or
 *  - it has no bounds and names a concrete version equal to `version` (literal match).
 *
 * Deliberately CONSERVATIVE: with no rows to judge against, or an unknown component version, it
 * returns true (keep the finding). Dropping a CVE is a security-relevant exclusion, and a wrong
 * drop is a false negative — worse than the false positive of keeping a candidate to triage. So a
 * finding is dropped only when EVERY configuration definitively excludes the concrete version.
 */
export function cveAffectsVersion(version: string, rows: ApplicabilityRow[]): boolean {
  if (!version || rows.length === 0) return true

  return rows.some((row) => {
    if (hasAnyBound(row.range)) return isVersionInRange(version, row.range)

    const listed = parseCpeFields(row.cpe23Uri).cpe_version
    if (!listed || listed === '*' || listed === '-') return true // all versions vulnerable
    return compareVersions(version, listed) === 0 // literal single-version match
  })
}

/** Split a version string into comparable segments on '.' and '-' separators. */
function splitVersion(value: string): string[] {
  return value.split(/[.-]/).filter((segment) => segment.length > 0)
}
