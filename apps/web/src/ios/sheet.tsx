import { useEffect, useRef, type ReactNode, type RefObject } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { X } from "lucide-react";

export function PhoneSheet({
  title,
  closeLabel,
  dismiss,
  children,
  footer,
  returnFocus,
}: {
  title: string;
  closeLabel: string;
  dismiss: () => void;
  children: ReactNode;
  footer?: ReactNode;
  returnFocus?: RefObject<HTMLElement | null>;
}) {
  const sheet = useRef<HTMLDivElement>(null);
  const dragStart = useRef<number | null>(null);
  useEffect(() => {
    const body = sheet.current?.querySelector(".phone-sheet-body");
    if (!body) return;
    // The software keyboard can shrink the WebView after focus has moved.
    const reveal = () => {
      const field = document.activeElement;
      if (
        !body.contains(field) ||
        !(field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement)
      )
        return;
      const bounds = body.getBoundingClientRect();
      const box = field.getBoundingClientRect();
      if (box.top < bounds.top || box.bottom > bounds.bottom) field.scrollIntoView({ block: "center" });
    };
    const observer = new ResizeObserver(reveal);
    observer.observe(body);
    body.addEventListener("focusin", reveal);
    return () => {
      observer.disconnect();
      body.removeEventListener("focusin", reveal);
    };
  }, []);
  function resetDrag() {
    dragStart.current = null;
    sheet.current?.style.removeProperty("translate");
    sheet.current?.removeAttribute("data-dragging");
  }
  return (
    <Dialog.Portal>
      <Dialog.Overlay className="phone-scrim" />
      <Dialog.Content
        ref={sheet}
        className="phone-sheet"
        aria-describedby={undefined}
        onCloseAutoFocus={
          returnFocus
            ? (e) => {
                e.preventDefault();
                if (!document.querySelector(".phone-sheet[data-state=open]"))
                  returnFocus.current?.focus({ preventScroll: true });
              }
            : undefined
        }
      >
        <div
          className="phone-sheet-heading"
          onPointerDown={(event) => {
            if (!event.isPrimary || event.button !== 0 || (event.target as Element).closest("button")) return;
            event.currentTarget.setPointerCapture(event.pointerId);
            dragStart.current = event.clientY;
            sheet.current?.setAttribute("data-dragging", "");
          }}
          onPointerMove={(event) => {
            if (!event.isPrimary || dragStart.current === null || !sheet.current) return;
            sheet.current.style.translate = "0 " + Math.max(0, event.clientY - dragStart.current) + "px";
          }}
          onPointerUp={(event) => {
            if (!event.isPrimary || dragStart.current === null) return;
            const distance = event.clientY - dragStart.current;
            resetDrag();
            if (distance > 70) dismiss();
          }}
          onLostPointerCapture={resetDrag}
        >
          <Dialog.Title>{title}</Dialog.Title>
          <Dialog.Close aria-label={closeLabel}>
            <X size={20} aria-hidden />
          </Dialog.Close>
        </div>
        <div className="phone-sheet-body">{children}</div>
        {footer && <div className="phone-sheet-footer">{footer}</div>}
      </Dialog.Content>
    </Dialog.Portal>
  );
}
