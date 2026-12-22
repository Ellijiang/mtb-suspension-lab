import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

const apiUrl = process.env.API_URL
const publishableKey = process.env.PUBLISHABLE_KEY
const adminApiKey = process.env.ADMIN_API_KEY
const adminJwt = process.env.ADMIN_JWT

const ownerAId = randomUUID()
const ownerBId = randomUUID()
const password = 'Garage-poc-Password-2026!'
const profileAId = 'api-bike-a-' + randomUUID()
const profileBId = 'api-bike-b-' + randomUUID()
const runAId = 'api-run-a-' + randomUUID()
const runBId = 'api-run-b-' + randomUUID()
const solverSha = 'a'.repeat(40)

function requireEnvironment() {
  assert.ok(apiUrl, 'API_URL must be exported by supabase status')
  assert.ok(publishableKey, 'PUBLISHABLE_KEY must be exported by supabase status')
  assert.ok(adminApiKey, 'ADMIN_API_KEY must be exported by supabase status')
  assert.ok(adminJwt, 'ADMIN_JWT must be exported by supabase status (SERVICE_ROLE_KEY)')
}

async function request(path, {
  method = 'GET',
  key = publishableKey,
  accessToken,
  body,
  prefer,
} = {}) {
  const headers = { apikey: key }
  if (accessToken) headers.Authorization = 'Bearer ' + accessToken
  if (body !== undefined) headers['Content-Type'] = 'application/json'
  if (prefer) headers.Prefer = prefer

  const response = await fetch(new URL(path, apiUrl), {
    method,
    headers,
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  })
  const text = await response.text()
  let data = null
  if (text) {
    try {
      data = JSON.parse(text)
    } catch {
      data = text
    }
  }
  return { response, data, text }
}

async function createAdminUser(id, label) {
  const result = await request('/auth/v1/admin/users', {
    method: 'POST',
    key: adminApiKey,
    accessToken: adminJwt,
    body: {
      id,
      email: label + '-' + id + '@garage-poc.test',
      password,
      email_confirm: true,
    },
  })
  assert.equal(result.response.ok, true, 'Admin user creation failed: ' + result.text)
  return result.data
}

async function deleteAdminUser(id) {
  const result = await request('/auth/v1/admin/users/' + id, {
    method: 'DELETE',
    key: adminApiKey,
    accessToken: adminJwt,
  })
  assert.equal(result.response.ok, true, 'Admin user cleanup failed: ' + result.text)
}

async function signIn(email) {
  const result = await request('/auth/v1/token?grant_type=password', {
    method: 'POST',
    body: { email, password },
  })
  assert.equal(result.response.ok, true, 'User sign-in failed: ' + result.text)
  assert.ok(result.data?.access_token, 'Auth response did not contain a JWT access token')
  return result.data.access_token
}

function makeBikeProfile(id, name) {
  const now = new Date().toISOString()
  return {
    documentType: 'mtb-suspension-lab/bike-profile',
    schemaVersion: 1,
    id,
    name,
    recordKind: 'custom-build',
    identity: {},
    createdAt: now,
    updatedAt: now,
    coordinateSystems: [],
    frameSizes: [],
    suspensionModels: [],
    configurations: [],
    geometryObservations: [],
  }
}

function makeAnalysisRun(id, profileId, profileRevision, revision) {
  return {
    documentType: 'mtb-suspension-lab/analysis-run',
    schemaVersion: 1,
    id,
    name: id,
    createdAt: new Date().toISOString(),
    source: {
      profileId,
      profileRevision,
      profileName: profileId ? 'Source bike' : 'Detached study',
    },
    inputSnapshot: {},
    solver: {
      adapterId: 'single-pivot-v1',
      solverRevision: revision,
    },
    metricDefinitions: [],
    result: {
      mechanism: 'single-pivot',
      solverResult: {},
    },
  }
}

