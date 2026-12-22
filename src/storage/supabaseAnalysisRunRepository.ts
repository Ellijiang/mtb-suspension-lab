import {
  validateKinematicAnalysisRun,
  type KinematicAnalysisRunDocument,
} from '../domain/analysisRun'
import {
  AnalysisRunAlreadyExistsError,
  InvalidAnalysisRunRecordError,
} from './analysisRunRepository'
import type {
  AnalysisRunRepository,
  StoredAnalysisRun,
} from './analysisRunRepository'
import { SupabaseRestClient, SupabaseRestError } from './supabaseRestClient'
import type { SupabaseSessionSnapshot } from './supabaseRestClient'

interface SupabaseAnalysisRunRow {
  readonly id: string
  readonly owner_id: string
  readonly schema_version: number
  readonly source_profile_id: string | null
  readonly source_profile_revision: number | null
  readonly solver_revision: string
  readonly run_json: unknown
  readonly created_at: string
}

function isAnalysisRunRow(value: unknown): value is SupabaseAnalysisRunRow {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false
  const row = value as Record<string, unknown>
  return typeof row.id === 'string' &&
    typeof row.owner_id === 'string' &&
    row.schema_version === 1 &&
    (row.source_profile_id === null || typeof row.source_profile_id === 'string') &&
    (row.source_profile_revision === null ||
      (typeof row.source_profile_revision === 'number' &&
        Number.isInteger(row.source_profile_revision) &&
        row.source_profile_revision > 0)) &&
    typeof row.solver_revision === 'string' &&
    /^[0-9a-f]{40}$/i.test(row.solver_revision) &&
    typeof row.created_at === 'string' &&
    Number.isFinite(Date.parse(row.created_at))
}

