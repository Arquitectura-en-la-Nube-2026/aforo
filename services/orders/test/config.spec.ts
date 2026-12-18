import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { loadConfig } from '../src/config/config';

const parseEnv = (file: string) =>
  Object.fromEntries(
    readFileSync(file, 'utf8')
      .split(/\r?\n/)
      .filter((l) => l && !l.startsWith('#'))
      .map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]),
  );

describe('config', () => {
  const env = parseEnv(join(__dirname, '..', '.env.example'));

  it('loads .env.example with the agreed resilience parameters', () => {
    const c = loadConfig(env);
    expect(c.http).toEqual({ connectTimeoutMs: 500, responseTimeoutMs: 2000 });
    expect(c.resilience).toMatchObject({ failureThreshold: 5, resetTimeoutMs: 30000, retryMaxAttempts: 3 });
  });

  it('fails fast when a required variable is missing', () => {
    const { DATABASE_URL: _omit, ...rest } = env;
    expect(() => loadConfig(rest)).toThrow('DATABASE_URL');
  });

  it('takes serviceVersion from the Cloud Run revision name, "local" when unset', () => {
    expect(loadConfig(env).serviceVersion).toBe('local');
    expect(loadConfig({ ...env, K_REVISION: 'aforo-orders-00042-abc' }).serviceVersion).toBe('aforo-orders-00042-abc');
  });
});

describe('config: T1 deadline flag', () => {
  const env = parseEnv(join(__dirname, '..', '.env.example'));

  it('defaults to off with the documented budget', () => {
    expect(loadConfig(env).deadline).toEqual({ enabled: false, budgetMs: 4500, minRemainingMs: 300, safetyMarginMs: 100 });
  });
  it('parses on and rejects other values', () => {
    expect(loadConfig({ ...env, DEADLINE_PROPAGATION: 'on' }).deadline.enabled).toBe(true);
    expect(() => loadConfig({ ...env, DEADLINE_PROPAGATION: 'yes' })).toThrow('DEADLINE_PROPAGATION');
  });
});

describe("config: T1' DEADLINE_INTO_INVENTORY flag", () => {
  const env = parseEnv(join(__dirname, '..', '.env.example'));

  it('defaults to off and is independent of DEADLINE_PROPAGATION', () => {
    expect(loadConfig(env).deadlineIntoInventory).toBe(false);
    const c = loadConfig({ ...env, DEADLINE_INTO_INVENTORY: 'on' });
    expect(c.deadlineIntoInventory).toBe(true);
    expect(c.deadline.enabled).toBe(false);
    expect(loadConfig({ ...env, DEADLINE_PROPAGATION: 'on' }).deadlineIntoInventory).toBe(false);
  });
  it('rejects other values', () => {
    expect(() => loadConfig({ ...env, DEADLINE_INTO_INVENTORY: 'yes' })).toThrow('DEADLINE_INTO_INVENTORY');
  });
});
