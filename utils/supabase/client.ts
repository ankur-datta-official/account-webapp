import { createBrowserClient } from '@supabase/ssr';
import type { AuthChangeEvent, Session, User } from '@supabase/supabase-js';

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
const supabaseKey = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;

export const createClient = () =>
  createBrowserClient(supabaseUrl!, supabaseKey!);

export const getCurrentUser = async (): Promise<User | null> => {
  const supabase = createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  return user;
};

export const signInWithPassword = async (email: string, password: string) => {
  const supabase = createClient();

  return supabase.auth.signInWithPassword({
    email,
    password,
  });
};

export const signOut = async () => {
  const supabase = createClient();

  return supabase.auth.signOut();
};

export const onAuthStateChange = (
  callback: (
    event: AuthChangeEvent,
    session: Session | null,
    user: User | null,
  ) => void,
) => {
  const supabase = createClient();

  return supabase.auth.onAuthStateChange((event, session) => {
    callback(event, session, session?.user ?? null);
  });
};
