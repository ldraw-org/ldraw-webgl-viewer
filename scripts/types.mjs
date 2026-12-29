// The .d.ts files refer to each other without an extension, which projects with "moduleResolution": "nodenext" do not accept.
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';

const folder = 'dist/package';
for (const name of readdirSync(folder, { recursive: true }).filter((file) => file.endsWith('.d.ts'))) {
    const text = readFileSync(`${folder}/${name}`, 'utf8');
    writeFileSync(`${folder}/${name}`, text.replace(/((?:from|import)\s*\(?['"])(\.{1,2}\/[^'"]+?)(?:\.js)?(['"])/g, '$1$2.js$3'));
}
