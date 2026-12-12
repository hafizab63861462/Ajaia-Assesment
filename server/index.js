import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { openDb } from './db.js';
import { createApp } from './app.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const db = openDb(process.env.DB_PATH || join(root, 'data', 'app.db'));
const app = createApp(db, { staticDir: join(root, 'client', 'dist') });
const port = Number(process.env.PORT) || 3001;
app.listen(port, () => console.log(`Ajaia Docs listening on http://localhost:${port}`));
