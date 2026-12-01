"use client";

import { useEffect, useState, type ReactNode } from "react";
import { persistor, store } from "./store";
import { Provider } from "react-redux";
import { PersistGate } from "redux-persist/integration/react";

export function Providers({ children }: { children: ReactNode }) {
  const [mounted, setMounted] = useState(false);
  useEffect(() => { setMounted(true); }, []);

  return (
    <Provider store={store}>
      {mounted ? (
        persistor ? (
          <PersistGate loading={null} persistor={persistor}>
            {children}
          </PersistGate>
        ) : children
      ) : null}
    </Provider>
  );
}
