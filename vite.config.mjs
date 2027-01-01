/*
 * Settings for Vite, which serves the app during development and builds the published version.
 *
 * The only addition is a small plugin. Shaders are part of the JavaScript bundle as plain text, and more than half of
 * that text is comments. The plugin leaves them out of the build, so that explaining the code costs visitors nothing.
 * `npm run dev` keeps the full text, and with it the right line numbers in error messages of the shader compiler.
 */
import { readFile } from 'node:fs/promises';
import { defineConfig } from 'vite';

const SHADER_IMPORT = '.wgsl?raw';

const slimShaders = () => ({
  name: 'slim-shaders',
  apply: 'build',
  enforce: 'pre', // before Vite's own handling of ?raw
  async load(id) {
    if (!id.endsWith(SHADER_IMPORT)) {
      return null;
    }
    const code = await readFile(id.slice(0, -'?raw'.length), 'utf8');
    // WGSL has no strings, so everything that looks like a comment is one.
    const withoutComments = code.replace(/\/\*[\s\S]*?\*\/|\/\/.*/g, '');
    const lines = withoutComments.split('\n').map((line) => line.trim());
    return `export default ${JSON.stringify(lines.filter(Boolean).join('\n'))}`;
  },
});

// Three pages: the basin with its tap, the glass, and the soap bubbles.
const input = ['index.html', 'glass.html', 'bubble.html'];

export default defineConfig({ base: './', plugins: [slimShaders()], build: { rollupOptions: { input } } });
