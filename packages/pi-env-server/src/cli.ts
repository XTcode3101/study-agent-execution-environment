#!/usr/bin/env node
import { homedir } from "node:os";
import { join } from "node:path";
import { createEnvServer } from "./server.ts";
import { loadOrCreateToken } from "./token.ts";

const port = Number(process.env.PI_ENV_PORT || 7031);
const bind = process.env.PI_ENV_BIND || "0.0.0.0";
const home = process.env.PI_ENV_HOME || join(homedir(), ".pi-env-server");

const { token, created } = loadOrCreateToken(home, { rotate: process.argv.includes("--rotate-token") });
if (created) console.log(`env-token: ${token}`);

const server = createEnvServer({ token });
server.on("daemon-start", (ip, pid) => console.log(`${ip} → daemon pid ${pid}`));
server.listen(port, bind, () => console.log(`pi-env-server nghe ${bind}:${port}`));
