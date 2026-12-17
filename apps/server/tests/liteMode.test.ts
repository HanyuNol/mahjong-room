import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { createMahjongServer } from '../src/server';

describe('精简部署模式（无账号/云端战绩）', () => {
  it('accountsEnabled=false 时跳过 SQLite 打开，不因数据库路径异常启动失败', () => {
    const dir = mkdtempSync(join(tmpdir(), 'mahjong-lite-'));
    const blocker = join(dir, 'not-a-directory');
    writeFileSync(blocker, 'x');
    try {
      const server = createMahjongServer({
        accountsEnabled: false,
        webDistPath: null,
        dbPath: join(blocker, 'mahjong.sqlite'),
      });
      expect(server).toBeTruthy();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
