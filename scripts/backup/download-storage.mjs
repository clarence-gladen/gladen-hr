#!/usr/bin/env node
/**
 * Downloads every file in the HR app's Supabase Storage buckets (payslip PDFs,
 * employee documents) into a local folder. Called by backup-hr.sh.
 *
 * Usage:  SUPABASE_URL=... SUPABASE_SERVICE_KEY=... node download-storage.mjs <out-dir>
 */
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { createClient } from "@supabase/supabase-js";

const outDir = process.argv[2];
const { SUPABASE_URL, SUPABASE_SERVICE_KEY } = process.env;
if (!outDir || !SUPABASE_URL || !SUPABASE_SERVICE_KEY) {
  console.error("usage: SUPABASE_URL=... SUPABASE_SERVICE_KEY=... node download-storage.mjs <out-dir>");
  process.exit(2);
}

const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_KEY, {
  auth: { persistSession: false },
});

/** Lists all file paths under `prefix`, walking into sub-folders. */
async function listAll(bucket, prefix = "") {
  const files = [];
  for (let offset = 0; ; offset += 1000) {
    const { data, error } = await supabase.storage
      .from(bucket)
      .list(prefix, { limit: 1000, offset });
    if (error) throw new Error(`list ${bucket}/${prefix}: ${error.message}`);
    for (const entry of data) {
      const full = prefix ? `${prefix}/${entry.name}` : entry.name;
      // Folders come back without an id.
      if (entry.id === null) files.push(...(await listAll(bucket, full)));
      else files.push(full);
    }
    if (data.length < 1000) break;
  }
  return files;
}

const { data: buckets, error } = await supabase.storage.listBuckets();
if (error) throw new Error(`listBuckets: ${error.message}`);

let total = 0;
for (const bucket of buckets) {
  const files = await listAll(bucket.name);
  for (const file of files) {
    const { data, error: dlError } = await supabase.storage.from(bucket.name).download(file);
    if (dlError) throw new Error(`download ${bucket.name}/${file}: ${dlError.message}`);
    const dest = path.join(outDir, bucket.name, file);
    await mkdir(path.dirname(dest), { recursive: true });
    await writeFile(dest, Buffer.from(await data.arrayBuffer()));
  }
  console.log(`${bucket.name}: ${files.length} files`);
  total += files.length;
}
console.log(`storage total: ${total} files`);
