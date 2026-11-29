# Management REST API v1 (contract)

**Served by**: the Management Service, over HTTP on port 8021 for both UI and API (FR-027).
**Base path**: `/api/v1`.
**Clients**: the web UI, and scripts that use API tokens (research R4).

The machine-readable OpenAPI 3.1 document is generated from the implementation at
`/api/v1/openapi.json` and must stay consistent with this contract.

## UI design revision

The 2026-10-13 redesign reuses this API. Its navigation, component, available-source, and outage
contract is [management-ui.md](./management-ui.md). That document explicitly distinguishes current
implemented routes/data from future routes in this full feature contract. In particular, the
current audit implementation supports actor/action filters, not the planned `since` filter.
No new backend endpoint or persistence contract is introduced by the visual redesign.

## Conventions

- **Authentication**: either a session cookie `fd_http_session` with the header `X-CSRF-Token` on
  mutations, or `Authorization: Bearer fdt_<id>_<secret>` (FR-021). Requests without valid
  credentials get `401`. A Read-only token on any mutating route gets `403`. Both are audited.
- **Before setup**: until setup is complete, every API route except `/setup/*`, `/auth/sign-in`, and `/health` returns
  `423 Locked` (FR-020). Every `/setup/*` route requires the setup code, except the
  `/setup/restore/local` routes, which require the recovery key instead (FR-106).
- **Errors**: `application/problem+json`. Validation errors include
  `errors: [{code, field, message, conflicting}]`, mirroring the Core `ValidationIssue`.
- **Concurrency**: resource responses carry `generation`. Updates send `If-Match: <generation>`,
  and a mismatch returns `409`.
- **Disk full**: a change that can't be committed because the system disk is out of space
  returns `507` with code `storage.disk_full`, and nothing is committed (SC-013).
- **Long-running work**: returns `202 Accepted` with `{operationId}`. Progress is available from
  `/operations/{id}` and SignalR.
- **Pagination**: `?pageSize=&pageToken=`. Responses include `nextPageToken`. There are no hard
  caps (research R20).
- **Secrets**: request fields named `*Secret`, `password`, or `credentials` are write-only.
  Responses contain only `maskedHint`.

Core-dependent changes are refused with `503` and `code: core.unreachable` or
`core.interface_mismatch` when the Core stream is lost or its major version is incompatible.
Authentication and the root console recovery routes remain available. `/system/status` retains
cached subsystem information and reports the Core connection state during an outage.

The SignalR hub uses session cookies or a Bearer header (no credential in the URL). Its methods
are read scope, including POST negotiation; browser connections require the same origin. Revoked
or expired credentials close an existing connection. Messages are `event` (with `seq`, type,
subject and redacted payload), `core-health`, `sync`, and `session-expired`. `sync` asks a reconnected
browser to reload its views; Core replay uses the durable Management cursor. Idle event delivery
never renews an administrator session.

## Scope legend

| Scope | Meaning |
|---|---|
| R | Read-only token, Full token, or session |
| F | Full token or session |
| S | Session only. Tokens are refused (FR-021) |
| P | Public before setup only |

## Endpoints

### Setup, sessions, administrators, tokens

| Method and path | Scope | Purpose | FR |
|---|---|---|---|
| `GET /health` | public | Liveness, with no details | — |
| `POST /setup/verify-code` `{code}` | P | Validates the one-time setup code. Throttled | FR-020 |
| `POST /setup/complete` `{code, applianceName, adminUsername, adminPassword, adminPasswordConfirmation}` | P | Creates the first administrator, signs them in (sets `fd_http_session`), and generates the recovery key | FR-020, FR-033 |
| `POST /setup/recovery-key/confirm` `{keyId}` | S | Acknowledges the recovery-key download and finishes setup. The request identifies the current recovery key | FR-033 |
| `POST /setup/restore/...` | P | Restore Appliance entry, the alternative to setup (see Recovery) | FR-041 |
| `GET /auth/me` | S | Current administrator identity | FR-023 |
| `POST /auth/sign-in` `{username, password}` | public | Creates a session. Locks the account for 15 minutes after 5 failures | FR-024 |
| `POST /auth/sign-out` / `POST /auth/sign-out-all` | S | | FR-023 |
| `GET/POST /admins` `{username, password, passwordConfirmation}`, `PATCH/DELETE /admins/{id}` | S | Patch accepts username and/or enabled; last enabled administrator protected | FR-025 |
| `POST /admins/{id}/password` `{currentPassword, password, passwordConfirmation}` | S | Change own password | FR-022 |
| `GET /tokens` | S | List tokens with name, scope, expiry, last use, and revoked state | FR-021 |
| `POST /tokens` `{name, scope: ReadOnly\|Full, expiresAt?}` | S | Returns `{token}` once | FR-021 |
| `DELETE /tokens/{id}` | S | Revokes immediately | FR-021 |

