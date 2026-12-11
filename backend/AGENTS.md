# AGENTS.md

Backend API service for the Gardener Dashboard. Express.js with ESM modules, part of yarn monorepo workspace.

## Essential Commands

```bash
# Start development server
yarn serve

# Lint code
yarn lint

# Testing
yarn test              # Run tests
# Or
yarn test --coverage  # Run Vitest ESM tests with coverage report
```

Preserve the original backend and workspace packages for later integration.
The IronCore showcase uses local frontend fixtures. Milestone 2B Local authorizes
protected loopback-only Machine LIST/GET using existing kube-client/request
packages and backend-only local credentials. No mutations, remote zones, cluster
installation or deployment are authorized. Follow the root guide.
