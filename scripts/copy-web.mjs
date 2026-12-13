// Kopierar webbappen till www/ så att Capacitor kan lägga in den i Android-appen.
import { mkdirSync, copyFileSync, rmSync, readdirSync } from 'node:fs';
const files = ['index.html', 'sw.js', 'manifest.webmanifest', 'icon-192.png', 'icon-512.png', 'icon-maskable-512.png', 'apple-touch-icon.png', 'fig3d.min.js', 'models/man.glb', 'models/kvinna.glb',
  ...readdirSync('assets/twin').map(f => `assets/twin/${f}`)];
rmSync('www', { recursive: true, force: true });
mkdirSync('www/models', { recursive: true });
mkdirSync('www/assets/twin', { recursive: true });
for (const f of files) copyFileSync(f, `www/${f}`);
console.log(`Kopierade ${files.length} filer till www/`);
