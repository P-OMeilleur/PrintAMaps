// Inline all libraries so the app is one self-contained HTML file.
const fs = require('fs');
const r = (p) => fs.readFileSync(__dirname + '/node_modules/' + p, 'utf8');
const libs = [
  'leaflet/dist/leaflet.js',
  'earcut/dist/earcut.min.js',
  'fflate/umd/index.js',
  'three/build/three.min.js',
  'three/examples/js/controls/OrbitControls.js',
].map((p) => `<script>/* ${p} */\n${r(p).replace(/<\/script/gi, '<\\/script')}\n</script>`).join('\n');
let html = fs.readFileSync(__dirname + '/src/index.html', 'utf8');
html = html.replace('/*LEAFLET_CSS*/', () => r('leaflet/dist/leaflet.css'))
  .replace('<!--LIBS-->', () => libs)
  .replace('/*APP_JS*/', () => fs.readFileSync(__dirname + '/src/dxf.js', 'utf8') + '\n' + fs.readFileSync(__dirname + '/src/app.js', 'utf8'));
fs.mkdirSync(__dirname + '/dist', { recursive: true });
fs.writeFileSync(__dirname + '/dist/index.html', html);
console.log('dist/index.html', (html.length / 1024).toFixed(0) + ' KB');
