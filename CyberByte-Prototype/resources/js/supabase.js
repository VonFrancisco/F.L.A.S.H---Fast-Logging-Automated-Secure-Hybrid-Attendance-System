import { createClient } from
  'https://esm.sh/@supabase/supabase-js@2'

const supabaseUrl = 'https://uofyngkautjumefhqtds.supabase.co'

const supabaseKey = 'sb_publishable_V9AhD4bE_ESSo2cwv7zuig_5H_bp2i8'

export const supabase = createClient(
  supabaseUrl,
  supabaseKey
)