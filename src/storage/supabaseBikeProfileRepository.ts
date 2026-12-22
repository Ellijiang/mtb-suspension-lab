import {
  validateBikeProfile,
  type BikeProfileDocument,
} from '../domain/bikeProfile'
import {
  BikeProfileRevisionConflictError,
  InvalidBikeProfileRecordError,
} from './bikeProfileRepository'
import type {
  BikeProfileRepository,
  StoredBikeProfile,
} from './bikeProfileRepository'
import {
  SupabaseRestClient,
  SupabaseRestError,
} from './supabaseRestClient'
import type { SupabaseSessionSnapshot } from './supabaseRestClient'

interface SupabaseBikeProfileRow {
  readonly id: string
  readonly owner_id: string
  readonly display_name: string
  readonly schema_version: number
  readonly revision: number
  readonly profile_json: unknown
  readonly updated_at: string
}

function isProfileRow(value: unknown): value is SupabaseBikeProfileRow {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false
  const row = value as Record<string, unknown>
  return typeof row.id === 'string' &&
    typeof row.owner_id === 'string' &&
    typeof row.display_name === 'string' &&
    typeof row.schema_version === 'number' &&
    Number.isInteger(row.revision) &&
    typeof row.revision === 'number' &&
    row.revision > 0 &&
    typeof row.updated_at === 'string' &&
    Number.isFinite(Date.parse(row.updated_at))
}

export class SupabaseBikeProfileRepository implements BikeProfileRepository {
  constructor(private readonly client: SupabaseRestClient) {}

  private decode(row: unknown): StoredBikeProfile {
    if (!isProfileRow(row)) {
      throw new InvalidBikeProfileRecordError('unknown', [
        { path: '$', message: 'Supabase returned an invalid Bike Profile row.' },
      ])
    }

    const validation = validateBikeProfile(row.profile_json)
    if (!validation.valid || (row.profile_json as Record<string, unknown>).id !== row.id ||
      (row.profile_json as Record<string, unknown>).name !== row.display_name ||
      row.schema_version !== 1) {
      throw new InvalidBikeProfileRecordError(row.id, validation.issues.length > 0
        ? validation.issues
        : [{ path: '$', message: 'Relational columns do not match the Bike Profile JSON document.' }])
    }

    return {
      profile: row.profile_json as BikeProfileDocument,
      revision: row.revision,
      savedAt: row.updated_at,
    }
  }

  private async findRow(
    session: SupabaseSessionSnapshot,
    id: string,
  ): Promise<SupabaseBikeProfileRow | null> {
    const params = new URLSearchParams({
      select: 'id,owner_id,display_name,schema_version,revision,profile_json,updated_at',
      owner_id: 'eq.' + session.userId,
      id: 'eq.' + id,
      limit: '1',
    })
    const rows = await this.client.request<unknown[]>(
      'bike_profiles',
      params,
      { method: 'GET' },
      session,
    )
    const row = rows[0]
    return row === undefined ? null : isProfileRow(row) ? row : (() => {
      throw new InvalidBikeProfileRecordError(id, [
        { path: '$', message: 'Supabase returned a malformed Bike Profile row.' },
      ])
    })()
  }

