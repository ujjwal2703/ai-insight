import { createClient } from "@supabase/supabase-js";

const supabaseUrl = "https://evdihlebwinklohdfjpk.supabase.co";
const supabaseAnonKey = "sb_publishable_BvexnDcwI2PB48tKu2rq-w_E8OnmUDZ";

export const supabase = createClient(supabaseUrl, supabaseAnonKey);
