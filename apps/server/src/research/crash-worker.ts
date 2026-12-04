import { loadConfig } from "../config.ts";
import { openDb } from "../db/index.ts";
import { ResearchRuntime } from "./runtime.ts";
import { mockResearchModels } from "./check-support.ts";
const [dbPath, owner, runId] = process.argv.slice(2);
if (!dbPath || !owner || !runId)
  throw new Error("isolated fixture arguments required");
const { db } = openDb(dbPath);
const runtime = new ResearchRuntime({
  db,
  config: { ...loadConfig(), dbPath, deepseekApiKey: "fixture-no-network" },
  models: mockResearchModels({
    hang: true,
    onCall: () => process.stdout.write("MODEL_REQUEST_PENDING\n"),
  }),
});
await runtime.execute(owner, runId);