  async save(
    profile: BikeProfileDocument,
    expectedRevision: number | null,
    sessionOverride?: SupabaseSessionSnapshot,
  ): Promise<StoredBikeProfile> {
    const validation = validateBikeProfile(profile)
    if (!validation.valid) {
      throw new InvalidBikeProfileRecordError(profile.id || 'unknown', validation.issues)
    }
    if (expectedRevision !== null &&
      (!Number.isInteger(expectedRevision) || expectedRevision < 1)) {
      throw new RangeError('Expected revision must be null or a positive integer.')
    }

    const session = sessionOverride ?? await this.client.getCurrentSession()
    const commonParams = new URLSearchParams({
      select: 'id,owner_id,display_name,schema_version,revision,profile_json,updated_at',
      owner_id: 'eq.' + session.userId,
      id: 'eq.' + profile.id,
    })

    if (expectedRevision === null) {
      try {
        const rows = await this.client.request<unknown[]>(
          'bike_profiles',
          commonParams,
          {
            method: 'POST',
            prefer: 'return=representation',
            body: {
              owner_id: session.userId,
              id: profile.id,
              display_name: profile.name,
              schema_version: profile.schemaVersion,
              profile_json: profile,
            },
          },
          session,
        )
        if (rows.length !== 1) {
          throw new Error('Supabase did not return the created Bike Profile row.')
        }
        return this.decode(rows[0])
      } catch (error) {
        if (error instanceof SupabaseRestError && error.status === 409) {
          const current = await this.findRow(session, profile.id)
          throw new BikeProfileRevisionConflictError(profile.id, null, current?.revision ?? null)
        }
        throw error
      }
    }

    const updateParams = new URLSearchParams(commonParams)
    updateParams.set('revision', 'eq.' + expectedRevision)
    const rows = await this.client.request<unknown[]>(
      'bike_profiles',
      updateParams,
      {
        method: 'PATCH',
        prefer: 'return=representation',
        body: {
          display_name: profile.name,
          schema_version: profile.schemaVersion,
          profile_json: profile,
        },
      },
      session,
    )

    if (rows.length !== 1) {
      const current = await this.findRow(session, profile.id)
      throw new BikeProfileRevisionConflictError(
        profile.id,
        expectedRevision,
        current?.revision ?? null,
      )
    }

    const stored = this.decode(rows[0])
    if (stored.revision !== expectedRevision + 1) {
      throw new Error(
        'Supabase Bike Profile revision trigger returned an unexpected revision.',
      )
    }
    return stored
  }

  async get(id: string, sessionOverride?: SupabaseSessionSnapshot): Promise<StoredBikeProfile | null> {
    const session = sessionOverride ?? await this.client.getCurrentSession()
    const row = await this.findRow(session, id)
    return row ? this.decode(row) : null
  }

  async list(sessionOverride?: SupabaseSessionSnapshot): Promise<readonly StoredBikeProfile[]> {
    const session = sessionOverride ?? await this.client.getCurrentSession()
    const pageSize = 500
    const maxRows = 50_000
    const records: StoredBikeProfile[] = []
    for (let offset = 0; offset < maxRows; offset += pageSize) {
      const params = new URLSearchParams({
        select: 'id,owner_id,display_name,schema_version,revision,profile_json,updated_at',
        owner_id: 'eq.' + session.userId,
        order: 'updated_at.desc,id.asc',
        limit: String(pageSize),
        offset: String(offset),
      })
      const rows = await this.client.request<unknown[]>(
        'bike_profiles',
        params,
        { method: 'GET' },
        session,
      )
      records.push(...rows.map((row) => this.decode(row)))
      if (rows.length < pageSize) return records
    }
    throw new RangeError('Remote Bike Profile snapshot exceeded the 50,000-record safety limit.')
  }

  async delete(
    id: string,
    expectedRevision: number,
    sessionOverride?: SupabaseSessionSnapshot,
  ): Promise<void> {
    if (!Number.isInteger(expectedRevision) || expectedRevision < 1) {
      throw new RangeError('Expected revision must be a positive integer.')
    }

    const session = sessionOverride ?? await this.client.getCurrentSession()
    const params = new URLSearchParams({
      select: 'id',
      owner_id: 'eq.' + session.userId,
      id: 'eq.' + id,
      revision: 'eq.' + expectedRevision,
    })
    const rows = await this.client.request<unknown[]>(
      'bike_profiles',
      params,
      {
        method: 'DELETE',
        prefer: 'return=representation',
      },
      session,
    )
    if (rows.length === 0) {
      const current = await this.findRow(session, id)
      throw new BikeProfileRevisionConflictError(
        id,
        expectedRevision,
        current?.revision ?? null,
      )
    }
  }
}