/** Quote a PostgREST filter literal so punctuation in IDs cannot change its grammar. */
function quotePostgrestLiteral(value: string): string {
  return '"' + value.replace(/\\/g, '\\\\').replace(/"/g, '\\"') + '"'
}

export class SupabaseAnalysisRunRepository implements AnalysisRunRepository {
  constructor(private readonly client: SupabaseRestClient) {}

  private decode(row: unknown): StoredAnalysisRun {
    if (!isAnalysisRunRow(row)) {
      throw new InvalidAnalysisRunRecordError('unknown', [
        { path: '$', message: 'Supabase returned an invalid AnalysisRun row.' },
      ])
    }

    const validation = validateKinematicAnalysisRun(row.run_json)
    if (!validation.valid) {
      throw new InvalidAnalysisRunRecordError(row.id, validation.issues)
    }

    const run = row.run_json as KinematicAnalysisRunDocument
    if (
      run.id !== row.id ||
      run.schemaVersion !== row.schema_version ||
      run.source.profileId !== row.source_profile_id ||
      run.source.profileRevision !== row.source_profile_revision ||
      run.solver.solverRevision !== row.solver_revision
    ) {
      throw new InvalidAnalysisRunRecordError(row.id, [
        { path: '$', message: 'Relational columns do not match the AnalysisRun JSON snapshot.' },
      ])
    }

    return { run, savedAt: row.created_at }
  }

  async create(
    run: KinematicAnalysisRunDocument,
    sessionOverride?: SupabaseSessionSnapshot,
  ): Promise<StoredAnalysisRun> {
    const validation = validateKinematicAnalysisRun(run)
    if (!validation.valid) {
      throw new InvalidAnalysisRunRecordError(run.id || 'unknown', validation.issues)
    }

    const session = sessionOverride ?? await this.client.getCurrentSession()
    const params = new URLSearchParams({
      select: 'id,owner_id,schema_version,source_profile_id,source_profile_revision,solver_revision,run_json,created_at',
    })

    try {
      const rows = await this.client.request<unknown[]>(
        'analysis_runs',
        params,
        {
          method: 'POST',
          prefer: 'return=representation',
          body: {
            owner_id: session.userId,
            id: run.id,
            schema_version: run.schemaVersion,
            source_profile_id: run.source.profileId,
            source_profile_revision: run.source.profileRevision,
            solver_revision: run.solver.solverRevision,
            run_json: run,
          },
        },
        session,
      )
      if (rows.length !== 1) {
        throw new Error('Supabase did not return the created AnalysisRun row.')
      }
      return this.decode(rows[0])
    } catch (error) {
      if (error instanceof SupabaseRestError && error.status === 409) {
        throw new AnalysisRunAlreadyExistsError(run.id)
      }
      throw error
    }
  }

  /**
   * Reads one stable keyset page at a time. Ordering is created_at DESC, id ASC;
   * the composite cursor prevents rows with identical millisecond timestamps
   * from being skipped or repeated. Newer inserts appear before the cursor and
   * do not shift later pages as OFFSET pagination would.
   */
  private async fetchRows(
    session: SupabaseSessionSnapshot,
    profileId?: string,
    runId?: string,
  ): Promise<readonly SupabaseAnalysisRunRow[]> {
    const pageSize = runId !== undefined ? 1 : 500
    const maxRows = runId !== undefined ? 1 : 50_000
    const allRows: SupabaseAnalysisRunRow[] = []
    let cursor: { readonly createdAt: string; readonly id: string } | null = null

    while (allRows.length < maxRows) {
      const params = new URLSearchParams({
        select: 'id,owner_id,schema_version,source_profile_id,source_profile_revision,solver_revision,run_json,created_at',
        owner_id: 'eq.' + session.userId,
        order: 'created_at.desc,id.asc',
        limit: String(Math.min(pageSize, maxRows - allRows.length)),
      })
      if (profileId !== undefined) params.set('source_profile_id', 'eq.' + profileId)
      if (runId !== undefined) params.set('id', 'eq.' + runId)
      if (cursor !== null) {
        const createdAt = quotePostgrestLiteral(cursor.createdAt)
        const id = quotePostgrestLiteral(cursor.id)
        params.set(
          'or',
          '(created_at.lt.' + createdAt +
          ',and(created_at.eq.' + createdAt + ',id.gt.' + id + '))',
        )
      }

      const rows = await this.client.request<unknown[]>(
        'analysis_runs',
        params,
        { method: 'GET' },
        session,
      )
      const decoded = rows.map((row) => {
        if (!isAnalysisRunRow(row)) {
          throw new InvalidAnalysisRunRecordError(
            typeof row === 'object' && row !== null && 'id' in row && typeof row.id === 'string'
              ? row.id
              : 'unknown',
            [{ path: '$', message: 'Supabase returned a malformed AnalysisRun row.' }],
          )
        }
        return row
      })

      if (decoded.length === 0) return allRows
      if (cursor !== null && decoded[0].created_at > cursor.createdAt) {
        throw new Error('PostgREST returned an AnalysisRun row before the requested page cursor.')
      }
      if (cursor !== null && decoded[0].created_at === cursor.createdAt &&
        decoded[0].id <= cursor.id) {
        throw new Error('PostgREST returned an AnalysisRun row outside the requested ID cursor.')
      }

      allRows.push(...decoded)
      if (decoded.length < pageSize || runId !== undefined) return allRows

      const last = decoded[decoded.length - 1]
      cursor = { createdAt: last.created_at, id: last.id }
    }

    // If the final page exactly reached the safety limit, probe one row beyond
    // the limit so callers never mistake a truncated history for a complete list.
    const last = allRows[allRows.length - 1]
    if (last) {
      const params = new URLSearchParams({
        select: 'id,created_at',
        owner_id: 'eq.' + session.userId,
        order: 'created_at.desc,id.asc',
        limit: '1',
        or: '(created_at.lt.' + quotePostgrestLiteral(last.created_at) +
          ',and(created_at.eq.' + quotePostgrestLiteral(last.created_at) +
          ',id.gt.' + quotePostgrestLiteral(last.id) + '))',
      })
      if (profileId !== undefined) params.set('source_profile_id', 'eq.' + profileId)
      const probe = await this.client.request<unknown[]>('analysis_runs', params, { method: 'GET' }, session)
      if (probe.length > 0) {
        throw new RangeError('Remote AnalysisRun history exceeded the 50,000-record safety limit.')
      }
    }
    return allRows
  }

  async get(
    id: string,
    sessionOverride?: SupabaseSessionSnapshot,
  ): Promise<StoredAnalysisRun | null> {
    const session = sessionOverride ?? await this.client.getCurrentSession()
    const rows = await this.fetchRows(session, undefined, id)
    return rows.length > 0 ? this.decode(rows[0]) : null
  }

  async list(
    profileId?: string,
    sessionOverride?: SupabaseSessionSnapshot,
  ): Promise<readonly StoredAnalysisRun[]> {
    const session = sessionOverride ?? await this.client.getCurrentSession()
    const rows = await this.fetchRows(session, profileId)
    return rows.map((row) => this.decode(row))
  }

  async delete(
    id: string,
    sessionOverride?: SupabaseSessionSnapshot,
  ): Promise<void> {
    const session = sessionOverride ?? await this.client.getCurrentSession()
    const params = new URLSearchParams({
      select: 'id',
      owner_id: 'eq.' + session.userId,
      id: 'eq.' + id,
    })
    await this.client.request<unknown[]>(
      'analysis_runs',
      params,
      { method: 'DELETE', prefer: 'return=representation' },
      session,
    )
  }
}
