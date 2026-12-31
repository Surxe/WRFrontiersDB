# wrfrontiersdb-types

The TypeScript types of the objects the Parser writes, generated from `packages/models`
(ADR-0003, G-0003-4). No app uses them yet; the Site switches to them during the migration
(`docs/migration-plan.md`).

Both files are generated and committed. After a change to the models, from the root:

```bash
uv sync --all-packages --all-extras
.venv/bin/python -m wrfdb_models.openapi   # writes openapi.json
npm run generate -w packages/types         # writes openapi.ts from it
```

CI fails when either is not current: the models' tests check the first, `npm run check` the
second.

```ts
import type { Module } from 'wrfrontiersdb-types';
```

- A field that some objects lack is optional (`name?: Text`). It is never null.
- A field the models do not check is `unknown`: decide what it is where you read it, or make it
  strict in the model.
- A field the models do not declare is not in the types, though the data may have it.
- A few types have the name of something built in, such as `Map`. Rename those when you import
  them: `import type { Map as GameMap }`.
