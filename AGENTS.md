# AGENTS.md

IronCore Dashboard builds on Gardener Dashboard 1.86.3. Preserve upstream
attribution, licenses, and project structure. Reuse Gardener's shell, design
system, and shared components. Keep IronCore-specific behavior in focused
adapters and resource pages.

## Development

- Use Node 24.22.1 and Yarn 4.17.1. Install with `yarn install --immutable`.
- Use `yarn workspace @gardener-dashboard/frontend showcase` to develop UI
  changes against synthetic fixtures without a cluster.
- Run focused tests and lint for the changed area. Use `make verify` for changes
  that affect shared behavior, and smoke-test visible UI changes.

## Working with resources

- Treat Kubernetes API objects as the source of truth. Keep desired state and
  observed status distinct. Show missing information without guessing.
- Link to related resources where a real detail route exists. Keep diagnostics
  and advanced metadata out of the primary view without trimming raw API or YAML.
- Use explicitly approved environments and least-privilege credentials. Keep
  credentials on the server and keep internal identifiers out of fixtures and
  documentation. Do not deploy or change a shared environment without approval.
