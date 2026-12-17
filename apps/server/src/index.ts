import { listen } from '@colyseus/tools';
import { createMahjongServer } from './server';

const port = Number(process.env.PORT ?? 2567);
const server = createMahjongServer();

await listen(server, port);
console.log(`[server] 已启动：http://127.0.0.1:${port}`);
