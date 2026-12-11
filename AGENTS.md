# AGENTS.md

IronCore Dashboard is a genuine Gardener Dashboard derivative, based on stable
1.86.3 (9e4fb51e0d0676b942fdbbac36c33c68017adfa6), with preserved upstream history.
Retain the original monorepo, source names, SPDX/licenses, dependencies and engineering.
Adapt domain boundaries in frontend/src/ironcore; do not rebuild the shell/design system.
Preserve the legacy and reference repositories. No publication or deployment.
Read-only access to the IronCore-in-a-Box cluster uses backend-only local administrator
credentials behind the protected loopback login boundary.

## Essential Commands

Use Node 24.22.1 and Yarn 4.17.1. Install with yarn install --immutable.
The original make verify, yarn lint:hack and yarn test:hack remain available.
Run yarn workspace @gardener-dashboard/frontend showcase for isolated local fixtures.

## Verification and scope

Tests, build and browser screenshots must pass before and after adaptations.
Keep Roboto, spacing, navigation, tables and feedback. Branding changes use original
configuration/theme tokens and the existing IronCore logo/palette only.
Preserve actual Kubernetes Machine objects, namespace contexts, desired power and observed
state. Never manufacture Gardener Projects/Shoots for IronCore. Record narrow patches and
reached source reuse in docs/ironcore-showcase.md.

## IronCore resource-page information architecture

The API is the source of truth, not a checklist of default UI rows. Design for
infrastructure consumers and operators without a fictional presentation role switch.
For each resource, decide what belongs in these layers:

- **Primary information:** identity, reported operational state, meaningful desired
  configuration, creation time and relevant reported conditions. Keep missing facts
  neutral; never infer unsupported health or capabilities.
- **Related resources:** show references and a compact useful summary. Link to actual
  detail routes when available; do not invent links or duplicate whole related objects.
  MachineClass owns capability details (Machine gets CPU/memory); MachinePool owns
  pool capacity; NetworkInterface owns configuration/IPs (Machine gets attachment
  state/IPs); Volume owns specifications/capacity (Machine gets relevant disk facts).
- **Operational diagnostics:** keep reconciliation/provider details accessible through
  an existing appropriate disclosure or operator view, not routine primary rows.
- **Advanced Kubernetes metadata:** generations, UID, resourceVersion, labels,
  annotations, owners and finalizers belong behind an existing Gardener disclosure.
- **Raw YAML/API data:** preserve complete objects and unknown fields. Presentation
  filtering must not trim data, change API contracts or weaken server authorization.

Reuse Gardener cards, lists, metadata utilities, expansion/tab patterns and typography.
Prefer narrow IronCore adapters when Shoot-specific assumptions would be incorrect.
These are product-design guidelines, independently of server-side permission rules.
Presentation-only changes need focused component tests, changed-area lint and one
concise browser smoke; broaden verification when shared components/behavior change.
