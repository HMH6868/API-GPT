"use client";

import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from "react";
import { ThemeProvider } from "next-themes";
import { TooltipProvider } from "@/components/ui/tooltip";
import { Toaster } from "@/components/ui/sonner";
import {
  getCart,
  getHealth,
  getMe,
  logout as apiLogout,
} from "@/lib/api";
import type { CartResponse, HealthResponse, UserPublic } from "@/lib/types";

interface AppContextValue {
  user: UserPublic | null;
  authLoading: boolean;
  health: HealthResponse | null;
  cart: CartResponse;
  cartOpen: boolean;
  setCartOpen: (open: boolean) => void;
  setCart: (cart: CartResponse) => void;
  refreshUser: () => Promise<UserPublic | null>;
  refreshCart: () => Promise<void>;
  logout: () => Promise<void>;
}

const EMPTY_CART: CartResponse = {
  items: [],
  total_items: 0,
  total_retail_vnd: 0,
};

const AppContext = createContext<AppContextValue | null>(null);

function AppStateProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<UserPublic | null>(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [cart, setCart] = useState<CartResponse>(EMPTY_CART);
  const [cartOpen, setCartOpen] = useState(false);

  const refreshCart = useCallback(async () => {
    try {
      const data = await getCart();
      setCart(data);
    } catch {
      setCart(EMPTY_CART);
    }
  }, []);

  const refreshUser = useCallback(async () => {
    try {
      const me = await getMe();
      setUser(me);
      if (me) {
        await refreshCart();
      } else {
        setCart(EMPTY_CART);
      }
      return me;
    } catch {
      setUser(null);
      setCart(EMPTY_CART);
      return null;
    } finally {
      setAuthLoading(false);
    }
  }, [refreshCart]);

  const logout = useCallback(async () => {
    try {
      await apiLogout();
    } finally {
      setUser(null);
      setCart(EMPTY_CART);
      setCartOpen(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const h = await getHealth();
        if (active) setHealth(h);
      } catch {
        // Backend may not be online during static preview
      }
      try {
        const me = await getMe();
        if (!active) return;
        setUser(me);
        if (me) {
          try {
            const cartData = await getCart();
            if (active) setCart(cartData);
          } catch {
            if (active) setCart(EMPTY_CART);
          }
        } else {
          setCart(EMPTY_CART);
        }
      } catch {
        if (active) {
          setUser(null);
          setCart(EMPTY_CART);
        }
      } finally {
        if (active) setAuthLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  const value = useMemo<AppContextValue>(
    () => ({
      user,
      authLoading,
      health,
      cart,
      cartOpen,
      setCartOpen,
      setCart,
      refreshUser,
      refreshCart,
      logout,
    }),
    [user, authLoading, health, cart, cartOpen, refreshUser, refreshCart, logout]
  );

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
}

export function useApp() {
  const ctx = useContext(AppContext);
  if (!ctx) {
    throw new Error("useApp must be used within Providers");
  }
  return ctx;
}

export function Providers({ children }: { children: React.ReactNode }) {
  return (
    <ThemeProvider
      attribute="class"
      defaultTheme="system"
      enableSystem
      disableTransitionOnChange
    >
      <TooltipProvider>
        <AppStateProvider>
          {children}
          <Toaster position="bottom-right" />
        </AppStateProvider>
      </TooltipProvider>
    </ThemeProvider>
  );
}
