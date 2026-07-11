/**
 * gstack comfyui CLI — local asset generation via an existing ComfyUI instance.
 *
 * Stateless like the design binary: each invocation submits a workflow,
 * polls for completion, and writes the resulting image to disk.
 */

import { generate } from "./generate";

function parseArgs(argv: string[]): {
  command: string;
  flags: Record<string, string | boolean>;
  params: string[];
} {
  const args = argv.slice(2); // skip bun/node and script path
  if (args.length === 0) {
    printUsage();
    process.exit(0);
  }

  const command = args[0];
  const flags: Record<string, string | boolean> = {};
  const params: string[] = [];

  for (let i = 1; i < args.length; i++) {
    const arg = args[i];
    if (arg === "--param") {
      const next = args[i + 1];
      if (!next) {
        console.error("--param requires a value (NodeTitle.field=value)");
        process.exit(2);
      }
      params.push(next);
      i++;
      continue;
    }
    if (arg.startsWith("--")) {
      const key = arg.slice(2);
      const next = args[i + 1];
      if (next && !next.startsWith("--")) {
        flags[key] = next;
        i++;
      } else {
        flags[key] = true;
      }
    }
  }

  return { command, flags, params };
}

function printUsage(): void {
  console.log("gstack comfyui — local asset generation via ComfyUI\n");
  console.log("Commands:");
  console.log("  generate --workflow <path.json> --out <path> [--param NodeTitle.field=value ...]");
  console.log("           [--host 127.0.0.1] [--port 8188] [--timeout 120]");
}

async function main(): Promise<void> {
  const { command, flags, params } = parseArgs(process.argv);

  if (command !== "generate") {
    console.error(`Unknown command: ${command}`);
    printUsage();
    process.exit(1);
  }

  const workflow = flags.workflow as string;
  const out = flags.out as string;
  if (!workflow || !out) {
    console.error("--workflow and --out are required");
    process.exit(1);
  }

  const result = await generate({
    workflow,
    out,
    params,
    host: flags.host as string | undefined,
    port: flags.port ? parseInt(flags.port as string, 10) : undefined,
    timeoutMs: flags.timeout ? parseInt(flags.timeout as string, 10) * 1000 : undefined,
  });

  console.log(JSON.stringify(result, null, 2));
}

main().catch((err) => {
  console.error(err.message || err);
  process.exit(1);
});
