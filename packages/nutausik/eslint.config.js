import js from '@eslint/js'
import tseslint from 'typescript-eslint'

export default tseslint.config(
  {
    ignores: ['dist/**', 'coverage/**', 'node_modules/**', 'stacks/**', 'skills/**'],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ['**/*.ts'],
    rules: {
      // Underscore-prefixed identifiers are intentionally unused (e.g. interface
      // stubs that keep a signature stable). tsconfig's noUnusedLocals still
      // guards real dead code.
      '@typescript-eslint/no-unused-vars': [
        'error',
        {
          argsIgnorePattern: '^_',
          varsIgnorePattern: '^_',
          caughtErrorsIgnorePattern: '^_',
        },
      ],
      // Deliberate empty catch blocks document "no-op fallback" paths.
      'no-empty': ['error', { allowEmptyCatch: true }],
    },
  },
)
