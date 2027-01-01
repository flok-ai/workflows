import {
  defineConfig,
  globalIgnores,
} from 'eslint/config';
import stylistic from '@stylistic/eslint-plugin';
import tsParser from '@typescript-eslint/parser';
import paramsOnSeparateLines from './eslint-rules/params-on-separate-lines.mjs';
import yml from 'eslint-plugin-yml';

export default defineConfig([
  globalIgnores([
    'builds/',
    'node_modules/',
    'tmp/',
    'tmp-manifests/',
  ]),
  // Syntax errors in any YAML file fail the lint, including step contracts.
  ...yml.configs.recommended,
  {
    files: ['**/*.yaml', '**/*.yml'],
    // Bare keys like `workflow_dispatch:` are idiomatic in GitHub Actions.
    rules: { 'yml/no-empty-mapping-value': 'off' },
  },
  {
    files: [
      'scripts/**/*.ts',
      'steps/**/*.ts',
      'tests/**/*.ts',
    ],
    languageOptions: { parser: tsParser },
  },
  {
    files: [
      'scripts/**/*.ts',
      'steps/**/*.ts',
      'tests/**/*.ts',
      '**/*.mjs',
    ],
    plugins: {
      '@stylistic': stylistic,
      local: { rules: { 'params-on-separate-lines': paramsOnSeparateLines } },
    },
    rules: {
      curly: ['error', 'all'],
      'local/params-on-separate-lines': 'error',
      '@stylistic/no-trailing-spaces': 'error',
      '@stylistic/brace-style': ['error', '1tbs'],
      '@stylistic/indent': ['error', 2],
      '@stylistic/object-property-newline': 'error',
      '@stylistic/object-curly-newline': [
        'error',
        {
          ObjectExpression: {
            multiline: true,
            minProperties: 2,
            consistent: true,
          },
          ObjectPattern: {
            multiline: true,
            minProperties: 3,
            consistent: true,
          },
          TSTypeLiteral: {
            multiline: true,
            minProperties: 2,
            consistent: true,
          },
          TSInterfaceBody: {
            multiline: true,
            minProperties: 2,
            consistent: true,
          },
        },
      ],
      // Keep short lists compact; expand arrays with 3+ or multiline elements.
      '@stylistic/array-bracket-newline': [
        'error',
        {
          multiline: true,
          minItems: 3,
        },
      ],
      '@stylistic/array-element-newline': [
        'error',
        {
          multiline: true,
          minItems: 3,
        },
      ],
      '@stylistic/member-delimiter-style': [
        'error',
        {
          multiline: {
            delimiter: 'semi',
            requireLast: true,
          },
        },
      ],
      '@stylistic/comma-dangle': ['error', 'always-multiline'],
    },
  },
]);
