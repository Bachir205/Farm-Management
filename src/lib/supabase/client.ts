// The app's one connection to its Supabase project.
// This import gives a phone the localStorage a browser already has, kept in
// the phone's own database. It must stay first.
import "expo-sqlite/localStorage/install";

import { createClient } from "@supabase/supabase-js";

// The tables and functions of the database, as TypeScript sees them. The file is
// remade from the hosted project with `npm run db:types` after each migration.
import type { Database } from "./database.types";
import { fetchWithPatience } from "./request-tools";

const url = process.env.EXPO_PUBLIC_SUPABASE_URL;
const publishableKey = process.env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY;

if (!url || !publishableKey) {
  throw new Error("The Supabase URL or the publishable key is missing. Copy .env.example to .env, fill in the two values and restart the development server.");
}

export const supabase = createClient<Database>(url, publishableKey, {
  auth: {
    // The session stays on the phone, so the user signs in once.
    storage: localStorage,
    persistSession: true,
    autoRefreshToken: true,
    // Signing in never comes back to the app through a web address.
    detectSessionInUrl: false,
  },
  global: { fetch: fetchWithPatience() },
});