### System, events, alerts, logs, audit

| Method and path | Scope | Purpose | FR |
|---|---|---|---|
| `GET /system/status` | R | Health of services and subsystems, snapshot age, notices | FR-019, FR-040, FR-097 |
| `GET /system/core-health` | R | Core reachability, interface compatibility, and whether changes are allowed | FR-011, FR-019 |
| `GET /system/network` / `PUT /system/network` `{listenAddresses[], confirmDisconnect?}` | R / S | Restrict which local IP addresses serve the UI; reload after response. `::` is all interfaces; missing saved interfaces never broaden access, and the console socket stays available | FR-027 |
| SignalR hub `/hubs/events` | R | Live events, relayed from the Core stream with resume by `seq` | FR-019 |
| `GET /alerts?state=&minSeverity=` | R | Alert list | FR-096 |
| `POST /alerts/{id}/ack` | F | Acknowledge an alert | FR-096 |
| `GET /logs?source=&minSeverity=&since=&until=&q=` | R | Unified logs, newest first | FR-057 |
| `GET /audit?actor=&action=&since=` | R | Audit history | FR-059 |
| `POST /diagnostics/bundle` | F | Streams a redacted `tar.zst` | FR-060 |
| `GET /operations`, `GET /operations/{id}` | R | Journaled operations; list accepts `activeOnly`, `pageSize`, and `pageToken` | FR-015 |
| `POST /operations/reconcile` | F | Journaled re-adoption of existing desired runtimes; returns `202 {operationId}` | FR-013, FR-015 |

### Local storage

| Method and path | Scope | Purpose | FR |
|---|---|---|---|
| `GET /disks` | R | Physical disks with health and pool membership | FR-061 |
| `GET /pools`, `GET /pools/{id}` | R | Pools with health, capacity, and folders | FR-061 |
| `POST /pools` `{name, diskSerials[], typedConfirmation}` | F | Create from blank disks. Returns `202` | FR-062 |
| `POST /pools/adopt` `{name, diskSerial}` | F | Adopt an existing filesystem without erasing it. `202` | FR-062 |
| `POST /pools/{id}/disks` `{diskSerial, typedConfirmation}` | F | Grow a pool. `202` | FR-062 |
| `POST /pools/{id}/recreate` `{diskSerials[], typedConfirmation}` | F | Recreate a failed pool with the same identity. `202` | FR-064 |
| `GET /pools/system` | R | System Pool: limits, effective capacity, limiting factor, usage, writable state, availability | FR-098, FR-099 |
| `PUT /pools/system/limits` `{maxUsagePercent, reservedFreeGb, acknowledgedInterruption?}` + `If-Match` | S | Change limits. `202`. `422` with `system_pool.below_usage` when below current usage, or `system_pool.interruption_unacknowledged` when shrinking without acknowledgement | FR-099, FR-101 |

`typedConfirmation` must equal `ERASE <serial> <serial> ...`, listing the target disks in order.

For the System Pool, every other pool mutation (`DELETE`, rename, `/disks`, `/recreate`, `/adopt`)
returns `422` with code `system_pool.immutable` (FR-101).

### Managed folders and shares

