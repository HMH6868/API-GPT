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
import { AuthDialog } from "@/components/auth-dialog";
import {
  getAdminBalance,
  getCart,
  getHealth,
  getMe,
  logout as apiLogout,
} from "@/lib/api";
import type {
  CartResponse,
  HealthResponse,
  ResellBalance,
  UserPublic,
} from "@/lib/types";

export interface OpenAuthDialogOptions {
  tab?: "login" | "register";
  nextPath?: string;
}

interface AppContextValue {
  user: UserPublic | null;
  authLoading: boolean;
  health: HealthResponse | null;
  adminBalance: ResellBalance | null;
  cart: CartResponse;
  cartOpen: boolean;
  setCartOpen: (open: boolean) => void;
  setCart: (cart: CartResponse) => void;
  authDialogOpen: boolean;
  setAuthDialogOpen: (open: boolean) => void;
  openAuthDialog: (options?: OpenAuthDialogOptions) => void;
  refreshUser: () => Promise<UserPublic | null>;
  refreshCart: () => Promise<void>;
  refreshAdminBalance: () => Promise<void>;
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
  const [adminBalance, setAdminBalance] = useState<ResellBalance | null>(null);
  const [cart, setCart] = useState<CartResponse>(EMPTY_CART);
  const [cartOpen, setCartOpen] = useState(false);
  const [authDialogOpen, setAuthDialogOpen] = useState(false);
  const [authDialogTab, setAuthDialogTab] = useState<"login" | "register">("login");
  const [authNextPath, setAuthNextPath] = useState<string | null>(null);
  const [authDialogKey, setAuthDialogKey] = useState(0);

  const openAuthDialog = useCallback((options?: OpenAuthDialogOptions) => {
    setAuthDialogTab(options?.tab ?? "login");
    setAuthNextPath(options?.nextPath ?? null);
    setAuthDialogKey((k) => k + 1);
    setAuthDialogOpen(true);
  }, []);

  const refreshCart = useCallback(async () => {
    try {
      const data = await getCart();
      setCart(data);
    } catch {
      setCart(EMPTY_CART);
    }
  }, []);

  const refreshAdminBalance = useCallback(async () => {
    try {
      const bal = await getAdminBalance();
      setAdminBalance(bal);
    } catch {
      setAdminBalance(null);
    }
  }, []);

  const refreshUser = useCallback(async () => {
    try {
      const me = await getMe();
      setUser(me);
      if (me) {
        await refreshCart();
        if (me.role === "admin") {
          await refreshAdminBalance();
        } else {
          setAdminBalance(null);
        }
      } else {
        setCart(EMPTY_CART);
        setAdminBalance(null);
      }
      return me;
    } catch {
      setUser(null);
      setCart(EMPTY_CART);
      setAdminBalance(null);
      return null;
    } finally {
      setAuthLoading(false);
    }
  }, [refreshCart, refreshAdminBalance]);

  const logout = useCallback(async () => {
    try {
      await apiLogout();
    } finally {
      setUser(null);
      setCart(EMPTY_CART);
      setAdminBalance(null);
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
          if (me.role === "admin") {
            try {
              const bal = await getAdminBalance();
              if (active) setAdminBalance(bal);
            } catch {
              if (active) setAdminBalance(null);
            }
          } else {
            setAdminBalance(null);
          }
        } else {
          setCart(EMPTY_CART);
          setAdminBalance(null);
        }
      } catch {
        if (active) {
          setUser(null);
          setCart(EMPTY_CART);
          setAdminBalance(null);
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
      adminBalance,
      cart,
      cartOpen,
      setCartOpen,
      setCart,
      authDialogOpen,
      setAuthDialogOpen,
      openAuthDialog,
      refreshUser,
      refreshCart,
      refreshAdminBalance,
      logout,
    }),
    [
      user,
      authLoading,
      health,
      adminBalance,
      cart,
      cartOpen,
      authDialogOpen,
      openAuthDialog,
      refreshUser,
      refreshCart,
      refreshAdminBalance,
      logout,
    ]
  );

  return (
    <AppContext.Provider value={value}>
      {children}
      <AuthDialog
        open={authDialogOpen}
        onOpenChange={setAuthDialogOpen}
        defaultTab={authDialogTab}
        nextPath={authNextPath}
        instanceKey={authDialogKey}
        health={health}
        refreshUser={refreshUser}
      />
    </AppContext.Provider>
  );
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
      defaultTheme="dark"
      enableSystem={false}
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
