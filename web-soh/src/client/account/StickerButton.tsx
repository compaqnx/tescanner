/**
 * "Sticker" button in the account's scan history: fetches the stored report
 * and draws the same summary image the results page offers after a scan.
 */
import { useState } from 'react';
import { assess } from '../../shared/health';
import { myReport } from '../api';
import { usePreferences } from '../app/preferences';
import { Icon } from '../components/ui';
import { downloadCanvas, verifyUrl } from '../qr';
import { renderSummaryImage, summaryFilename } from '../summaryImage';

export function StickerButton({ reportId }: { reportId: string }) {
  const { t, locale, branding } = usePreferences();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const download = async () => {
    setBusy(true);
    setError(null);
    try {
      const { report: stored } = await myReport(reportId);
      const report = { ...stored, meta: { ...stored.meta, locale } };
      const canvas = await renderSummaryImage({
        report,
        health: assess(report),
        t,
        locale,
        branding,
        qrUrl: verifyUrl(reportId),
        reportId,
      });
      await downloadCanvas(canvas, summaryFilename(report));
    } catch (e) {
      setError(t('results.summaryImageFailed', { message: e instanceof Error ? e.message : String(e) }));
    } finally {
      setBusy(false);
    }
  };

  return (
    <span className="inline-flex flex-col items-end">
      <button
        type="button"
        className="btn-base btn-secondary !min-h-[34px] !px-3 text-xs"
        onClick={() => void download()}
        disabled={busy}
        title={t('results.summaryImage')}
      >
        <Icon name="download" size={14} />
        {busy ? t('results.summaryImageBusy') : t('account.downloadSticker')}
      </button>
      {error && <span className="mt-1 max-w-56 text-right text-[11px] text-[var(--bad)]">{error}</span>}
    </span>
  );
}