| Method and path | Scope | Purpose | FR |
|---|---|---|---|
| `POST /folders/validate` | F | Dry-run of the six-section flow. Returns issues and warnings | FR-065..FR-072 |
| `GET /folders`, `GET /folders/{id}` | R | Folder list: name, path, mode, access, protection state, and importance for Hybrid Backup | FR-079 |
| `POST /folders` | F | Create (body below) | FR-065..FR-077 |
| `PATCH /folders/{id}` | F | Edit through the same sections and validation. Changes to the local reference path are refused | FR-065, FR-072 |
| `DELETE /folders/{id}` | F | Refused while exports, containers, or extension data bindings depend on it | FR-109 |
| `GET/POST /share-users`, `PATCH/DELETE /share-users/{id}` | R / F | Share users. They can't use the UI | — |
| `GET/PUT /folders/{id}/exports/{smb\|nfs\|webdav}` | R / F | Export rules | FR-082 |

The Management API generates `identity.fileDockPath` from `identity.name` for create, edit, and
validation. The UI shows this path read-only; a submitted custom path does not override it.
Names are lowercased, characters outside ASCII letters, digits, `_` and `-` become `-`, and leading
and trailing hyphens are removed before prefixing `/storage/`. Existing path validation still applies.

Create-folder request body:

```json
{
  "identity": { "name": "Movies", "fileDockPath": "/storage/movies" },
  "storageMode": "LocalOnly",
  "reference": { "poolId": "0192…", "relativePath": "/movies" },
  "dataImportance": null,
  "access": ["Smb", "Nfs", "Docker"],
  "advanced": {}
}
```

`dataImportance` is required when `storageMode` is `HybridBackup`, and must be `null` otherwise
(FR-075). Modes whose capability has no provider return `422`, with code `mode.capability_missing`
naming the capability (FR-067).

More reference-path rules:

- `relativePath` must be a directory below the pool root. `/` and anything under `/.filedock`
  return `422` with `reference.pool_root_reserved` (FR-061).
- A folder in the System Pool returns the warning `system_pool.shared_with_os` from `validate`
  (FR-102).
- While the System Pool is Unavailable, a folder there returns `422` with
  `system_pool.unavailable` (FR-101).

### Cloud connections, containers, extensions, notifications

