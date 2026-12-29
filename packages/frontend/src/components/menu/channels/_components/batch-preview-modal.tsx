import React from 'react';
import { Button, type ButtonProps } from '@/components/ui/button';
import { Modal } from '@/components/ui/modal';

export type BatchPreviewSection = {
  title: string;
  items: Array<{ key: string; label: string; detail?: string }>;
};

type BatchPreviewModalProps = {
  isOpen: boolean;
  onClose: () => void;
  onConfirm: () => void;
  title: string;
  actionText: string;
  actionIntent?: ButtonProps['intent'];
  sections: BatchPreviewSection[];
  children: React.ReactNode;
};

/** Confirmation that lists exactly what a batch action is about to change. */
export function BatchPreviewModal({
  isOpen,
  onClose,
  onConfirm,
  title,
  actionText,
  actionIntent = 'alert-subtle',
  sections,
  children,
}: BatchPreviewModalProps) {
  return (
    <Modal
      title={title}
      titleClass="text-center"
      open={isOpen}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <div className="space-y-4">
        <div className="space-y-2 text-sm">{children}</div>
        <div
          role="region"
          aria-label="Affected channels"
          tabIndex={0}
          className="max-h-72 space-y-3 overflow-y-auto rounded-[--radius-md] border border-[--border] p-3 text-sm"
        >
          {sections
            .filter((section) => section.items.length > 0)
            .map((section) => (
              <section key={section.title} className="space-y-1.5">
                <h4 className="text-xs font-semibold text-[--muted]">
                  {section.title}
                </h4>
                <ul className="space-y-1.5">
                  {section.items.map((item) => (
                    <li key={item.key} className="break-words">
                      <span className="font-medium">{item.label}</span>
                      {item.detail ? (
                        <span className="block text-xs text-[--muted]">
                          {item.detail}
                        </span>
                      ) : null}
                    </li>
                  ))}
                </ul>
              </section>
            ))}
        </div>
        <div className="flex items-center justify-center gap-2">
          <Button
            intent={actionIntent}
            onClick={() => {
              onConfirm();
              onClose();
            }}
          >
            {actionText}
          </Button>
          <Button intent="white" onClick={onClose}>
            Cancel
          </Button>
        </div>
      </div>
    </Modal>
  );
}
