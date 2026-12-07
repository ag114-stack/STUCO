// Supabase project URL handling shared by the client factory and the Edge invoker.

/** Strips trailing slashes and checks the URL is absolute http(s) (API Part 1 §1.1). */
export function normaliseSupabaseUrl(url: unknown): string {
  if (typeof url !== "string" || !/^https?:\/\/[^\s/?#]+(\/[^\s?#]*)?$/.test(url)) {
    throw new TypeError("Supabase URL must be an absolute http(s) URL.");
  }
  return url.replace(/\/+$/, "");
}
