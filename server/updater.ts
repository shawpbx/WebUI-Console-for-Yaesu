import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);
const APP_DIR = process.cwd();
const NPM_CACHE_DIR = path.join(APP_DIR, '.npm-cache');

export interface UpdateStatus {
  gitAvailable: boolean;
  branch: string;
  currentCommit: string;
  commitMessage: string;
  commitsBehind: number;
  updateAvailable: boolean;
  inProgress: boolean;
  lastOutput: string;
  error: string | null;
}

let updateInProgress = false;
let lastOutputLog = '';

async function runCmd(
  bin: 'git' | 'npm',
  args: string[],
  timeoutMs = 120_000,
  extraEnv?: Record<string, string | undefined>
): Promise<{ stdout: string; stderr: string }> {
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    npm_config_cache: NPM_CACHE_DIR,
    GIT_TERMINAL_PROMPT: '0',
    ...extraEnv,
  };
  if (extraEnv && 'NODE_ENV' in extraEnv && extraEnv.NODE_ENV === undefined) {
    delete env.NODE_ENV;
  }

  const { stdout, stderr } = await execFileAsync(bin, args, {
    cwd: APP_DIR,
    timeout: timeoutMs,
    maxBuffer: 4 * 1024 * 1024,
    env,
  });
  return { stdout: stdout.trim(), stderr: stderr.trim() };
}

export async function checkUpdateStatus(): Promise<UpdateStatus> {
  try {
    await runCmd('git', ['rev-parse', '--is-inside-work-tree'], 5000);
  } catch {
    return {
      gitAvailable: false,
      branch: 'unknown',
      currentCommit: 'local',
      commitMessage: 'Not a git clone (run git clone on Raspberry Pi for 1-click updates)',
      commitsBehind: 0,
      updateAvailable: false,
      inProgress: updateInProgress,
      lastOutput: lastOutputLog,
      error: null,
    };
  }

  let branch = 'main';
  let currentCommit = 'unknown';
  let commitMessage = '';
  let commitsBehind = 0;
  let error: string | null = null;

  try {
    branch = (await runCmd('git', ['rev-parse', '--abbrev-ref', 'HEAD'], 5000)).stdout;
    currentCommit = (await runCmd('git', ['rev-parse', '--short', 'HEAD'], 5000)).stdout;
    commitMessage = (await runCmd('git', ['log', '-1', '--format=%s'], 5000)).stdout;

    try {
      await runCmd('git', ['fetch', '--quiet', 'origin'], 20_000);
      const countRes = await runCmd('git', ['rev-list', '--count', 'HEAD..@{u}'], 5000);
      commitsBehind = parseInt(countRes.stdout, 10) || 0;
    } catch (fetchErr) {
      const msg = fetchErr instanceof Error ? fetchErr.message : String(fetchErr);
      if (msg.includes('Read-only file system') || msg.includes('Permission denied')) {
        error = 'Service directory is read-only. Re-run sudo bash install.sh once to enable in-app self-updates.';
      } else {
        error = `Could not reach origin remote: ${msg}`;
      }
    }
  } catch (err) {
    error = err instanceof Error ? err.message : String(err);
  }

  return {
    gitAvailable: true,
    branch,
    currentCommit,
    commitMessage,
    commitsBehind,
    updateAvailable: commitsBehind > 0,
    inProgress: updateInProgress,
    lastOutput: lastOutputLog,
    error,
  };
}

export async function runSelfUpdate(
  onBeforeRestart: () => Promise<void>
): Promise<{ ok: boolean; restarting: boolean; output: string; error?: string }> {
  if (updateInProgress) {
    return {
      ok: false,
      restarting: false,
      output: lastOutputLog,
      error: 'An update is already running.',
    };
  }

  updateInProgress = true;
  const lines: string[] = [];
  const log = (line: string) => {
    lines.push(line);
    lastOutputLog = lines.join('\n');
  };

  try {
    log('==> Checking git repository...');
    await runCmd('git', ['rev-parse', '--is-inside-work-tree'], 5000);

    log('==> Fetching latest commits from origin...');
    await runCmd('git', ['fetch', '--quiet', 'origin'], 30_000);

    log('==> Pulling updates (git pull --ff-only)...');
    const pullRes = await runCmd('git', ['pull', '--ff-only'], 45_000);
    if (pullRes.stdout) log(pullRes.stdout);

    log('==> Installing dependencies (npm install --include=dev)...');
    const npmRes = await runCmd(
      'npm',
      ['install', '--include=dev', '--no-audit', '--no-fund'],
      180_000,
      { NODE_ENV: undefined, npm_config_production: 'false' }
    );
    if (npmRes.stdout) log(npmRes.stdout);

    log('==> Building production frontend (npm run build)...');
    const buildRes = await runCmd('npm', ['run', 'build'], 180_000, {
      NODE_ENV: 'production',
    });
    if (buildRes.stdout) log(buildRes.stdout);

    // Ensure tsx runtime is present before exiting for systemd restart
    await fs.access(path.join(APP_DIR, 'node_modules', '.bin', 'tsx'));

    log('==> Update complete. Restarting service via systemd...');
    updateInProgress = false;

    setTimeout(async () => {
      try {
        await onBeforeRestart();
      } catch {
        // Proceed with exit regardless
      }
      process.exit(0);
    }, 800);

    return { ok: true, restarting: true, output: lastOutputLog };
  } catch (err) {
    updateInProgress = false;
    const rawMsg = err instanceof Error ? err.message : String(err);
    const friendly =
      rawMsg.includes('Read-only file system') || rawMsg.includes('EROFS')
        ? 'Service filesystem is read-only. Run "git pull && sudo bash install.sh" once over SSH to grant the service write access for future 1-click updates.'
        : rawMsg;
    log(`ERROR: ${friendly}`);
    return {
      ok: false,
      restarting: false,
      output: lastOutputLog,
      error: friendly,
    };
  }
}
