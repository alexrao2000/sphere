import { backfillChatTraces } from '../server/telemetry/backfill.ts';

const { DATABASE_PATH, SPHERE_TRACE_FILE, LANGFUSE_PUBLIC_KEY, LANGFUSE_SECRET_KEY, LANGFUSE_BASE_URL, LANGFUSE_HOST } = process.env;
const filename = process.argv[2] || SPHERE_TRACE_FILE || (DATABASE_PATH || '.data/salesroom.sqlite') + '.traces.jsonl';

try {
  if (!LANGFUSE_PUBLIC_KEY || !LANGFUSE_SECRET_KEY) throw new Error('Set both Langfuse project keys to replay local traces.');
  const result = await backfillChatTraces(filename, {
    url: LANGFUSE_BASE_URL || LANGFUSE_HOST || 'https://cloud.langfuse.com',
    publicKey: LANGFUSE_PUBLIC_KEY, secretKey: LANGFUSE_SECRET_KEY,
  });
  console.log(`Verified ${result.traces} chat traces in Langfuse. Uploaded ${result.uploaded} missing observations.`);
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
}
