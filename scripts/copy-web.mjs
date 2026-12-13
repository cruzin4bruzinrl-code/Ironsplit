// Kopierar webbappen till www/ så att Capacitor kan lägga in den i Android-appen.
import { mkdirSync, copyFileSync, rmSync, readdirSync } from 'node:fs';
const files = ['index.html', 'sw.js', 'manifest.webmanifest', 'icon-192.png', 'icon-512.png', 'icon-maskable-512.png', 'apple-touch-icon.png', 'fig3d.min.js', 'models/man.glb', 'models/kvinna.glb',
  ...['twin', 'icon', 'scene', 'fonts'].flatMap(d => readdirSync(`assets/${d}`).map(f => `assets/${d}/${f}`)),
  ...readdirSync('models/gym').map(f => `models/gym/${f}`)];  // gymredskapen i övningarna, annars saknas de i Android-appen
rmSync('www', { recursive: true, force: true });
mkdirSync('www/models/gym', { recursive: true });
for (const d of ['twin', 'icon', 'scene', 'fonts']) mkdirSync(`www/assets/${d}`, { recursive: true });
for (const f of files) copyFileSync(f, `www/${f}`);
console.log(`Kopierade ${files.length} filer till www/`);
