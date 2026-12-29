import js from '@eslint/js'
import ts from 'typescript-eslint'
export default [
  { ignores: ['dist/**', 'drizzle/**', 'coverage/**'] },
  js.configs.recommended,
  ...ts.configs.recommended,
  { rules: { '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_' }] } },
]
