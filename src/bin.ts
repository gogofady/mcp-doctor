import { runCli } from "./cli/program.js";

const code = await runCli(process.argv.slice(2));
process.exit(code);
