import { createClient } from "@supabase/supabase-js";

// Solo la clave ANON va al navegador. La seguridad real la imponen las políticas RLS.
export const supabase = createClient(
  import.meta.env.VITE_SUPABASE_URL as string,
  import.meta.env.VITE_SUPABASE_ANON_KEY as string,
);
