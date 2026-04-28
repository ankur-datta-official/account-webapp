'use client';

import {
  createContext,
  type ReactNode,
  useContext,
  useMemo,
  useState,
} from 'react';

import type { MeResponse } from '@/utils/api/me';

type AuthContextValue = {
  me: MeResponse;
  setMe: (me: MeResponse) => void;
};

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({
  children,
  initialMe,
}: {
  children: ReactNode;
  initialMe: MeResponse;
}) {
  const [me, setMe] = useState(initialMe);
  const value = useMemo(() => ({ me, setMe }), [me]);

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export const useAuthContext = () => {
  const context = useContext(AuthContext);

  if (!context) {
    throw new Error('useAuthContext must be used inside AuthProvider.');
  }

  return context;
};
