import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// Each test run's scratch folders (stores, profiles, e2e data dirs: everything made under os.tmpdir()) go in one
// folder for the run, removed when it ends. Without it every run left thousands behind and filled the disk.
// Set before the workers start, so they inherit it; used as globalSetup by vitest and Playwright.

export default function runTemp(): () => void {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vn-run-'));
  for (const key of ['TEMP', 'TMP', 'TMPDIR']) process.env[key] = dir;
  return () => {
    try {
      fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    } catch {
      // A file a closing process still holds: the next run's folder is separate anyway.
    }
  };
}
