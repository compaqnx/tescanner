import { useMemo, useState } from 'react';
import { usePreferences } from '../app/preferences';
import { downloadQrPng, qrMatrix, qrPath } from '../qr';
import { Icon } from './ui';

/** A passport link with copy / open, and its QR code ready to download. */
export function PassportLink({ url, filename, showQr = true }: { url: string; filename: string; showQr?: boolean }) {
  const { t } = usePreferences();
  const [copied, setCopied] = useState(false);
  const matrix = useMemo(() => qrMatrix(url), [url]);
  const path = useMemo(() => qrPath(matrix), [matrix]);
  const quiet = 2;

  return (
    <div className="flex flex-col sm:flex-row gap-5 items-start">
      {showQr && (
        <div className="shrink-0 rounded-lg border border-[var(--border)] bg-white p-2">
          <svg
            width={132}
            height={132}
            viewBox={`${-quiet} ${-quiet} ${matrix.size + quiet * 2} ${matrix.size + quiet * 2}`}
            shapeRendering="crispEdges"
            role="img"
            aria-label={t('report.qrCaption')}
          >
            <rect x={-quiet} y={-quiet} width={matrix.size + quiet * 2} height={matrix.size + quiet * 2} fill="#fff" />
            <path d={path} fill="#000" />
          </svg>
        </div>
      )}
      <div className="flex-1 min-w-0 space-y-3">
        <div className="flex flex-wrap items-center gap-2.5">
          <input className="input-control mono flex-1 min-w-[220px]" readOnly value={url} onFocus={(e) => e.currentTarget.select()} />
          <button
            type="button"
            className="btn-base btn-secondary"
            onClick={() => {
              void navigator.clipboard?.writeText(url).then(() => {
                setCopied(true);
                window.setTimeout(() => setCopied(false), 2000);
              });
            }}
          >
            <Icon name={copied ? 'check' : 'copy'} size={15} />
            {copied ? t('passport.copied') : t('passport.copy')}
          </button>
          <a className="btn-base btn-secondary" href={url} target="_blank" rel="noreferrer">
            <Icon name="external" size={15} />
            {t('passport.open')}
          </a>
        </div>
        {showQr && (
          <div className="flex flex-wrap items-center gap-3">
            <button type="button" className="btn-base btn-secondary !min-h-[36px] !px-3 text-xs" onClick={() => void downloadQrPng(url, t('report.qrCaption'), filename)}>
              <Icon name="download" size={14} />
              {t('share.downloadQr')}
            </button>
            <span className="text-xs text-[var(--text-3)]">{t('share.qrHint')}</span>
          </div>
        )}
      </div>
    </div>
  );
}
