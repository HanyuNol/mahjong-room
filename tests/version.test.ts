import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

describe('项目版本真源', () => {
  it('根 VERSION 与 package.json 版本一致', () => {
    const root = resolve(import.meta.dirname, '..');
    const version = readFileSync(resolve(root, 'VERSION'), 'utf8').trim();
    const pkg = JSON.parse(readFileSync(resolve(root, 'package.json'), 'utf8')) as {
      version: string;
    };

    expect(version).toMatch(/^\d+\.\d+\.\d+$/);
    expect(pkg.version).toBe(version);
  });
});
