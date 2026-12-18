// tsc uses TypeScript 7; the "typescript" alias supplies Microsoft's TS 6 API
// compatibility package required by typescript-eslint.
import tsParser from '@typescript-eslint/parser'
import { defineConfig } from 'eslint/config'

export default defineConfig([
  // Ignore build artifacts
  { ignores: ['dist/**', 'node_modules/**', 'public/**', 'docker-volumes/**'] },

  // JS/TS files
  {
    files: ['**/*.{js,ts}'],
    languageOptions: {
      parser: tsParser,
      parserOptions: {
        ecmaVersion: 'latest',
        sourceType: 'module',
      },
    },
    rules: {
      quotes: ['warn', 'single', { avoidEscape: true }],
      semi: ['warn', 'never']
    },
  },
  {
    files: ['src/routes/events/processors/**/*.ts'],
    rules: {
      // The return type alone cannot detect an untracked second insert.
      'no-restricted-syntax': ['error', {
        selector: 'ExpressionStatement > CallExpression[callee.name="insertNow"]',
        message: 'Return or await insertNow() so shutdown waits for the insert.',
      }],
    },
  },
])
