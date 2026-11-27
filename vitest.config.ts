import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: { env: { CLOCK: 'demo', GROQ_API_KEY: '' } },
});
