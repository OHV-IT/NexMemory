const parser = require('@typescript-eslint/parser');

module.exports = [
  {
    files: ['**/*.{js,cjs,ts}'],
    languageOptions: { parser, ecmaVersion: 'latest', sourceType: 'commonjs' },
    rules: {
      'no-debugger': 'error',
      'no-duplicate-case': 'error',
      'no-unreachable': 'error'
    }
  }
];
