import js from '@eslint/js';
import globals from 'globals';

export default [
  { ignores: ['dist/**', 'node_modules/**', '.vercel/**', 'docs/**', 'data/**', 'scratch/**'] },
  js.configs.recommended,
  {
    files: ['**/*.{js,mjs,cjs,jsx}'],
    languageOptions: {
      globals: { ...globals.node, ...globals.browser },
      parserOptions: { ecmaFeatures: { jsx: true } },
    },
    linterOptions: { reportUnusedDisableDirectives: 'off' },
    rules: { 'no-unused-vars': 'off' },
  },
  { files: ['pipeline/parseFile.js', 'server/import-routes.js'], rules: { 'no-control-regex': 'off' } },
  { files: ['pipeline/test_gstin_injection.js'], rules: { 'no-useless-assignment': 'off', 'no-empty': ['error', { allowEmptyCatch: true }] } },
  {
    files: ['**/*.cjs', 'server/**/*.js', 'api/**/*.js', 'pipeline/**/*.js', 'scripts/**/*.js', 'server.js', 'postcss.config.js'],
    languageOptions: { sourceType: 'commonjs' },
  },
];