test('local Auth + PostgREST enforces two-account private garage isolation', {
  timeout: 90_000,
}, async () => {
  requireEnvironment()

  let userAExists = false
  let userBExists = false

  try {
    await createAdminUser(ownerAId, 'owner-a')
    userAExists = true
    await createAdminUser(ownerBId, 'owner-b')
    userBExists = true

    const emailA = 'owner-a-' + ownerAId + '@garage-poc.test'
    const emailB = 'owner-b-' + ownerBId + '@garage-poc.test'
    const [tokenA, tokenB] = await Promise.all([signIn(emailA), signIn(emailB)])

    // Both accounts create their own bike through the public Data API.
    const [insertA, insertB] = await Promise.all([
      request('/rest/v1/bike_profiles', {
        method: 'POST',
        accessToken: tokenA,
        prefer: 'return=representation',
        body: {
          owner_id: ownerAId,
          id: profileAId,
          display_name: 'Account A Bike',
          profile_json: makeBikeProfile(profileAId, 'Account A Bike'),
        },
      }),
      request('/rest/v1/bike_profiles', {
        method: 'POST',
        accessToken: tokenB,
        prefer: 'return=representation',
        body: {
          owner_id: ownerBId,
          id: profileBId,
          display_name: 'Account B Bike',
          profile_json: makeBikeProfile(profileBId, 'Account B Bike'),
        },
      }),
    ])
    assert.equal(insertA.response.ok, true, 'Account A profile insert: ' + insertA.text)
    assert.equal(insertB.response.ok, true, 'Account B profile insert: ' + insertB.text)
    assert.equal(insertA.data[0].revision, 1)
    assert.equal(insertB.data[0].revision, 1)

    // Compare-and-swap profile update: current revision succeeds, stale revision is a no-op.
    const updatedProfile = makeBikeProfile(profileAId, 'Account A Bike Updated')
    const updateA = await request(
      '/rest/v1/bike_profiles?owner_id=eq.' + ownerAId +
        '&id=eq.' + profileAId + '&revision=eq.1',
      {
        method: 'PATCH',
        accessToken: tokenA,
        prefer: 'return=representation',
        body: {
          display_name: 'Account A Bike Updated',
          profile_json: updatedProfile,
        },
      },
    )
    assert.equal(updateA.response.ok, true, 'Own-profile update failed: ' + updateA.text)
    assert.equal(updateA.data.length, 1)
    assert.equal(updateA.data[0].revision, 2)

    const staleUpdate = await request(
      '/rest/v1/bike_profiles?owner_id=eq.' + ownerAId +
        '&id=eq.' + profileAId + '&revision=eq.1',
      {
        method: 'PATCH',
        accessToken: tokenA,
        prefer: 'return=representation',
        body: { display_name: 'Stale overwrite' },
      },
    )
    assert.equal(staleUpdate.response.ok, true)
    assert.deepEqual(staleUpdate.data, [], 'Stale compare-and-swap must update no rows')

    // Each signed-in user sees only their own bike.
    const [readA, readB] = await Promise.all([
      request('/rest/v1/bike_profiles?select=id,owner_id&order=id.asc', { accessToken: tokenA }),
      request('/rest/v1/bike_profiles?select=id,owner_id&order=id.asc', { accessToken: tokenB }),
    ])
    assert.equal(readA.response.ok, true)
    assert.equal(readB.response.ok, true)
    assert.deepEqual(readA.data.map((row) => row.id), [profileAId])
    assert.deepEqual(readB.data.map((row) => row.id), [profileBId])

    const crossProfileUpdate = await request(
      '/rest/v1/bike_profiles?owner_id=eq.' + ownerAId +
        '&id=eq.' + profileAId,
      {
        method: 'PATCH',
        accessToken: tokenB,
        prefer: 'return=representation',
        body: { display_name: 'Account B takeover' },
      },
    )
    assert.equal(crossProfileUpdate.response.ok, true)
    assert.deepEqual(crossProfileUpdate.data, [], 'Another account must update no rows')

    // Changing owner_id cannot transfer a row or create one for another user.
    const spoofId = 'spoof-' + randomUUID()
    const spoofInsert = await request('/rest/v1/bike_profiles', {
      method: 'POST',
      accessToken: tokenA,
      body: {
        owner_id: ownerBId,
        id: spoofId,
        display_name: 'Spoofed owner',
        profile_json: makeBikeProfile(spoofId, 'Spoofed owner'),
      },
    })
    assert.equal(spoofInsert.response.ok, false, 'Owner spoof insert must be denied')

    const crossRead = await request(
      '/rest/v1/bike_profiles?select=id&owner_id=eq.' + ownerBId,
      { accessToken: tokenA },
    )
    assert.equal(crossRead.response.ok, true)
    assert.deepEqual(crossRead.data, [])

    const crossDelete = await request(
      '/rest/v1/bike_profiles?owner_id=eq.' + ownerBId + '&id=eq.' + profileBId,
      {
        method: 'DELETE',
        accessToken: tokenA,
        prefer: 'return=representation',
      },
    )
    assert.equal(crossDelete.response.ok, true)
    assert.deepEqual(crossDelete.data, [])

    // Anonymous requests are denied even when the public key is known.
    const anonymousRead = await request('/rest/v1/bike_profiles?select=id', {
      accessToken: undefined,
    })
    assert.equal(anonymousRead.response.ok, false, 'Anonymous profile access must be denied')

    // Account A can save an analysis for its own source bike.
    const insertRunA = await request('/rest/v1/analysis_runs', {
      method: 'POST',
      accessToken: tokenA,
      prefer: 'return=representation',
      body: {
        owner_id: ownerAId,
        id: runAId,
        source_profile_id: profileAId,
        source_profile_revision: 2,
        solver_revision: solverSha,
        run_json: makeAnalysisRun(runAId, profileAId, 2, solverSha),
      },
    })
    assert.equal(insertRunA.response.ok, true, 'Own AnalysisRun insert failed: ' + insertRunA.text)

    const insertRunB = await request('/rest/v1/analysis_runs', {
      method: 'POST',
      accessToken: tokenB,
      prefer: 'return=representation',
      body: {
        owner_id: ownerBId,
        id: runBId,
        source_profile_id: profileBId,
        source_profile_revision: 1,
        solver_revision: 'c'.repeat(40),
        run_json: makeAnalysisRun(runBId, profileBId, 1, 'c'.repeat(40)),
      },
    })
    assert.equal(insertRunB.response.ok, true, 'Account B own AnalysisRun insert failed: ' + insertRunB.text)

    // The same account cannot attach a new analysis to a bike owned by B.
    const crossSourceId = 'cross-source-' + randomUUID()
    const crossSourceSha = 'b'.repeat(40)
    const crossSource = await request('/rest/v1/analysis_runs', {
      method: 'POST',
      accessToken: tokenA,
      body: {
        owner_id: ownerAId,
        id: crossSourceId,
        source_profile_id: profileBId,
        source_profile_revision: 1,
        solver_revision: crossSourceSha,
        run_json: makeAnalysisRun(crossSourceId, profileBId, 1, crossSourceSha),
      },
    })
    assert.equal(crossSource.response.ok, false, 'Cross-owner source profile must be denied')

    // AnalysisRun is create-only, including for its owner.
    const updateRun = await request(
      '/rest/v1/analysis_runs?owner_id=eq.' + ownerAId + '&id=eq.' + runAId,
      {
        method: 'PATCH',
        accessToken: tokenA,
        body: { id: 'mutated-run' },
      },
    )
    assert.equal(updateRun.response.ok, false, 'AnalysisRun UPDATE must be denied')

    const readRunB = await request(
      '/rest/v1/analysis_runs?select=id&owner_id=eq.' + ownerAId,
      { accessToken: tokenB },
    )
    assert.equal(readRunB.response.ok, true)
    assert.deepEqual(readRunB.data, [])

    // The snapshot survives source-bike deletion.
    const deleteSource = await request(
      '/rest/v1/bike_profiles?owner_id=eq.' + ownerAId + '&id=eq.' + profileAId,
      {
        method: 'DELETE',
        accessToken: tokenA,
      },
    )
    assert.equal(deleteSource.response.ok, true)

    const survivingRun = await request(
      '/rest/v1/analysis_runs?select=id&owner_id=eq.' + ownerAId + '&id=eq.' + runAId,
      { accessToken: tokenA },
    )
    assert.equal(survivingRun.response.ok, true)
    assert.deepEqual(survivingRun.data.map((row) => row.id), [runAId])

    const deleteRunA = await request(
      '/rest/v1/analysis_runs?owner_id=eq.' + ownerAId + '&id=eq.' + runAId,
      { method: 'DELETE', accessToken: tokenA },
    )
    assert.equal(deleteRunA.response.ok, true)

    const userBReadsOwnRun = await request(
      '/rest/v1/analysis_runs?select=id&owner_id=eq.' + ownerBId,
      { accessToken: tokenB },
    )
    assert.equal(userBReadsOwnRun.response.ok, true)
    assert.deepEqual(userBReadsOwnRun.data.map((row) => row.id), [runBId])
  } finally {
    // Delete the test accounts with the local-only secret key. This cascades
    // their private rows and does not create persistent POC data.
    if (userAExists) await deleteAdminUser(ownerAId)
    if (userBExists) await deleteAdminUser(ownerBId)
  }
});
