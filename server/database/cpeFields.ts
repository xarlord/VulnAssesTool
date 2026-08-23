/**
 * Parse a CPE URI into the four indexed columns `cpe_matches` carries alongside the raw URI.
 *
 * These columns (`cpe_part`, `cpe_vendor`, `cpe_product`, `cpe_version`) back the composite
 * indexes that `cpeSearch` uses for the fast product path. Migration 10 backfills them for rows
 * that already exist, but the two INSERT paths — `nvdDataImporter.insertCpeMatches` and
 * `nvdDb.insertCPEMatches` — did not populate them. Both delete a CVE's rows and re-insert on
 * every sync, so an incremental sync silently *erased* the backfill for every CVE it touched and
 * dropped those rows off the indexed path.
 *
 * Shared here rather than duplicated so the writers and the migration cannot drift apart; the
 * logic is lifted verbatim from migration 10 so a re-parse produces identical values.
 *
 * @module cpeFields
 */

/** The indexed CPE fields, all nullable because an unparseable URI must still insert. */
export interface ParsedCpeFields {
  cpe_part: string | null
  cpe_vendor: string | null
  cpe_product: string | null
  cpe_version: string | null
}

const EMPTY: ParsedCpeFields = { cpe_part: null, cpe_vendor: null, cpe_product: null, cpe_version: null }

/**
 * Split a CPE 2.3 (`cpe:2.3:<part>:<vendor>:<product>:<version>:…`) or CPE 2.2
 * (`cpe:/<part>:<vendor>:<product>:<version>`) URI into its indexed fields.
 *
 * Returns all-null for anything else rather than throwing: an unrecognised URI should still be
 * stored, just not reachable through the indexed path.
 */
export function parseCpeFields(uri: string | null | undefined): ParsedCpeFields {
  if (!uri) return { ...EMPTY }

  if (uri.startsWith('cpe:2.3:')) {
    const parts = uri.split(':')
    if (parts.length < 6) return { ...EMPTY }
    return {
      cpe_part: parts[2] || null,
      cpe_vendor: parts[3] || null,
      cpe_product: parts[4] || null,
      cpe_version: parts[5] || null,
    }
  }

  if (uri.startsWith('cpe:/')) {
    const segments = uri.substring(5).split(':')
    return {
      cpe_part: segments[0] || null,
      cpe_vendor: segments[1] || null,
      cpe_product: segments[2] || null,
      cpe_version: segments[3] || null,
    }
  }

  return { ...EMPTY }
}