| Method and path | Scope | Purpose | FR |
|---|---|---|---|
| `GET/POST /connections`, `PATCH/DELETE /connections/{id}` | R / F | Each connection has a `providerFamily`. S3-compatible connections take the connector-neutral definition (`endpoint`, `region`, `addressingStyle`, `bucket`, `accessKey`, `secretKey`, `storageClass`, `serverSideEncryption`, `bandwidthLimit`). Only static keys are accepted, so `sessionToken` or `roleArn` get `422 connection.credential_type_unsupported`. Other families take the owning connector's schema. A family no enabled connector serves gets `422 connection.family_unserved`. Listings show `routeOverrides` and the effective connector per use. Removal is refused while the connection is in use | FR-083, FR-114, FR-115 |
| `POST /connections/{id}/test` | F | Runs the routed connector's probe. Returns `connectorId`, the checks (list, write, read, verify, conditional create and replace, delete, clock skew), `providerChecksums`, and `clockSkewMs` | FR-083, FR-117 |
| `GET /connectors` | R | Cloud connectors (built-in and third-party), with enabled flag, state, families and capabilities, conditional-write support, and the routes that target each one | FR-112, FR-113 |
| `PATCH /connectors/{id}` `{enabled}` | F | Enable or disable. `409 connector.in_use` lists the routes while any route targets it. Built-ins can't be removed | FR-121 |
| `GET /connector-routes` | R | Family defaults and per-connection overrides, plus `generation` | FR-115 |
| `POST /connector-routes/preview` `{changes[], expectedGeneration}` | F | Impact: affected connections, folders, and owned locations (with resulting claim safety), lost features, credential recipients, mounts that restart, and the acknowledgements required. Nothing changes | FR-118, FR-119, FR-123 |
| `PUT /connector-routes` `{changes[], expectedGeneration, acknowledgedBasicClaimSafety?, acknowledgedThirdPartyOwnedStorage?}` | F | Apply. Each change sets a family default (`{family, use}`) or a connection override (`{family, use, connectionId}`). A null target removes an override. Errors: `409 route.generation_mismatch`, `422 route.ack_required` (names the missing acknowledgement), `422 route.connector_incapable`, `422 route.connector_disabled`, `422 route.use_not_allowed` (FR-088). Audited, including each acknowledgement | FR-115, FR-118, FR-119, FR-123 |
| `POST /connections/oauth/start` → `{authUrl, flowId}`; `POST /connections/oauth/finish` `{flowId, redirectUrl}` | F | Browser authorization with the paste-back flow (research R13) | FR-083 |
| `GET/POST /apps`, `PATCH/DELETE /apps/{id}`, `POST /apps/{id}/{start\|stop\|update}` | R / F | Compose applications. The response includes binding warnings | FR-085..FR-087 |
| `GET /extensions/folders` | R | Existing managed-folder candidates for extension data bindings; suggests Hybrid Backup and reports unprotected policies | FR-109 |
| `GET /subsystems` | R | Subsystems, capabilities, state, and default providers | FR-050 |
| `PUT /capabilities/{capability}/default` `{subsystemId}` | F | Choose the default provider | FR-051 |
| `POST /extensions/inspect` (multipart `.fdext`) | F | Validate the package. Returns requested permissions, signature state, and declared data paths, each with a suggested Hybrid Backup folder | FR-052, FR-109 |
| `POST /extensions` `{stagedPackageId, approvedPermissions[], acknowledgedUnsigned, dataBindings: {pathName: folderId}, acknowledgedUnprotectedData?}` | F | Install. `202`. Every declared data path must be bound. A path bound to an unprotected folder needs `acknowledgedUnprotectedData`, otherwise `422 extension.data_unprotected`. The package is then stored with every appliance-state copy | FR-052, FR-109, FR-110 |
| `POST /extensions/{id}/restart` | F | Explicit recovery from supervision failure; journaled and audited, `202` | FR-054 |
| `POST /extensions/{id}/upgrade`, `DELETE /extensions/{id}` | F | Upgrade with automatic rollback. Removal guarded | FR-055, FR-056 |
| `POST /extensions/{id}/package` (multipart `.fdext`) | F | For an extension in `PackageNeeded` after a restore: supply the recorded version. It installs with the recorded configuration, permissions, and bindings. A different version gets `422 extension.version_mismatch` | FR-110 |
| `GET/POST /notification-channels`, `PATCH/DELETE /notification-channels/{id}`, `POST /notification-channels/{id}/test` | R / F | `notify.channel` configuration | FR-097 |

### Secrets, recovery, appliance state, restore, ownership

