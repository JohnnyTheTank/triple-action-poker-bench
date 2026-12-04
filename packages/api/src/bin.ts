import dotenv from 'dotenv';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApiServer } from './server.js';

function findRepoRoot(startDir: string): string {
  let cur = startDir;
  for (let i = 0; i < 6; i++) {
    if (fs.existsSync(path.join(cur, 'pnpm-workspace.yaml'))) return cur;
    const parent = path.dirname(cur);
    if (parent === cur) break;
    cur = parent;
  }
  return startDir;
}

const moduleDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = findRepoRoot(moduleDir);

dotenv.config({ path: path.join(repoRoot, '.env') });
dotenv.config();

const port = Number(process.env.API_PORT ?? 4500);
const host = process.env.API_HOST ?? '127.0.0.1';
const rawRunsDir = process.env.RUNS_DIR ?? './runs';
const runsDir = path.isAbsolute(rawRunsDir) ? rawRunsDir : path.resolve(repoRoot, rawRunsDir);

const app = await createApiServer({ runsDir, logger: true });

await app.listen({ port, host });
console.log(`Triple Action Poker API listening at http://${host}:${port} (OpenAPI docs: http://${host}:${port}/docs)`);
console.log(`Reading benchmark runs from: ${runsDir}`);
