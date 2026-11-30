// SPDX-FileCopyrightText: Copyright Logically Magic Inc. <hello@logicallymagic.com>
// SPDX-FileCopyrightText: Copyright Hamid Jahanzad <Hamid@Jahanzad.com>
// SPDX-FileCopyrightText: Copyright Contributors to the Serv8:E2E
// SPDX-License-Identifier: Apache-2.0

// fixtures/env.ts - the serv8 suite's tree-root configuration.
//
// The loader lives in the shared engine and resolves the tree root by IDENTITY
// (`SENTIN8_REPO_ROOT` then a cwd walk-up), never by module depth - a
// `../../..` walk breaks inside `node_modules` (engine DESIGN.md invariant 3).
//
// This module keeps the suite's historical names so fixtures/testdata.ts and the
// Playwright config import one place.

import { domain, loadTreeEnv, treeRoot as engineTreeRoot } from '@sentin8/e2e-engine/config';

loadTreeEnv();

/**
 * The platform root domain the suite and the fleet target.
 *
 * @returns The domain from the environment or the tree-root `.env`.
 */
export function platformDomain(): string {
  return domain();
}

/**
 * The resolved tree root.
 *
 * @returns The absolute tree-root path.
 */
export function treeRoot(): string {
  return engineTreeRoot();
}
