import type { ReactNode } from "react";
import { Button, Modal } from "./ui";

/** Confirmación propia (no `window.confirm`) para acciones que borran trabajo o no se pueden deshacer. */
export function ConfirmDialog({
  open,
  title,
  children,
  confirmLabel,
  danger = true,
  onConfirm,
  onClose,
}: {
  open: boolean;
  title: string;
  children: ReactNode;
  confirmLabel: string;
  danger?: boolean;
  onConfirm: () => void;
  onClose: () => void;
}) {
  return (
    <Modal open={open} title={title} onClose={onClose}>
      <div className="text-sm text-pf-text-secondary">{children}</div>
      <div className="mt-5 flex justify-end gap-2">
        <Button type="button" variant="secondary" autoFocus onClick={onClose}>
          Cancelar
        </Button>
        <Button
          type="button"
          variant={danger ? "danger" : "primary"}
          onClick={() => {
            onConfirm();
            onClose();
          }}
        >
          {confirmLabel}
        </Button>
      </div>
    </Modal>
  );
}