| Method and path | Scope | Purpose | FR |
|---|---|---|---|
| `GET /secrets` | R | Masked list | FR-030 |
| `POST /recovery-key/regenerate` | S | Returns the new key once, then requires confirmation | FR-034 |
| `GET /state-protection` | R | Every copy (local pools, system disk, remote) with last snapshot time and stale flag, plus the reinstall and machine-loss coverage summary | FR-038..FR-040, FR-104, FR-105 |
| `PUT /state-protection/destination` `{objectStorage\|removableDiskPath, acknowledgedBasicClaimSafety?, acknowledgedThirdPartyConnector?}` | S | Register or replace the one remote destination. When the resolved claim safety is basic, `422 location.basic_claim_ack_required` is returned until acknowledged. A third-party connector needs its own acknowledgement | FR-037, FR-119, FR-123 |
| `POST /state-protection/snapshot` | F | Snapshot now to every copy. `202` | FR-038 |
| `GET /state-protection/backup-file` | S | Downloads the newest snapshot as an encrypted `.fdbackup` file, including its extension packages. Tokens are refused, and the download is audited as `appliance.backup_exported` | FR-111 |
| `GET /setup/restore/local` | public before setup | Appliances found on this machine's disks: name, newest snapshot time, where found. Empty when none | FR-106 |
| `POST /setup/restore/local` `{localSourceToken, recoveryKey}` | public before setup | Opens a local copy. The recovery key is the only input, with no setup code. Throttled like the setup code. Starts a restore session | FR-106, FR-107 |
| `POST /setup/restore/source` `{objectStorage\|removableDiskPath, providerFamily, connectionDefinition, credentials, recoveryKey}` | P | Opens a remote source as a Recovery reader, through the built-in connector for its family. Requires the setup code | FR-042, FR-092, FR-122 |
| `POST /setup/restore/file` (multipart `.fdbackup` + `recoveryKey`) | P | Opens an uploaded configuration backup file. Requires the setup code. `422 backup_file.invalid` or `backup_file.too_new` with nothing changed | FR-042, FR-111 |
| `GET /setup/restore/snapshots` | P (restore session) | Snapshots with integrity flag | FR-042, FR-043 |
| `POST /setup/restore` `{snapshotId}` → `202` | P (restore session) | Apply the snapshot | FR-044 |
| `POST /setup/restore/pool-mappings` `{mappings[]}` | P (restore session) | Assign disks to recorded pools whose disks are missing. Each pool keeps its recorded name and identity. Present pools are reattached automatically, and the System Pool is recreated without mapping | FR-063, FR-103 |
| `GET /restore/report` | R | The latest restore's report: each folder in FR-081 order with its outcome (`DataPresent`, `AwaitingDataRestore`, `Reconnected`, `ToRebuild`, `Lost`, `PoolUnmapped`), every other restored item with its status, and the snapshot time after which changes are lost. Shown until dismissed | FR-046, FR-081 |
| `POST /restore/pool-mappings` | S | Assign replacement disks after sign-in. Session + CSRF; current restore ID and unmapped pool required; erase confirmation remains mandatory. Audited | FR-044, FR-110 |
| `POST /restore/report/dismiss` | F | Dismisses the report. Audited | FR-046 |
| `GET /locations` | R | Owned locations with owner, generation, last write, role, `servedByConnector`, `servedByThirdParty`, and `claimSafety` (`Conditional` or `Basic`) | FR-094, FR-119, FR-123 |
| `POST /locations/takeover` `{connectionId, bucket, prefix, observedGeneration, acknowledgedRecentWriter}` | S | Confirmed takeover. Audited | FR-092 |

A "restore session" is a short-lived session that exists only during restore and before any
administrator exists. It is bound either to the setup code, for a remote source or an uploaded
file, or to a successfully verified recovery key, for a local copy (FR-106, FR-111). When a restore from a local copy
completes, the takeovers recorded in the snapshot run automatically, with the exceptions in
FR-108.

## Phase 9–10 implementation details (2026-10-14)

- `GET /logs?source=UNIT&minSeverity=Info&since=ISO&until=ISO&text=...&pageSize=100&pageToken=CURSOR`
  returns `{items:[{at,source,severity,message}],nextPageToken}`. Sources may repeat or be comma separated;
  journal cursors page newest first. Journal unavailability is reported rather than replaced by empty data.
- `GET /activity?pageSize=50&pageToken=SEQ` returns newest-first Core events with sequence, timestamp,
  type, subject and redacted payload. `GET /audit` additionally accepts `target`, `result`, `since`, `until`.
- `GET /diagnostics/bundle` requires F scope and returns `application/zstd` as an attachment. Downloads
  are audited. Root console `POST /admin/diagnostics` serves `filedockctl diagnostics OUTPUT`.
- `GET /alerts` accepts `state` (repeated/comma separated), `minSeverity`, and paging. Each item includes
  timestamps, source, kind, message, state and acknowledgedBy. `POST /alerts/{id}/ack` requires F.
- Notification-channel writes use `{name,subsystemId,minSeverity,config,secretRefs}`. PATCH sends the
  complete channel definition. Credentials must use granted vault references; sensitive configuration
  fields are refused. Delete removes future deliveries, not UI alerts. Test returns `{delivered:true}`
  only after the extension reports delivery. Configuration is authoritative Settings state and appears
  in configuration snapshots; delivery attempts are disposable, separately retained for 24 hours.
- `GET /folders/options` returns modes with enabled/missing-capability information, configured pools
  and connections, and access choices. Pool provisioning itself remains the Storage story.
