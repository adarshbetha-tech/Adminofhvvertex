import React, { createContext, useContext, useState, useCallback, useRef, useEffect } from "react";
import { CheckCircle2, AlertCircle, AlertTriangle, Info, X } from "lucide-react";

export type ToastType = "success" | "error" | "warning" | "info";

export interface ToastItem {
  id: string;
  type: ToastType;
  title?: string | undefined;
  message: string;
  duration?: number | undefined;
}

export interface ToastContextType {
  toasts: ToastItem[];
  addToast: (
    toast: Omit<ToastItem, "id"> | string,
    type?: ToastType,
    title?: string,
    duration?: number,
  ) => string;
  removeToast: (id: string) => void;
  success: (message: string, title?: string, duration?: number) => string;
  error: (message: string, title?: string, duration?: number) => string;
  warning: (message: string, title?: string, duration?: number) => string;
  info: (message: string, title?: string, duration?: number) => string;
}

const ToastContext = createContext<ToastContextType | null>(null);

let toastCounter = 0;

export function ToastProvider({ children }: { children: React.ReactNode }) {
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const timersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());

  const removeToast = useCallback((id: string) => {
    const timer = timersRef.current.get(id);
    if (timer) {
      clearTimeout(timer);
      timersRef.current.delete(id);
    }
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const addToast = useCallback(
    (
      toastOrMsg: Omit<ToastItem, "id"> | string,
      type: ToastType = "info",
      title?: string,
      duration = 4000,
    ): string => {
      const id = `toast-${Date.now()}-${++toastCounter}`;
      let newItem: ToastItem;

      if (typeof toastOrMsg === "string") {
        newItem = {
          id,
          type,
          title,
          message: toastOrMsg,
          duration,
        };
      } else {
        newItem = {
          id,
          type: toastOrMsg.type || "info",
          title: toastOrMsg.title,
          message: toastOrMsg.message,
          duration: toastOrMsg.duration ?? 4000,
        };
      }

      setToasts((prev) => {
        // Prevent immediate duplicates within 500ms
        const isDuplicate = prev.some(
          (t) => t.message === newItem.message && t.type === newItem.type,
        );
        if (isDuplicate) return prev;
        // Limit to 5 concurrent toasts to avoid screen clutter
        const next = [...prev, newItem];
        if (next.length > 5) {
          return next.slice(next.length - 5);
        }
        return next;
      });

      if (newItem.duration && newItem.duration > 0) {
        const timer = setTimeout(() => {
          removeToast(id);
        }, newItem.duration);
        timersRef.current.set(id, timer);
      }

      return id;
    },
    [removeToast],
  );

  const success = useCallback(
    (message: string, title?: string, duration?: number) =>
      addToast(message, "success", title || "Success", duration),
    [addToast],
  );

  const error = useCallback(
    (message: string, title?: string, duration?: number) =>
      addToast(message, "error", title || "Error", duration || 5000),
    [addToast],
  );

  const warning = useCallback(
    (message: string, title?: string, duration?: number) =>
      addToast(message, "warning", title || "Warning", duration),
    [addToast],
  );

  const info = useCallback(
    (message: string, title?: string, duration?: number) =>
      addToast(message, "info", title || "Information", duration),
    [addToast],
  );

  useEffect(() => {
    return () => {
      timersRef.current.forEach((timer) => clearTimeout(timer));
      timersRef.current.clear();
    };
  }, []);

  return (
    <ToastContext.Provider
      value={{
        toasts,
        addToast,
        removeToast,
        success,
        error,
        warning,
        info,
      }}
    >
      {children}
      <ToastContainer toasts={toasts} onRemove={removeToast} />
    </ToastContext.Provider>
  );
}

export function useToast(): ToastContextType {
  const ctx = useContext(ToastContext);
  if (!ctx) {
    // Provide a safe fallback in case a component is used outside provider
    return {
      toasts: [],
      addToast: () => "",
      removeToast: () => {},
      success: (msg: string) => {
        console.log("[Toast success]", msg);
        return "";
      },
      error: (msg: string) => {
        console.error("[Toast error]", msg);
        return "";
      },
      warning: (msg: string) => {
        console.warn("[Toast warning]", msg);
        return "";
      },
      info: (msg: string) => {
        console.info("[Toast info]", msg);
        return "";
      },
    };
  }
  return ctx;
}

function ToastContainer({
  toasts,
  onRemove,
}: {
  toasts: ToastItem[];
  onRemove: (id: string) => void;
}) {
  if (toasts.length === 0) return null;

  return (
    <aside
      className="adm-toast-container"
      aria-label="Notification Center"
      aria-live="polite"
      role="region"
    >
      {toasts.map((toast) => (
        <ToastCard key={toast.id} toast={toast} onRemove={onRemove} />
      ))}
    </aside>
  );
}

function ToastCard({ toast, onRemove }: { toast: ToastItem; onRemove: (id: string) => void }) {
  const getIcon = () => {
    switch (toast.type) {
      case "success":
        return <CheckCircle2 size={18} className="adm-toast-icon-svg success" />;
      case "error":
        return <AlertCircle size={18} className="adm-toast-icon-svg error" />;
      case "warning":
        return <AlertTriangle size={18} className="adm-toast-icon-svg warning" />;
      case "info":
      default:
        return <Info size={18} className="adm-toast-icon-svg info" />;
    }
  };

  return (
    <div
      className={`adm-toast adm-toast-${toast.type}`}
      role={toast.type === "error" ? "alert" : "status"}
      aria-atomic="true"
    >
      <div className="adm-toast-icon-wrap" aria-hidden="true">
        {getIcon()}
      </div>
      <div className="adm-toast-body">
        {toast.title && <div className="adm-toast-title">{toast.title}</div>}
        <div className="adm-toast-message">{toast.message}</div>
      </div>
      <button
        type="button"
        className="adm-toast-close"
        onClick={() => onRemove(toast.id)}
        aria-label="Close notification"
        title="Dismiss"
      >
        <X size={14} aria-hidden="true" />
      </button>
    </div>
  );
}
