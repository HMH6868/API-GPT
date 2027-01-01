"use client";

import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from "react";
import dynamic from "next/dynamic";
import { ThemeProvider } from "next-themes";
import { TooltipProvider } from "@/components/ui/tooltip";
import { Toaster } from "@/components/ui/sonner";
import {
  getAdminBalance,
  getCart,
  getHealth,
  getMe,
  logout as apiLogout,
} from "@/lib/api";

const AuthDialog = dynamic(
  () => import("@/components/auth-dialog").then((m) => m.AuthDialog),
  { ssr: false }
);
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
        if (me.role === "admin") {
          await Promise.allSettled([refreshCart(), refreshAdminBalance()]);
        } else {
          setAdminBalance(null);
          await refreshCart();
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
        const [healthRes, meRes] = await Promise.allSettled([
          getHealth(),
          getMe(),
        ]);
        if (!active) return;

        if (healthRes.status === "fulfilled") {
          setHealth(healthRes.value);
        }

        const me = meRes.status === "fulfilled" ? meRes.value : null;
        setUser(me);

        if (me) {
          const [cartRes, balRes] = await Promise.allSettled([
            getCart(),
            me.role === "admin"
              ? getAdminBalance()
              : Promise.resolve<ResellBalance | null>(null),
          ]);
          if (!active) return;
          setCart(cartRes.status === "fulfilled" ? cartRes.value : EMPTY_CART);
          setAdminBalance(balRes.status === "fulfilled" ? balRes.value : null);
        } else {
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
      {authDialogOpen && (
        <AuthDialog
          open={authDialogOpen}
          onOpenChange={setAuthDialogOpen}
          defaultTab={authDialogTab}
          nextPath={authNextPath}
          instanceKey={authDialogKey}
          health={health}
          refreshUser={refreshUser}
        />
      )}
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
