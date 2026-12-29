import { httpEnv, load } from './config/env.js'
import { start } from './runtime.js'
await start(load(httpEnv))
