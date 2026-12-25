import { ToastContext } from "@/hooks/use-toast";
import { useCallback, useRef, useState, type ReactNode } from "react";

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toast, setToast] = useState<{ text: string; id: number } | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const showToast = useCallback((text: string) => {
    clearTimeout(timerRef.current);
    const id = Date.now();
    setToast({ text, id });
    timerRef.current = setTimeout(() => {
      setToast((current) => (current?.id === id ? null : current));
    }, 2600);
  }, []);

  return (
    <ToastContext.Provider value={{ showToast }}>
      {children}
      {toast && (
        <div role="status" className="fixed bottom-20 right-4 left-4 lg:bottom-6 lg:right-7 lg:left-auto z-50 animate-[fadeIn_0.2s_ease] rounded-[9px] border border-border-subtle bg-[#1a2233] px-4 py-[11px] text-[13px] text-white shadow-[0_8px_24px_rgba(0,0,0,0.4)]">
          {toast.text}
        </div>
      )}
    </ToastContext.Provider>
  );
}
