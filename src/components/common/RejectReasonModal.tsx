import React, { useEffect, useState, useRef } from 'react';
import { createPortal } from 'react-dom';
import { XCircle, X, ArrowRepeat } from 'react-bootstrap-icons';

export interface RejectReasonModalProps {
  isOpen: boolean;
  onClose: () => void;
  onConfirm: (reason: string) => void | Promise<void>;
  title?: string;
  itemTitle?: string;
  itemSubtitle?: string;
  placeholder?: string;
  confirmText?: string;
  cancelText?: string;
  isLoading?: boolean;
  zIndex?: number;
}

export const RejectReasonModal: React.FC<RejectReasonModalProps> = ({
  isOpen,
  onClose,
  onConfirm,
  title = 'Từ chối phê duyệt',
  itemTitle,
  itemSubtitle,
  placeholder = 'Nhập lý do từ chối...',
  confirmText = 'Xác nhận từ chối',
  cancelText = 'Hủy bỏ',
  isLoading = false,
  zIndex = 10050,
}) => {
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  useEffect(() => {
    if (isOpen) {
      setReason('');
      setError('');
      setTimeout(() => {
        textareaRef.current?.focus();
      }, 60);
    }
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !isLoading) {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, isLoading, onClose]);

  useEffect(() => {
    if (!isOpen) return;
    const originalOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = originalOverflow;
    };
  }, [isOpen]);

  if (!isOpen) return null;

  const handleSubmit = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (isLoading) return;
    const trimmed = reason.trim();
    if (!trimmed) {
      setError('Vui lòng nhập lý do từ chối.');
      textareaRef.current?.focus();
      return;
    }
    setError('');
    await onConfirm(trimmed);
  };

  const content = (
    <div
      className="fixed inset-0 flex items-center justify-center p-4"
      style={{
        zIndex,
        backgroundColor: 'rgba(15, 23, 42, 0.55)',
        backdropFilter: 'blur(4px)',
        WebkitBackdropFilter: 'blur(4px)',
      }}
      onClick={!isLoading ? onClose : undefined}
      role="dialog"
      aria-modal="true"
      aria-labelledby="reject-reason-modal-title"
    >
      <form
        onSubmit={handleSubmit}
        className="w-full max-w-[440px] bg-white rounded-2xl border border-slate-200 shadow-2xl overflow-hidden flex flex-col"
        style={{
          fontFamily: "'Roboto Condensed', sans-serif",
          boxShadow: '0 25px 50px -12px rgba(15, 23, 42, 0.28), 0 0 0 1px rgba(0, 0, 0, 0.04)',
        }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="relative pt-5 px-5 pb-3 flex items-start gap-3 border-b border-slate-100">
          <div className="w-10 h-10 rounded-xl flex items-center justify-center border bg-rose-50 border-rose-200/80 text-rose-600 shrink-0">
            <XCircle size={20} />
          </div>
          <div className="flex-1 pr-6 min-w-0">
            <h3
              id="reject-reason-modal-title"
              className="text-base font-bold text-slate-900 leading-snug m-0"
            >
              {title}
            </h3>
            {itemTitle && (
              <p className="mt-1 text-xs font-semibold text-slate-700 line-clamp-2 m-0">
                {itemTitle}
              </p>
            )}
            {itemSubtitle && (
              <p className="mt-0.5 text-[11px] text-slate-500 m-0 truncate">
                {itemSubtitle}
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={isLoading}
            className="absolute top-4 right-4 p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition-colors cursor-pointer disabled:opacity-50"
            aria-label="Đóng hộp thoại"
          >
            <X size={20} />
          </button>
        </div>

        {/* Body */}
        <div className="p-5 space-y-2">
          <label
            htmlFor="reject-reason-textarea"
            className="block text-xs font-bold text-slate-700"
          >
            Lý do từ chối <span className="text-rose-600">*</span>
          </label>
          <textarea
            id="reject-reason-textarea"
            ref={textareaRef}
            rows={4}
            value={reason}
            onChange={(e) => {
              setReason(e.target.value);
              if (error && e.target.value.trim()) setError('');
            }}
            placeholder={placeholder}
            disabled={isLoading}
            className={`w-full rounded-xl border px-3 py-2.5 text-sm text-slate-800 placeholder-slate-400 focus:outline-none focus:ring-2 transition-all resize-none ${
              error
                ? 'border-rose-400 focus:border-rose-500 focus:ring-rose-500/20'
                : 'border-slate-300 focus:border-rose-500 focus:ring-rose-500/20'
            }`}
          />
          {error && (
            <p className="text-xs font-semibold text-rose-600 m-0">{error}</p>
          )}
        </div>

        {/* Footer */}
        <div className="px-5 py-3.5 bg-slate-50 border-t border-slate-100 flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            disabled={isLoading}
            className="px-4 py-2 rounded-xl text-xs font-bold text-slate-700 bg-white border border-slate-200 hover:bg-slate-100 transition-colors cursor-pointer disabled:opacity-50"
          >
            {cancelText}
          </button>
          <button
            type="submit"
            disabled={isLoading || !reason.trim()}
            className="px-4 py-2 rounded-xl text-xs font-bold text-white bg-rose-600 hover:bg-rose-700 active:bg-rose-800 transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed inline-flex items-center gap-1.5 shadow-sm shadow-rose-600/20"
          >
            {isLoading && <ArrowRepeat size={13} className="animate-spin" />}
            <span>{isLoading ? 'Đang xử lý...' : confirmText}</span>
          </button>
        </div>
      </form>
    </div>
  );

  return createPortal(content, document.body);
};
