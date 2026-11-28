import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    testTimeout: 30000,
    env: { CLOCK: 'demo', GROQ_API_KEY: '', PIN_SCRYPT_COST: '256' },
  },
});
