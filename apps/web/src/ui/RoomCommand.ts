/** 执行会话命令（本地同步/在线异步）；抛错时由调用方转成中文错误横幅，成功返回 true。 */
export type RunCommand = (command: () => void | Promise<void>) => Promise<boolean>;
