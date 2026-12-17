/** 使用运行环境安全随机数生成一局的 32 位无符号种子（仅本地运行时使用）。 */
export function createRuntimeSeed(): number {
  const cryptoApi = globalThis.crypto;
  if (!cryptoApi || typeof cryptoApi.getRandomValues !== 'function') {
    throw new Error('当前环境不支持安全随机数，无法生成牌局种子');
  }
  const buffer = new Uint32Array(1);
  cryptoApi.getRandomValues(buffer);
  return buffer[0]!;
}
