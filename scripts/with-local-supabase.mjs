import { spawn, spawnSync } from 'node:child_process';

const status = spawnSync('pnpm', ['dlx', 'supabase@2.115.0', 'status', '-o', 'env'], {
  encoding: 'utf8',
});

if (status.status !== 0) {
  process.stderr.write(status.stderr);
  process.exit(status.status ?? 1);
}

const values = Object.fromEntries(
  status.stdout
    .split('\n')
    .map((line) => line.match(/^([A-Z_]+)="?(.*?)"?$/))
    .filter((match) => match)
    .map((match) => [match[1], match[2]]),
);

const publishableKey = values.PUBLISHABLE_KEY ?? values.ANON_KEY;

if (!values.API_URL || !publishableKey) {
  throw new Error('Local Supabase API_URL and publishable key are unavailable.');
}

const storageKey = values.SECRET_KEY ?? values.SERVICE_ROLE_KEY;

if (values.DB_URL && storageKey) {
  const vault = spawnSync('psql', [
    values.DB_URL,
    '--no-psqlrc',
    '--quiet',
    '--set', 'ON_ERROR_STOP=1',
    '--set', 'project_url=http://kong:8000',
    '--set', `secret_key=${storageKey}`,
  ], {
    encoding: 'utf8',
    input: [
      "select vault.update_secret(id, :'project_url') from vault.secrets where name = 'project_url';",
      "select vault.create_secret(:'project_url', 'project_url') where not exists (select 1 from vault.secrets where name = 'project_url');",
      "select vault.update_secret(id, :'secret_key') from vault.secrets where name = 'secret_key';",
      "select vault.create_secret(:'secret_key', 'secret_key') where not exists (select 1 from vault.secrets where name = 'secret_key');",
    ].join('\n'),
  });

  if (vault.status !== 0) {
    process.stderr.write(vault.stderr);
    process.exit(vault.status ?? 1);
  }
}

const [command, ...args] = process.argv.slice(2);

if (!command) {
  throw new Error('A command is required.');
}

const child = spawn(command, args, {
  env: {
    ...process.env,
    LEXYNC_SUPABASE_PUBLISHABLE_KEY: publishableKey,
    LEXYNC_SUPABASE_URL: values.API_URL,
    LEXYNC_SUPABASE_DB_URL: values.DB_URL,
    WXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: publishableKey,
    WXT_PUBLIC_SUPABASE_URL: values.API_URL,
    WXT_PUBLIC_WEB_URL: 'http://127.0.0.1:3000',
    NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: publishableKey,
    NEXT_PUBLIC_SUPABASE_URL: values.API_URL,
    LEXYNC_EMBEDDING_PROVIDER: 'deterministic',
    LEXYNC_GENERATION_PROVIDER: 'deterministic',
  },
  stdio: 'inherit',
});

child.on('exit', (code, signal) => {
  if (signal) {
    process.kill(process.pid, signal);
  } else {
    process.exit(code ?? 1);
  }
});
