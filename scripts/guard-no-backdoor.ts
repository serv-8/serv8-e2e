// SPDX-FileCopyrightText: Copyright Logically Magic Inc. <hello@logicallymagic.com>
// SPDX-FileCopyrightText: Copyright Hamid Jahanzad <Hamid@Jahanzad.com>
// SPDX-FileCopyrightText: Copyright Contributors to the Serv8:E2E
// SPDX-License-Identifier: Apache-2.0

// scripts/guard-no-backdoor.ts - the suite's own integrity check.
//
// DESIGN.md §9 makes one promise that no individual test can prove: the E2E
// suite never reaches the backend except through the UI and the BFF proxy. This
// guard reads every file under tests/ and fails the run when it finds a direct
// database client, a raw service-port URL, or an SQL statement - the three ways
// a "convenient" test would quietly stop testing the product.
//
// It is run by `npm run guard` and as a Playwright globalSetup step would be
// circular (globalSetup itself uses the CLI), so it is a standalone check the
// CI lane calls before `playwright test`.

import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

const TESTS_DIR = join(process.cwd(), 'tests');

/** Patterns that would mean the suite stopped being an end-to-end suite. */
const FORBIDDEN: Array<{ re: RegExp; why: string }> = [
  { re: /\bpsql\b/, why: 'direct database shell' },
  { re: /\bpg\b\s*\.\s*(connect|query)|new\s+PgClient|from\s+['"]pg['"]/, why: 'direct PostgreSQL client' },
  { re: /\bmysql2?\b|from\s+['"]mysql/, why: 'direct MySQL client' },
  { re: /\b(SELECT|INSERT\s+INTO|UPDATE|DELETE\s+FROM)\s+[a-z_]+\.[a-z_]+/i, why: 'raw SQL against a schema' },
  { re: /:\s*(3000|4000|5000|8000|8080|9000|5432|6379)\b/, why: 'a raw service/infra port literal' },
  { re: /DATABASE_URL/, why: 'a database DSN' },
];

interface Violation {
  file: string;
  line: number;
  why: string;
  text: string;
}

function walk(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    const st = statSync(p);
    if (st.isDirectory()) out.push(...walk(p));
    else if (name.endsWith('.ts')) out.push(p);
  }
  return out;
}

const violations: Violation[] = [];
for (const file of walk(TESTS_DIR)) {
  const lines = readFileSync(file, 'utf-8').split('\n');
  lines.forEach((text, i) => {
    // Skip comment lines and the guard's own allow-list marker.
    const stripped = text.trim();
    if (stripped.startsWith('//') || stripped.startsWith('*')) return;
    for (const { re, why } of FORBIDDEN) {
      if (re.test(text)) {
        violations.push({ file, line: i + 1, why, text: stripped });
      }
    }
  });
}

if (violations.length > 0) {
  console.error('✗ guard-no-backdoor: the suite reached outside the UI/BFF proxy');
  for (const v of violations) {
    console.error(`  ${v.file}:${v.line}  [${v.why}]`);
    console.error(`      ${v.text}`);
  }
  console.error(
    '\nDESIGN.md §9: if a setup step has no API, add the API - never reach for SQL.',
  );
  process.exit(1);
}

console.log('✓ guard-no-backdoor: every spec drives the UI or the BFF proxy only');
