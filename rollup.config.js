import typescript from '@rollup/plugin-typescript';
import resolve from '@rollup/plugin-node-resolve';
import commonjs from '@rollup/plugin-commonjs';
import dts from 'rollup-plugin-dts';

const external = [
  'axios', // Keep external - consumers likely have their own axios instance
  'zod',
  'react', // Optional peer dependency of the `react` subpath
  // Bundle these smaller dependencies so consumers don't need to install them
  // 'crypto-js',  // Bundled - implementation detail
  // 'p-retry',    // Bundled - implementation detail
  // 'uuid',       // Bundled - implementation detail
];

const entries = [
  { input: 'src/index.ts', name: 'index' },
  { input: 'src/react/index.ts', name: 'react' },
];

export default entries.flatMap(({ input, name }) => [
  // ES Module build
  {
    input,
    output: {
      file: `dist/${name}.mjs`,
      format: 'es',
      sourcemap: true,
    },
    external,
    plugins: [
      resolve({
        preferBuiltins: false,
        resolveOnly: [], // Resolve all modules from node_modules for bundling
      }),
      commonjs(),
      typescript({
        tsconfig: './tsconfig.json',
        declaration: false,
        declarationMap: false,
        module: 'esnext',
      }),
    ],
  },
  // CommonJS build
  {
    input,
    output: {
      file: `dist/${name}.cjs`,
      format: 'cjs',
      sourcemap: true,
      exports: 'named',
    },
    external,
    plugins: [
      resolve({
        preferBuiltins: false,
        resolveOnly: [], // Resolve all modules from node_modules for bundling
      }),
      commonjs(),
      typescript({
        tsconfig: './tsconfig.json',
        declaration: false,
        declarationMap: false,
        module: 'esnext',
      }),
    ],
  },
  // TypeScript declarations
  {
    input,
    output: [
      { file: `dist/${name}.d.ts`, format: 'es' },
      { file: `dist/${name}.d.mts`, format: 'es' },
      { file: `dist/${name}.d.cts`, format: 'es' },
    ],
    external,
    plugins: [dts()],
  },
]);
