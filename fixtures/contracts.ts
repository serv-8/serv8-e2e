// SPDX-FileCopyrightText: Copyright Logically Magic Inc. <hello@logicallymagic.com>
// SPDX-FileCopyrightText: Copyright Hamid Jahanzad <Hamid@Jahanzad.com>
// SPDX-FileCopyrightText: Copyright Contributors to the Serv8:E2E
// SPDX-License-Identifier: Apache-2.0

// fixtures/contracts.ts - the shipped OpenAPI specs, read as data.
//
// Some scenarios are about a *contract shape* rather than a browser gesture:
// "the target plane is replaced wholesale", "the calendar carries segments and
// holidays", "the retirement refusal names its blocker". Driving a browser to
// prove a shape is fragile and slow; reading the spec the app and the CLI both
// obey is precise. This is not a backdoor - it reads a committed document, the
// same one the services serve at /v1/openapi.json.
//
// The specs live in serv8-sitestage/openapi/{leaf}-spec.json.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { treeRoot, type ServiceLeaf } from './testdata.js';

interface Schema {
  properties?: Record<string, unknown>;
  required?: string[];
  type?: string;
  [k: string]: unknown;
}

export interface OpenApiDoc {
  paths: Record<string, Record<string, unknown>>;
  components: {
    schemas: Record<string, Schema>;
  };
}

const cache = new Map<ServiceLeaf, OpenApiDoc>();

/** Load (and memoise) a service's OpenAPI document from the sitestage set. */
export function openapi(leaf: ServiceLeaf): OpenApiDoc {
  const hit = cache.get(leaf);
  if (hit) return hit;
  const path = join(treeRoot(), 'serv8', 'serv8-sitestage', 'openapi', `${leaf}-spec.json`);
  const doc = JSON.parse(readFileSync(path, 'utf-8')) as OpenApiDoc;
  cache.set(leaf, doc);
  return doc;
}

/** Whether a service declares a path. */
export function hasPath(leaf: ServiceLeaf, path: string): boolean {
  return path in openapi(leaf).paths;
}

/** The HTTP methods a path declares (lower-case). */
export function methodsFor(leaf: ServiceLeaf, path: string): string[] {
  const ops = openapi(leaf).paths[path];
  return ops ? Object.keys(ops) : [];
}

/** A component schema, or undefined when the service does not declare it. */
export function schema(leaf: ServiceLeaf, name: string): Schema | undefined {
  return openapi(leaf).components.schemas[name];
}

/** The declared property names of a component schema. */
export function schemaProps(leaf: ServiceLeaf, name: string): string[] {
  const s = schema(leaf, name);
  return s?.properties ? Object.keys(s.properties) : [];
}
