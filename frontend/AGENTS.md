# AGENTS.md

Original Gardener Vue 3/Vuetify frontend extended through narrow IronCore fixture seams.
Read the root guide. Retain original components/plugins/Sass/fonts and inherited tests.
No new UI framework, broad CSS overrides, live auth/Kubernetes or sockets in showcase mode.
Explicit ironcore-local mode uses the protected backend at 3031 through the
original fetch wrapper; the frontend binds 127.0.0.1:8446. Kubernetes credentials
must remain exclusively on the backend. Keep fixtures independent.
Normal upstream mode must remain supported. Keep the pinned runtime and lock bytes.

## Essential Commands

From the frontend workspace: yarn serve (upstream HTTPS on 8443), yarn test,
yarn test <PATH TO SPEC FILE>, yarn lint, yarn lint --fix, yarn build.
Fixture showcase: yarn showcase; production: yarn build:showcase, yarn preview:showcase.
Showcase binds HTTP 127.0.0.1:8444 with local data, no upstream API/auth proxy.

Each checkpoint needs real-browser rows/controls, keyboard/reload/back/drawer checks,
desktop/mobile light/dark screenshots and comparison with verified upstream evidence.
Retain source attribution and document all intentional domain/brand differences.
