# Generated Codex protocol, CLI 0.173.0

`ts/` contains the generated TypeScript bindings. `json/` retains the two bundled JSON Schema files; the per-type JSON files were omitted because they duplicate the bundles. Regenerate for a changed CLI version with:

```sh
codex app-server generate-ts --out schemas/ts
codex app-server generate-json-schema --out schemas/json
```

These files describe protocol shapes. They are not evidence that every optional event or feature is active for the current account and platform.
