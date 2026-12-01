// Re-embeds every stored chunk with the current embedding model (EMBED_MODEL).
// Safe to re-run: chunks already tagged with the current model are skipped,
// so an interrupted run picks up where it stopped.

import { embed, EMBED_MODEL } from "../llm.js";
import { chunks } from "../db.js";

const BATCH = 64;
const stale = { embedModel: { $ne: EMBED_MODEL } };

const total = await chunks.countDocuments(stale);
console.log(`Re-embedding ${total} chunk(s) with ${EMBED_MODEL}...`);

let done = 0;
try {
  while (true) {
    const batch = await chunks
      .find(stale, { projection: { _id: 1, text: 1 } })
      .limit(BATCH)
      .toArray();
    if (!batch.length) break;

    const vectors = await embed(batch.map((d) => d.text));
    await chunks.bulkWrite(
      batch.map((d, i) => ({
        updateOne: {
          filter: { _id: d._id },
          update: { $set: { embedding: vectors[i], embedModel: EMBED_MODEL } },
        },
      })),
    );
    done += batch.length;
    console.log(`  ${done}/${total}`);
  }
  console.log("Done.");
} catch (err) {
  console.error(`Stopped after ${done}/${total}:`, err.message);
  console.error("Fix the problem and run again; finished chunks are skipped.");
  process.exitCode = 1;
} finally {
  process.exit(); // db.js keeps a Mongo connection open; exits with process.exitCode
}
