// Creates every Supabase Storage bucket referenced across the backend and
// frontend, as fully public buckets (no RLS policies required).
// Usage: npx tsx scripts/createBuckets.ts
import "dotenv/config";
import { supabaseAdmin } from "../src/lib/supabase.js";

// Bucket names found via grep across PrimeSoftworks_GCRM_BE and PrimeSoftworks_GCRM:
//   - client-files       (generic client file uploads, via /api/upload)
//   - documents          (ad spend reports, via /api/upload)
//   - project-photos     (project cover photos, via /api/upload)
//   - contract-documents (generated contract PDFs, backend-only)
//   - avatars            (user avatars, direct Supabase client)
//   - chat-avatars       (chat avatars, direct Supabase client)
const BUCKETS = [
  "client-files",
  "documents",
  "project-photos",
  "contract-documents",
  "avatars",
  "chat-avatars",
];

async function main() {
  const { data: existing, error: listError } = await supabaseAdmin.storage.listBuckets();
  if (listError) {
    console.error("Failed to list buckets:", listError.message);
    process.exit(1);
  }
  const existingNames = new Set((existing || []).map((b) => b.name));

  for (const name of BUCKETS) {
    if (existingNames.has(name)) {
      console.log(`skip   ${name} (already exists)`);
      continue;
    }
    const { error } = await supabaseAdmin.storage.createBucket(name, {
      public: true,
    });
    if (error) {
      console.error(`FAILED ${name}: ${error.message}`);
      continue;
    }
    console.log(`created ${name}`);
  }
}

main();
