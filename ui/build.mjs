import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import esbuild from 'esbuild';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');

const template = readFileSync(path.join(__dirname, 'src', 'template.html'), 'utf8');
const css = readFileSync(path.join(__dirname, 'src', 'styles.css'), 'utf8');

const bundled = await esbuild.build({
  entryPoints: [path.join(__dirname, 'src', 'app.js')],
  bundle: true,
  write: false,
  format: 'esm',
  platform: 'browser',
  target: ['es2022'],
  minify: true,
});

const jsCode = bundled.outputFiles[0].text.replace(/<\/script/gi, '<\\/script');
const html = template
  .replace('<!-- __STYLES__ -->', () => `<style>\n${css}\n</style>`)
  .replace('<!-- __SCRIPT__ -->', () => `<script type="module">\n${jsCode}\n</script>`);

const outPath = path.join(rootDir, 'ui', 'app.html');
writeFileSync(outPath, html, 'utf8');

const byteSize = Buffer.byteLength(html, 'utf8');
if (!html.trim() || byteSize >= 10 * 1024 * 1024) {
  throw new Error(`Invalid ui/app.html size: ${byteSize} bytes.`);
}
console.log(`Built ${outPath} (${byteSize} bytes)`);
