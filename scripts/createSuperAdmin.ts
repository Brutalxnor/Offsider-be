// Creates a super admin auth user + matching profiles row.
// Usage: npx tsx scripts/createSuperAdmin.ts
import "dotenv/config";
import { supabaseAdmin } from "../src/lib/supabase.js";

const EMAIL = "admin@gmail.com";
const PASSWORD = "12345678";
const FULL_NAME = "Super Admin";
const ROLE = "admin";

async function main() {
  const { data: authData, error: authError } =
    await supabaseAdmin.auth.admin.createUser({
      email: EMAIL,
      password: PASSWORD,
      email_confirm: true,
      user_metadata: {
        full_name: FULL_NAME,
        role: ROLE,
        additional_roles: [],
      },
    });

  if (authError || !authData.user) {
    console.error("Failed to create auth user:", authError?.message);
    process.exit(1);
  }

  console.log("Auth user created:", authData.user.id);

  const { error: profileError } = await supabaseAdmin
    .from("profiles")
    .upsert(
      {
        id: authData.user.id,
        email: EMAIL,
        full_name: FULL_NAME,
        role: ROLE,
        additional_roles: [],
        must_change_password: false,
        updated_at: new Date().toISOString(),
      },
      { onConflict: "id", ignoreDuplicates: false }
    );

  if (profileError) {
    console.error("Auth user created but profile upsert failed:", profileError.message);
    process.exit(1);
  }

  console.log("Super admin ready:");
  console.log("  email:   ", EMAIL);
  console.log("  password:", PASSWORD);
}

main();
