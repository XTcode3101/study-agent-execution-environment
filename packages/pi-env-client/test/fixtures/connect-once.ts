// Chạy trong process con: kết nối một lần rồi in "ok". Dùng để kiểm connectEnv khi có proxy biến môi trường.
import { connectEnv } from "../../src/index.ts";

const c = await connectEnv({ url: process.env.URL as string, token: process.env.TOKEN as string, cwd: process.env.CWD as string });
await c.close();
console.log("ok");
