# ADR-0003 — Backend provider and region evaluation for a mainland-China primary user base

**Status:** Evaluation only; no provider or production region selected.  
**Date:** 2026-12-23  
**Scope:** Private Bike Garage, AnalysisRun history and future multi-device synchronization.  
**Network acceptance reference:** Hangzhou, Zhejiang; China Mobile 5G and fixed broadband must both be measured from real client devices.

## Executive conclusion

Do not choose a cloud backend based only on the nearest region shown on a provider's map. The current official region lists for Supabase and Appwrite do not list a mainland-China region. Firebase offers several nearby Firestore database regions, but its own privacy documentation says Firebase Authentication is operated only from US data centers. That makes a Firestore-nearby-region comparison incomplete: sign-in and token lifecycle may traverse a different geography from database CRUD.

**No production decision is made in this ADR.** Supabase remains the first local engineering POC because PostgreSQL JSONB, Auth and RLS fit the current domain model. Appwrite remains the serious alternative. Firebase is technically attractive for managed browser offline persistence, but its US-only Auth service and Firestore's last-write-wins behavior need explicit product-level treatment.

## Provider comparison

| Dimension | Supabase | Appwrite Cloud | Firebase / Cloud Firestore |
|---|---|---|---|
| Current APAC locations in official docs | Singapore general APAC; specific Singapore, Tokyo and Seoul regions | Singapore and Sydney listed as available | Singapore, Hong Kong, Taiwan, Tokyo, Osaka and Seoul Firestore regions |
| Mainland-China primary region | Not listed in current available regions | Not listed in current available regions | No mainland-China Firestore location in the published regional list |
| Auth/data geography | Project Auth, Postgres and Storage deploy in the selected project region | Core Appwrite services deploy in the selected independent region | Firebase Authentication is documented as US-only; Firestore location is separately selected |
| Relational/domain fit | Strong: PostgreSQL, constraints, JSONB, SQL transactions and RLS | Appwrite Cloud now offers native PostgreSQL in supported regions as well as TablesDB/DocumentsDB; compare the exact API/auth path and operational model | Firestore is document-oriented; domain relationships and query/index design differ from current relational schema |
| Offline behavior | No automatic Firestore-style browser offline replication in the current adapter; app-managed IndexedDB/outbox/conflicts required | Official offline guide describes an app-managed local store and push/pull synchronization; conflict policy remains an application decision | Managed local persistence is available on web; writes synchronize when online; multiple writes to the same document resolve last-write-wins |
| Conflict semantics for geometry | Current design: explicit revision CAS and preserve-both conflict state | Must implement and validate a custom policy with the selected data layer | Default same-document last-write-wins is not acceptable as the only conflict policy for suspension coordinates |
| Security model | Postgres grants + RLS; local two-account Auth/PostgREST POC has passed | Appwrite permissions/roles; still requires an equivalent two-account HTTP security POC | Firestore Security Rules; would require a complete rules test matrix and separate Auth/data policy audit |
| Current project evidence | Local PostgreSQL 17 migration, 36 pgTAP assertions and two-user Auth/PostgREST integration pass; storage adapters unit-tested but not wired into UI | Research only | Research only |

## Region facts from provider documentation

### Supabase

The provider's current region page lists Singapore as the general APAC region and specific options including Singapore (ap-southeast-1), Tokyo (ap-northeast-1) and Seoul (ap-northeast-2). The same page states that a project's region cannot be changed in place; moving requires migration to another project. The project region determines the location of the Postgres database, Auth service and Storage objects.

A nearby Tokyo or Singapore database therefore does not prove acceptable end-user connectivity from Hangzhou. Test the actual project hostname, Auth, REST/Data API, Storage (if used), and TLS/DNS from the intended carrier paths before creating a production project.

### Appwrite Cloud

The current official region page lists Frankfurt, New York, Sydney, San Francisco, Singapore and Toronto as available. Bangalore, Amsterdam and London are marked coming soon rather than available. No mainland-China region is listed.

Appwrite's offline documentation does not describe transparent automatic replication that can replace the application's sync design. It describes local storage (for example IndexedDB/RxDB), push/pull synchronization on reconnect and an application-selected conflict policy. The current bike-profile revision and immutable-analysis semantics would still need explicit implementation and testing.

Appwrite's current database offering has also expanded beyond its earlier TablesDB/DocumentsDB-only positioning: a recent official Appwrite announcement says native PostgreSQL and MySQL are available across its six Cloud regions. This makes a current PostgreSQL-based Appwrite comparison necessary; do not dismiss Appwrite based on older architecture notes.

### Firebase / Firestore

