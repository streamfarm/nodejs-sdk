// The API's OpenAPI document, kept in spec/openapi.json: the SDK's types are
// generated from it and the contract test checks the SDK against it.
//
//   node scripts/spec.mjs update   — download the live document into spec/
//   node scripts/spec.mjs check    — exit 1 if the live document differs from spec/
//   node scripts/spec.mjs banner   — mark src/generated/openapi.ts as generated
//
// STREAMFARM_SPEC_URL overrides where the document comes from (a local stack:
// http://localhost:3001/api/public/v1/openapi.json).
import { readFileSync, writeFileSync } from 'node:fs';

const SPEC_URL = process.env.STREAMFARM_SPEC_URL ?? 'https://api.streamfarm.ru/api/public/v1/openapi.json';
const specFile = new URL('../spec/openapi.json', import.meta.url);
const typesFile = new URL('../src/generated/openapi.ts', import.meta.url);

async function live() {
  const res = await fetch(SPEC_URL, { headers: { Accept: 'application/json' } });
  if (!res.ok) throw new Error(`${SPEC_URL}: HTTP ${res.status}`);
  return `${JSON.stringify(await res.json(), null, 2)}\n`;
}

/** Each operation as `METHOD path`, to say what was added or removed. */
function operations(text) {
  const doc = JSON.parse(text);
  return new Set(Object.entries(doc.paths).flatMap(([path, ops]) => Object.keys(ops).map((m) => `${m.toUpperCase()} ${path}`)));
}

const command = process.argv[2];
if (command === 'update') {
  writeFileSync(specFile, await live());
  console.log(`spec/openapi.json updated from ${SPEC_URL}`);
} else if (command === 'check') {
  const current = readFileSync(specFile, 'utf8');
  const latest = await live();
  // The content, whatever the formatting.
  const canonical = (text) => JSON.stringify(JSON.parse(text));
  if (canonical(current) === canonical(latest)) {
    console.log('spec/openapi.json matches the live API');
  } else {
    const [had, has] = [operations(current), operations(latest)];
    for (const op of has) if (!had.has(op)) console.log(`+ ${op}`);
    for (const op of had) if (!has.has(op)) console.log(`- ${op}`);
    console.error(`The live API's document differs from spec/openapi.json (${SPEC_URL}).`);
    console.error('Run `npm run spec:update`, then bring the SDK up to it.');
    process.exit(1);
  }
} else if (command === 'banner') {
  const text = readFileSync(typesFile, 'utf8');
  const banner = '// Generated from spec/openapi.json by `npm run spec:types` (openapi-typescript). Do not edit.\n';
  if (!text.startsWith(banner)) writeFileSync(typesFile, banner + text);
} else {
  console.error('Usage: node scripts/spec.mjs update|check|banner');
  process.exit(2);
}
