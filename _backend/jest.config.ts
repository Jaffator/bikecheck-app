import type { Config } from 'jest';

const config: Config = {
  projects: [
    {
      displayName: 'UNIT',
      rootDir: '.',
      roots: ['<rootDir>/apps'],
      testRegex: '.*\\.unit\\.test\\.ts$',
      moduleFileExtensions: ['js', 'json', 'ts'],
      testEnvironment: 'node',
      transform: {
        '^.+\\.(t|j)s$': 'ts-jest',
      },
      moduleNameMapper: {
        '^shared/(.*)$': '<rootDir>/shared/$1',
        // marked ships ESM for `import`; Jest runs CommonJS, so it gets the UMD build.
        '^marked$': '<rootDir>/node_modules/marked/lib/marked.umd.js',
      },
    },
    {
      displayName: 'INTEGRATION',
      rootDir: '.',
      roots: ['<rootDir>/apps'],
      testRegex: '.*\\.int\\.test\\.ts$',
      globalSetup: '<rootDir>/tests/setup.ts',
      globalTeardown: '<rootDir>/tests/teardown.ts',
      testEnvironment: 'node',
      moduleFileExtensions: ['js', 'json', 'ts'],
      transform: {
        '^.+\\.(t|j)s$': 'ts-jest',
      },
      moduleNameMapper: {
        '^shared/(.*)$': '<rootDir>/shared/$1',
      },
    },
    {
      displayName: 'E2E',
      rootDir: '.',
      roots: ['<rootDir>/apps'],
      testRegex: '.*\\.e2e\\.test\\.ts$',
      globalSetup: '<rootDir>/tests/setup.ts',
      globalTeardown: '<rootDir>/tests/teardown.ts',
      testEnvironment: 'node',
      moduleFileExtensions: ['js', 'json', 'ts'],
      transform: {
        '^.+\\.(t|j)s$': 'ts-jest',
      },
      moduleNameMapper: {
        '^shared/(.*)$': '<rootDir>/shared/$1',
      },
    },
  ],
};
export default config;
