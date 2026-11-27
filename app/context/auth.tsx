import React, { createContext, useContext, useState, useEffect, useCallback, useRef } from 'react';
import * as SecureStore from 'expo-secure-store';
import { router } from 'expo-router';
import { useAuth as useClerkAuth, useUser as useClerkUser } from '@clerk/expo';

export interface User {
  id: string;
  email: string;
  created_at: string;
}

interface AuthContextType {
  token: string | null;
  user: User | null;
  loading: boolean;
  getToken: () => Promise<string | null>;
  signIn: (token: string, user: User) => Promise<void>;
  signUp: (token: string, user: User) => Promise<void>;
  signOut: () => Promise<void>;
}

const AuthContext = createContext<AuthContextType | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [token, setToken] = useState<string | null>(null);
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);

  const { isLoaded, isSignedIn, sessionId, getToken: getClerkToken, signOut: clerkSignOut } = useClerkAuth();
  const { user: clerkUser, isLoaded: isUserLoaded } = useClerkUser();

  // Keep a ref to the latest getClerkToken to avoid stale closures
  const getClerkTokenRef = useRef(getClerkToken);
  getClerkTokenRef.current = getClerkToken;

  const isSignedInRef = useRef(isSignedIn);
  isSignedInRef.current = isSignedIn;

  const tokenRef = useRef(token);
  tokenRef.current = token;

  // On-demand fresh token retriever (handles Clerk ~60s token expiration dynamically)
  const getFreshToken = useCallback(async (): Promise<string | null> => {
    if (isSignedInRef.current) {
      try {
        const freshClerkToken = await getClerkTokenRef.current();
        if (freshClerkToken) {
          setToken(freshClerkToken);
          return freshClerkToken;
        }
      } catch (err) {
        console.error('Failed to get fresh Clerk token:', err);
      }
    }

    if (tokenRef.current) {
      return tokenRef.current;
    }

    try {
      const stored = await SecureStore.getItemAsync('user_token');
      if (stored) {
        setToken(stored);
        return stored;
      }
    } catch (err) {
      console.error('Failed to get stored token:', err);
    }

    return null;
  }, []);

  useEffect(() => {
    // Wait until Clerk is fully initialized before resolving auth state
    if (!isLoaded || (isSignedIn && !isUserLoaded)) {
      return;
    }

    let isMounted = true;

    async function loadStoredAuth() {
      try {
        if (isSignedIn) {
          const clerkToken = await getClerkToken();
          if (clerkToken && isMounted) {
            setToken(clerkToken);
            if (clerkUser) {
              setUser({
                id: clerkUser.id || '',
                email: clerkUser.primaryEmailAddress?.emailAddress || '',
                created_at: clerkUser.createdAt ? new Date(clerkUser.createdAt).toISOString() : new Date().toISOString(),
              });
            }
            setLoading(false);
            return;
          }
        }

        const storedToken = await SecureStore.getItemAsync('user_token');
        const storedUser = await SecureStore.getItemAsync('user_profile');
        if (storedToken && storedUser && isMounted) {
          setToken(storedToken);
          setUser(JSON.parse(storedUser));
        } else if (isMounted) {
          setToken(null);
          setUser(null);
        }
      } catch (e) {
        console.error('Failed to load stored auth session:', e);
      } finally {
        if (isMounted) {
          setLoading(false);
        }
      }
    }

    loadStoredAuth();

    return () => {
      isMounted = false;
    };
  }, [isLoaded, isUserLoaded, isSignedIn, sessionId, clerkUser]);

  const signIn = async (newToken: string, newUser: User) => {
    setToken(newToken);
    setUser(newUser);
    await SecureStore.setItemAsync('user_token', newToken);
    await SecureStore.setItemAsync('user_profile', JSON.stringify(newUser));
  };

  const signUp = async (newToken: string, newUser: User) => {
    await signIn(newToken, newUser);
  };

  const signOut = async () => {
    if (isSignedIn) {
      try {
        await clerkSignOut();
      } catch (e) {
        console.error('Error signing out of Clerk:', e);
      }
    }
    setToken(null);
    setUser(null);
    await SecureStore.deleteItemAsync('user_token');
    await SecureStore.deleteItemAsync('user_profile');
    router.replace('/(auth)/signin');
  };

  return (
    <AuthContext.Provider value={{ token, user, loading, getToken: getFreshToken, signIn, signUp, signOut }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
}

// Required by expo-router for files inside the app/ directory
export default AuthProvider;
