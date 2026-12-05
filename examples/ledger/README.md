# Ledger fixture

A small dependency-free JavaScript project for safe local demonstrations. The initial implementation totals integer-cent line items. It does not support discounts or taxes. Tests here are public smoke checks; scored evaluation tests must be held separately from any agent workspace.

Run `node --test` inside a generated clean copy. Use `pnpm eval:fixture --out .local/eval-ledger` from the harness repository to create a fresh Git baseline.
