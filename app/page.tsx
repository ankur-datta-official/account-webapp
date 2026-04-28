import { redirect } from 'next/navigation';

import { createClient } from '@/utils/supabase/server';

export default async function Page() {
  const supabase = await createClient();
  const {
    data: { session },
  } = await supabase.auth.getSession();

  redirect(session?.access_token ? '/dashboard' : '/login');
}
