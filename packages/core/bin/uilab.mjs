#!/usr/bin/env node
// Thin launcher: the CLI is TypeScript run by Node's built-in type stripping (Node >= 22.18 / 23.6).
await import("../src/cli.ts");