The published Firestore regional list includes Hong Kong (asia-east2), Taiwan (asia-east1), Singapore (asia-southeast1), Tokyo (asia-northeast1), Osaka (asia-northeast2) and Seoul (asia-northeast3). No mainland-China region appears in that list.

Firebase's own privacy page states that Firebase Authentication runs only from US data centers. Database-region proximity therefore does not establish that the complete login/session/CRUD flow is geographically close to a mainland user.

Firestore web offline persistence is a meaningful capability: local persistence can be configured with persistent IndexedDB cache, and changes synchronize when connectivity returns. The official documentation states that multiple writes to the same document resolve last-write-wins. For this product, that behavior cannot be accepted as the only resolution for competing edits to pivot coordinates, suspension configurations or provenance. Account-switch cleanup also needs explicit design because the web persistence cache is not automatically cleared between sessions.

## Product-specific implications

1. **Authentication latency is part of database latency.** Benchmark sign-up, sign-in, token refresh and session restoration separately from profile reads/writes. Firebase's US-only Auth service makes a Firestore-only ping test insufficient.
2. **Geometry conflicts require more than last-write-wins.** A stale client must not silently overwrite newer pivot coordinates. Keep explicit base revision, preserve both versions and require a deliberate resolution.
3. **AnalysisRun remains immutable.** It is a create-only snapshot with source revision, solver commit SHA and result payload; it should not be modelled as a mutable collaborative document.
4. **Local-first remains the safest architecture across providers.** Keep IndexedDB as a validated working copy and design an account-partitioned outbox. The provider should be replaceable behind repository interfaces.
5. **A region name is not a reachability result.** DNS resolution, TLS handshake, request success, tail latency and failure rate need real client-side measurements under normal and restricted network conditions.
6. **Data residency is a separate decision.** Selecting Singapore, Tokyo or Hong Kong means data is not stored in mainland China. That must be reviewed separately from latency and from any legal obligations applicable to the project and its users.

## Required benchmark matrix

Run the following from the same client device and carrier path. Use at least 30 sequential samples per operation and report median, p95, error rate and timeout count.

| Scenario | Measurements |
|---|---|
| DNS | Resolver time and resolution success for the actual project hostname |
| TLS | TCP connect plus TLS handshake time, certificate validity and timeout/error count |
| Auth | Login, session restore and access-token refresh |
| Bike Profile | List 20 records, read one record, create, revision-CAS update, stale-CAS rejection and delete |
| AnalysisRun | Create immutable snapshot, list history page, fetch one snapshot and delete |
| Payload sizes | Typical profile, largest realistic profile and representative AnalysisRun JSON |
| Reconnection | Disconnect, create local edits, reconnect, push/pull, conflict handling and resume |
| Network diversity | China Mobile 5G, home/fixed broadband and a second carrier when available |

Use the real Auth and Data API path. A generic ping, CDN response or provider status page is not a substitute for application CRUD.

## Decision gate

A hosted project may be provisioned for evaluation only after:

- selecting a provider/region candidate from the official lists;
- recording data location and exit/migration options;
- obtaining a disposable test project with no real user data;
- running the same benchmark and two-account security matrix on each finalist;
- confirming backup/export/delete and recovery behavior;
- documenting actual monthly base cost and variable usage assumptions.

Production selection requires measured network reliability and p95 latency on target networks, no cross-account access, conflict-safe sync, full export and tested recovery. If no managed provider meets the requirements, evaluate self-hosted PostgreSQL/Appwrite on a suitable provider as a separate operational/security project; do not assume self-hosting solves mainland reachability or compliance automatically.

## Official references checked 2026-12-23

- [Supabase available regions](https://supabase.com/docs/guides/platform/regions) — current APAC regions and region immutability.
- [Supabase regions overview](https://supabase.com/regions) — current region list.
- [Appwrite regions](https://appwrite.io/docs/products/network/regions) — current Appwrite Cloud region list.
- [Appwrite offline sync](https://appwrite.io/docs/products/databases/tablesdb/offline) — local-store, push/pull and application-managed conflict-resolution model.
- [Appwrite native PostgreSQL in all Cloud regions](https://appwrite.io/blog/post/native-databases-all-appwrite-cloud-regions) — current database offering beyond the older TablesDB comparison.
- [Firestore locations](https://firebase.google.com/docs/firestore/locations) — current regional/multi-region location list.
- [Firebase privacy and security](https://firebase.google.com/support/privacy) — Firebase Authentication operates only from US data centers.
- [Firestore web offline persistence](https://firebase.google.com/docs/firestore/manage-data/enable-offline) — web IndexedDB persistence and synchronization behavior.