- Folder responses contain `id`, `generation`, `identity`, `storageMode`, `reference`, `dataImportance`,
  `access`, `advanced`, observed `status`, `protectionState`, and a plain-language `exposure`.
  Status includes `observedGeneration`; stale observations are not presented as current protection.
- Folder validation returns `{valid,issues:[{severity,code,field,message,conflicting}]}`. Pass `?id=UUID`
  when validating an edit. The name-derived path and mode/importance defaults are normalized by Core.
- PATCH sends the complete six-section definition and requires `If-Match: GENERATION`; missing
  preconditions return 428, stale generations 409. Explicit loss acknowledgements are
  `confirmImportanceReduction` (also covering stricter subfolder override removal) and
  `confirmModeChange` when leaving Hybrid Backup. DELETE also requires If-Match and, for Critical
  data, `?typedName=EXACT_NAME`. Core enforces these confirmations over gRPC as well.
- Hybrid Backup Advanced fields are `backupEnabled`, `backupIntervalSeconds`, `retention:{keepLast}`,
  and `subfolderImportance:{relativePath:importance}`. Cloud Mount uses `cache` and `consistency`;
  Tiered Storage uses `tiering`. Provider-specific execution is delivered by features 002–004.
- Selecting an export protocol creates its declarative Export in the same Core transaction. Existing
  export rules and their application are managed in the Storage/sharing phase. Dependent exports,
  applications and extension bindings prevent folder deletion; deletion never erases underlying data.

## OpenAPI operation inventory (Phase 13)

This explicit inventory expands the shorthand tables above and includes implemented helper
routes. It is checked against the generated document, including each operation’s documented
problem response codes. Codes describe possible middleware/domain refusals, conditional on
setup, scope, concurrency and Core availability; they are not all triggered on every request.
The document itself requires read scope after setup. Root-only `/admin/*`, SignalR and static
assets are intentionally outside the REST document.

