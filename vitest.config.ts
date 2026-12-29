import { defineConfig } from 'vitest/config';
export default defineConfig({ test: { include: ['tests/**/*.test.ts'], silent: false, reporters: ['default'], disableConsoleIntercept: true, pool: 'threads' } });
