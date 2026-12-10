// SPDX-License-Identifier: GPL-3.0-or-later
// ESLint flat config for the GJS sources. Not shipped in the extension zip.

import js from '@eslint/js';
import globals from 'globals';

export default [
    {
        ignores: ['node_modules/**', 'references/**'],
    },
    js.configs.recommended,
    {
        languageOptions: {
            ecmaVersion: 2022,
            sourceType: 'module',
            globals: {
                ...globals.es2022,
                print: 'readonly',
                printerr: 'readonly',
                ARGV: 'readonly',
            },
        },
        rules: {
            'no-unused-vars': ['error', {argsIgnorePattern: '^_', caughtErrors: 'none'}],
            'max-len': ['error', {code: 200}],
            'prefer-const': 'error',
            'eqeqeq': 'error',
        },
    },
];