| Operation | Problem status codes |
| --- | --- |
| `GET /api/v1/activity` | `400,401,403,423,500` |
| `GET /api/v1/admins` | `400,401,403,423,500` |
| `POST /api/v1/admins` | `400,401,403,409,422,423,500,503,507` |
| `DELETE /api/v1/admins/{id}` | `400,401,403,404,409,422,423,428,500,503,507` |
| `PATCH /api/v1/admins/{id}` | `400,401,403,404,409,422,423,428,500,503,507` |
| `POST /api/v1/admins/{id}/password` | `400,401,403,404,409,422,423,500,503,507` |
| `GET /api/v1/alerts` | `400,401,403,423,500` |
| `POST /api/v1/alerts/{id}/ack` | `400,401,403,404,409,422,423,500,503,507` |
| `GET /api/v1/apps` | `400,401,403,423,500` |
| `POST /api/v1/apps` | `400,401,403,409,422,423,500,503,507` |
| `DELETE /api/v1/apps/{id}` | `400,401,403,404,409,422,423,428,500,503,507` |
| `PATCH /api/v1/apps/{id}` | `400,401,403,404,409,422,423,428,500,503,507` |
| `POST /api/v1/apps/{id}/{action}` | `400,401,403,404,409,422,423,500,503,507` |
| `GET /api/v1/audit` | `400,401,403,423,500` |
| `GET /api/v1/auth/me` | `400,401,403,423,500` |
| `POST /api/v1/auth/sign-in` | `400,401,403,409,422,429,500,503,507` |
| `POST /api/v1/auth/sign-out` | `400,401,403,423,500,507` |
| `POST /api/v1/auth/sign-out-all` | `400,401,403,423,500,507` |
| `PUT /api/v1/capabilities/{capability}/default` | `400,401,403,404,409,422,423,428,500,503,507` |
| `GET /api/v1/connections` | `400,401,403,423,500` |
| `POST /api/v1/connections` | `400,401,403,409,422,423,500,503,507` |
| `POST /api/v1/connections/oauth/finish` | `400,401,403,409,422,423,500,503,507` |
| `POST /api/v1/connections/oauth/start` | `400,401,403,409,422,423,500,503,507` |
| `GET /api/v1/connections/options` | `400,401,403,423,500` |
| `DELETE /api/v1/connections/{id}` | `400,401,403,404,409,422,423,428,500,503,507` |
| `PATCH /api/v1/connections/{id}` | `400,401,403,404,409,422,423,428,500,503,507` |
| `POST /api/v1/connections/{id}/test` | `400,401,403,404,409,422,423,500,503,507` |
| `GET /api/v1/connector-routes` | `400,401,403,423,500` |
| `PUT /api/v1/connector-routes` | `400,401,403,409,422,423,428,500,503,507` |
| `POST /api/v1/connector-routes/preview` | `400,401,403,409,422,423,500,503,507` |
| `GET /api/v1/connectors` | `400,401,403,423,500` |
| `PATCH /api/v1/connectors/{id}` | `400,401,403,404,409,422,423,428,500,503,507` |
| `GET /api/v1/diagnostics/bundle` | `400,401,403,423,500` |
| `GET /api/v1/disks` | `400,401,403,423,500` |
| `POST /api/v1/extensions` | `400,401,403,409,422,423,500,503,507` |
| `GET /api/v1/extensions/folders` | `400,401,403,423,500` |
| `POST /api/v1/extensions/inspect` | `400,401,403,409,422,423,500,503,507` |
| `DELETE /api/v1/extensions/{id}` | `400,401,403,404,409,422,423,428,500,503,507` |
| `POST /api/v1/extensions/{id}/package` | `400,401,403,404,409,422,423,500,503,507` |
| `POST /api/v1/extensions/{id}/restart` | `400,401,403,404,409,422,423,500,503,507` |
| `POST /api/v1/extensions/{id}/upgrade` | `400,401,403,404,409,422,423,500,503,507` |
| `GET /api/v1/folders` | `400,401,403,423,500` |
| `POST /api/v1/folders` | `400,401,403,409,422,423,500,503,507` |
| `GET /api/v1/folders/options` | `400,401,403,423,500` |
| `POST /api/v1/folders/validate` | `400,401,403,409,422,423,500,503,507` |
| `DELETE /api/v1/folders/{id}` | `400,401,403,404,409,422,423,428,500,503,507` |
| `GET /api/v1/folders/{id}` | `400,401,403,404,423,500` |
| `PATCH /api/v1/folders/{id}` | `400,401,403,404,409,422,423,428,500,503,507` |
| `GET /api/v1/folders/{id}/exports` | `400,401,403,404,423,500` |
| `PUT /api/v1/folders/{id}/exports/{protocol}` | `400,401,403,404,409,422,423,428,500,503,507` |
| `GET /api/v1/health` | `400,500` |
| `GET /api/v1/locations` | `400,401,403,423,500` |
| `POST /api/v1/locations/takeover` | `400,401,403,409,422,423,500,503,507` |
| `GET /api/v1/logs` | `400,401,403,423,500` |
| `GET /api/v1/notification-channels` | `400,401,403,423,500` |
| `POST /api/v1/notification-channels` | `400,401,403,409,422,423,500,503,507` |
| `DELETE /api/v1/notification-channels/{id}` | `400,401,403,404,409,422,423,428,500,503,507` |
| `PATCH /api/v1/notification-channels/{id}` | `400,401,403,404,409,422,423,428,500,503,507` |
| `POST /api/v1/notification-channels/{id}/test` | `400,401,403,404,409,422,423,500,503,507` |
| `GET /api/v1/operations` | `400,401,403,423,500` |
| `POST /api/v1/operations/reconcile` | `400,401,403,409,422,423,500,503,507` |
| `GET /api/v1/operations/{id}` | `400,401,403,404,423,500` |
| `GET /api/v1/pools` | `400,401,403,423,500` |
| `POST /api/v1/pools` | `400,401,403,409,422,423,500,503,507` |
| `POST /api/v1/pools/adopt` | `400,401,403,409,422,423,500,503,507` |
| `GET /api/v1/pools/system` | `400,401,403,423,500` |
| `PUT /api/v1/pools/system/limits` | `400,401,403,409,422,423,428,500,503,507` |
| `DELETE /api/v1/pools/{id}` | `400,401,403,404,409,422,423,428,500,503,507` |
| `GET /api/v1/pools/{id}` | `400,401,403,404,423,500` |
| `POST /api/v1/pools/{id}/disks` | `400,401,403,404,409,422,423,500,503,507` |
| `POST /api/v1/pools/{id}/recreate` | `400,401,403,404,409,422,423,500,503,507` |
| `POST /api/v1/recovery-key/confirm` | `400,401,403,409,422,423,500,503,507` |
| `POST /api/v1/recovery-key/regenerate` | `400,401,403,409,422,423,500,503,507` |
| `GET /api/v1/restore/report` | `400,401,403,423,500` |
| `POST /api/v1/restore/pool-mappings` | `400,401,403,409,422,423,500,503,507` |
| `POST /api/v1/restore/report/dismiss` | `400,401,403,409,422,423,500,503,507` |
| `GET /api/v1/secrets` | `400,401,403,423,500` |
| `PUT /api/v1/secrets/{reference}` | `400,401,403,404,409,422,423,428,500,503,507` |
| `POST /api/v1/setup/complete` | `400,401,403,409,422,429,500,503,507` |
| `POST /api/v1/setup/recovery-key/confirm` | `400,401,403,409,422,429,500,503,507` |
| `POST /api/v1/setup/restore` | `400,401,403,409,422,429,500,503,507` |
| `POST /api/v1/setup/restore/file` | `400,401,403,409,422,429,500,503,507` |
| `GET /api/v1/setup/restore/local` | `400,401,403,409,422,429,500,503` |
| `POST /api/v1/setup/restore/local` | `400,401,403,409,422,429,500,503,507` |
| `GET /api/v1/setup/restore/operations/{id}` | `400,401,403,404,409,422,429,500,503` |
| `POST /api/v1/setup/restore/pool-mappings` | `400,401,403,409,422,429,500,503,507` |
| `GET /api/v1/setup/restore/snapshots` | `400,401,403,409,422,429,500,503` |
| `POST /api/v1/setup/restore/source` | `400,401,403,409,422,429,500,503,507` |
| `POST /api/v1/setup/verify-code` | `400,401,403,409,422,429,500,503,507` |
| `GET /api/v1/share-users` | `400,401,403,423,500` |
| `POST /api/v1/share-users` | `400,401,403,409,422,423,500,503,507` |
| `DELETE /api/v1/share-users/{id}` | `400,401,403,404,409,422,423,428,500,503,507` |
| `PATCH /api/v1/share-users/{id}` | `400,401,403,404,409,422,423,428,500,503,507` |
| `GET /api/v1/state-protection` | `400,401,403,423,500` |
| `GET /api/v1/state-protection/backup-file` | `400,401,403,423,500` |
| `POST /api/v1/state-protection/connections` | `400,401,403,409,422,423,500,503,507` |
| `PUT /api/v1/state-protection/destination` | `400,401,403,409,422,423,428,500,503,507` |
| `POST /api/v1/state-protection/snapshot` | `400,401,403,409,422,423,500,503,507` |
| `GET /api/v1/subsystems` | `400,401,403,423,500` |
| `GET /api/v1/system/core-health` | `400,401,403,423,500` |
| `GET /api/v1/system/network` | `400,401,403,423,500` |
| `PUT /api/v1/system/network` | `400,401,403,409,422,423,428,500,503,507` |
| `GET /api/v1/system/status` | `400,401,403,423,500` |
| `GET /api/v1/system/storage-settings` | `400,401,403,423,500` |
| `PUT /api/v1/system/storage-settings` | `400,401,403,409,422,423,428,500,503,507` |
| `GET /api/v1/tokens` | `400,401,403,423,500` |
| `POST /api/v1/tokens` | `400,401,403,409,422,423,500,503,507` |
| `DELETE /api/v1/tokens/{id}` | `400,401,403,404,409,422,423,428,500,503,507` |
