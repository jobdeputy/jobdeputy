import { defineConfig } from 'vitest/config';
import { coverage } from '../../vitest.shared.js';

/** Fast unit tests for the test helpers themselves; no AWS needed. */
export default defineConfig({ test: { coverage, include: ['src/**/*.unit.test.ts'] } });
