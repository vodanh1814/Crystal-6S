import React, { useEffect } from 'react';
import { createPortal } from 'react-dom';
import { X, ChevronLeft, ChevronRight, ExternalLink, Calendar } from 'lucide-react';
import { Link } from 'react-router';
import { useI18n } from '../i18n/context';

export interface LightboxPhoto {
  id?: number;
  src?: string;
  metaLabel?: string;
  kind?: 'before' | 'after';
  area_code?: string;
  item_code?: string;
  description?: string;
  finding_id?: number;
  photoDate?: string;
}

interface LightboxProps {
  isOpen: boolean;
  onClose: () => void;
  photos: LightboxPhoto[];
  currentIndex: number;
  onNavigate?: (newIndex: number) => void;
}

export const Lightbox: React.FC<LightboxProps> = ({
  isOpen,
  onClose,
  photos,
  currentIndex,
  onNavigate,
}) => {
  const { t } = useI18n();
  useEffect(() => {
    if (!isOpen) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopImmediatePropagation();
        onClose();
      } else if (e.key === 'ArrowLeft' && onNavigate && currentIndex > 0) {
        onNavigate(currentIndex - 1);
      } else if (e.key === 'ArrowRight' && onNavigate && currentIndex < photos.length - 1) {
        onNavigate(currentIndex + 1);
      }
    };

    window.addEventListener('keydown', handleKeyDown, true);
    return () => window.removeEventListener('keydown', handleKeyDown, true);
  }, [isOpen, currentIndex, photos.length, onClose, onNavigate]);

  if (!isOpen || photos.length === 0) return null;

  const current = photos[currentIndex] || photos[0];
  const photoUrl = current.src || (current.id !== undefined ? `/api/photos/${current.id}` : '');
  if (!photoUrl) return null;

  const content = (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={current.description || 'Photo preview'}
      className="fixed inset-0 z-[60] flex items-center justify-center bg-black/92 backdrop-blur-md p-2 sm:p-4 select-none overscroll-contain animate-in fade-in duration-200"
      onClick={onClose}
    >
      {/* Top action bar */}
      <div
        className="absolute top-3 left-3 right-3 flex items-center justify-between text-white z-10"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex flex-wrap items-center gap-2">
          {current.kind && (
            <span
              className={`px-3 py-1 rounded-full text-xs font-black uppercase tracking-wider ${
                current.kind === 'before'
                  ? 'bg-rose-600 text-white shadow-lg shadow-rose-600/30'
                  : 'bg-emerald-600 text-white shadow-lg shadow-emerald-600/30'
              }`}
            >
              {current.kind === 'before' ? t('lightbox_before') : t('lightbox_after')}
            </span>
          )}
          {current.area_code && (
            <span className="px-2.5 py-1 rounded-full bg-slate-800 border border-slate-700 text-xs font-bold text-slate-200">
              {current.area_code}
            </span>
          )}
          {current.item_code && (
            <span className="px-2.5 py-1 rounded-full bg-slate-800 border border-slate-700 text-xs font-bold text-blue-400">
              {current.item_code}
            </span>
          )}
          {current.metaLabel && (
            <span className="px-2.5 py-1 rounded-full bg-sky-500/20 border border-sky-400/40 text-xs font-mono font-bold text-sky-200">
              {current.metaLabel}
            </span>
          )}
          {current.photoDate && (
            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-emerald-500/20 border border-emerald-400/40 text-xs font-mono font-bold text-emerald-200">
              <Calendar className="w-3.5 h-3.5" />
              <span>{current.photoDate}</span>
            </span>
          )}
          {photos.length > 1 && (
            <span className="text-xs text-slate-300 font-mono hidden sm:inline-block ml-1">
              {currentIndex + 1} / {photos.length}
            </span>
          )}
        </div>

        <div className="flex items-center gap-2">
          {current.finding_id && (
            <Link
              to={`/findings/${current.finding_id}`}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-slate-800/80 hover:bg-slate-700 text-slate-200 text-xs font-semibold border border-slate-700 transition"
              title={t('view_finding_detail')}
            >
              <ExternalLink className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">{t('view_finding_detail')}</span>
            </Link>
          )}
          <button
            type="button"
            onClick={onClose}
            aria-label={t('close_esc')}
            className="p-2 min-w-[40px] min-h-[40px] flex items-center justify-center rounded-full bg-slate-800/80 hover:bg-rose-600 text-slate-300 hover:text-white transition cursor-pointer"
            title={t('close_esc')}
          >
            <X className="w-5 h-5" />
          </button>
        </div>
      </div>

      {/* Prev button */}
      {photos.length > 1 && onNavigate && currentIndex > 0 && (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onNavigate(currentIndex - 1);
          }}
          aria-label="Previous photo"
          className="absolute left-3 top-1/2 -translate-y-1/2 p-2.5 sm:p-3 min-w-[44px] min-h-[44px] flex items-center justify-center rounded-full bg-slate-900/80 hover:bg-blue-600 text-white transition z-10 cursor-pointer border border-slate-700 hover:border-blue-500 shadow-xl"
        >
          <ChevronLeft className="w-6 h-6" />
        </button>
      )}

      {/* Next button */}
      {photos.length > 1 && onNavigate && currentIndex < photos.length - 1 && (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onNavigate(currentIndex + 1);
          }}
          aria-label="Next photo"
          className="absolute right-3 top-1/2 -translate-y-1/2 p-2.5 sm:p-3 min-w-[44px] min-h-[44px] flex items-center justify-center rounded-full bg-slate-900/80 hover:bg-blue-600 text-white transition z-10 cursor-pointer border border-slate-700 hover:border-blue-500 shadow-xl"
        >
          <ChevronRight className="w-6 h-6" />
        </button>
      )}

      {/* Main Image Container */}
      <div
        className="max-w-[94vw] max-h-[86vh] flex flex-col items-center justify-center p-2"
        onClick={(e) => e.stopPropagation()}
      >
        <img
          src={photoUrl}
          alt={current.description || 'Finding Photo'}
          className="max-w-full max-h-[78vh] rounded-xl object-contain shadow-2xl border border-white/10"
        />

        {current.description && (
          <div className="mt-3 px-4 py-2 rounded-lg bg-slate-900/90 border border-slate-800 text-slate-200 text-xs text-center max-w-2xl line-clamp-2">
            {current.description}
          </div>
        )}
      </div>
    </div>
  );

  if (typeof document !== 'undefined') {
    return createPortal(content, document.body);
  }
  return content;
};
