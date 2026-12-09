// Drukt de ingestelde poort af (gebruikt door de .app-starter). Maakt de config aan als die nog niet bestaat.
import { paths, ensureDirs } from './paths.js';
import { loadConfig } from './config.js';

const p = paths();
ensureDirs(p);
process.stdout.write(String(loadConfig(p).port));
