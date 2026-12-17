import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const sourceDir = fileURLToPath(new URL('../src', import.meta.url));
const sourceFiles = readdirSync(sourceDir).filter((name) => name.endsWith('.ts'));
const sourceText = sourceFiles
  .map((name) => readFileSync(join(sourceDir, name), 'utf8'))
  .join('\n');

describe('packages/ai 依赖与信息边界', () => {
  it('源码只允许依赖 @mahjong/core 与本地相对模块', () => {
    const imports = [...sourceText.matchAll(/from\s+['"]([^'"]+)['"]/g)].map((match) => match[1]!);
    expect(imports.length, '应存在模块导入').toBeGreaterThan(0);
    for (const specifier of imports) {
      expect(
        specifier === '@mahjong/core' || specifier.startsWith('./'),
        `不允许的依赖：${specifier}`,
      ).toBe(true);
    }
  });

  it('源码不得访问时钟、随机源、DOM/Node 或房间/网络模块', () => {
    const forbidden = [
      /Math\.random\s*\(/,
      /Date\.now\s*\(/,
      /new\s+Date\s*\(/,
      /performance\.now\s*\(/,
      /setTimeout\s*\(/,
      /setInterval\s*\(/,
      /\bwindow\b/,
      /\bdocument\b/,
      /\bprocess\b/,
      /from\s+['"]@mahjong\/room['"]/,
      /from\s+['"]@mahjong\/protocol['"]/,
      /from\s+['"]node:/,
    ];
    for (const pattern of forbidden) {
      expect(pattern.test(sourceText), `不应出现 ${pattern.toString()}`).toBe(false);
    }
  });

  it('源码不得接收完整 GameState，并已实现困难档', () => {
    expect(/\bGameState\b/.test(sourceText), 'AI 不应引用 GameState').toBe(false);
    expect(sourceText, '困难档应已接入 chooseAction').toContain('chooseHardAction');
  });
});
