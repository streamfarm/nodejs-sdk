// dist/cjs holds CommonJS: Node reads its .js (and TypeScript its .d.ts) as
// CommonJS only with this package.json beside them, since the package itself
// is "type": "module".
import { writeFileSync } from 'node:fs';

writeFileSync(new URL('../dist/cjs/package.json', import.meta.url), `${JSON.stringify({ type: 'commonjs' }, null, 2)}\n`);
