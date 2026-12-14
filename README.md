# IronCore Dashboard

A web-based management dashboard for [IronCore](https://github.com/ironcore-dev) infrastructure — Machines, Volumes, Networks and their associated resource classes and pools — built on top of the [Gardener Dashboard](https://github.com/gardener/dashboard) shell.

<!-- Screenshots coming soon -->

## Overview

IronCore Dashboard gives infrastructure consumers and operators a clean, read-only view into their IronCore compute and storage environment directly from a browser:

- **Machines** — list and inspect Machines with their power state, assigned MachineClass, MachinePool placement, attached NetworkInterfaces and Volumes
- **Volumes** — browse Volumes with capacity, VolumeClass, VolumePool and binding state
- **Networks & NetworkInterfaces** — inspect network attachments, IP allocations and interface configuration
- **MachineClasses / VolumeClasses** — explore capability details (CPU, memory, storage) and which resources reference them
- **MachinePools / VolumePools** — view pool capacity and availability across zones

The UI preserves the Gardener Dashboard shell — navigation, tables, detail cards, typography and feedback patterns — with IronCore-specific resource pages adapted to the IronCore API surface. No Gardener Shoots or Projects are manufactured; the API is the source of truth.

## Relationship to Gardener Dashboard

This project is a derivative of [Gardener Dashboard 1.86.3](https://github.com/gardener/dashboard/releases/tag/1.86.3). The upstream shell, design system, authentication flows, and engineering conventions are preserved unchanged. IronCore-specific resource pages live under `frontend/src/ironcore/` and the backend integration under `backend/lib/ironcore/`, keeping the adaptation boundary narrow and the upstream code intact.

## Local Development

Requires Node 24.22.1 and Yarn 4.17.1.

```bash
yarn install --immutable
```

**IronCore-in-a-Box (local cluster):**

```bash
make ironcore-backend    # starts backend on port 3031
make ironcore-frontend   # starts frontend on port 8446
```

**Dev viewer** (requires a configured `hack/ironcore-dev-target.json`, see `hack/ironcore-dev-target.json.example`):

```bash
make ironcore-dev-backend    # starts backend on port 3032
make ironcore-dev-frontend   # starts frontend on port 8447
```

Set `IRONCORE_VIEWER` to override the viewer identity used for the Dev target:

```bash
IRONCORE_VIEWER=gardener.cloud:viewer:you@example.com make ironcore-dev-backend
```

## Showcase

The frontend ships an isolated fixture-driven showcase for developing and reviewing IronCore resource pages without a live cluster:

```bash
yarn workspace @gardener-dashboard/frontend showcase
```

## Tests

```bash
yarn test          # all tests
make verify        # full upstream verify (lint + test + build)
```

## License

[Apache License 2.0](./LICENSES/Apache-2.0.txt)

Copyright 2026 Contributors to the IronCore project.

Based on [Gardener Dashboard](https://github.com/gardener/dashboard) — Copyright 2020 The Gardener Authors.
