/**
 * "Sticker / Share" button in the account's scan history: fetches the stored report
 * and opens the social share & PNG download modal with optional live QR passport activation.
 */
import { useState } from 'react';
import type { ScanReport } from '../../shared/report';
import { myReport, type Passport } from '../api';
import { usePreferences } from '../app/preferences';
import { StickerShareModal } from '../components/StickerShareModal';
import { Icon } from '../components/ui';

export function StickerButton({
  reportId,
  passportUrl,
  onActivatePassport,
}: {
  reportId: string;
  passportUrl?: string | null;
  onActivatePassport?(): Promise<Passport | null>;
}) {
  const { t } = usePreferences();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [report, setReport] = useState<ScanReport | null>(null);
  const [open, setOpen] = useState(false);

  const openModal = async () => {
    if (report) {
      setOpen(true);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const { report: stored } = await myReport(reportId);
      setReport(stored);
      setOpen(true);
    } catch (e) {
      setError(t('results.summaryImageFailed', { message: e instanceof Error ? e.message : String(e) }));
    } finally {
      setBusy(false);
    }
  };

  return (
    <span className="inline-flex flex-col items-start sm:items-end max-w-full">
      <button
        type="button"
        className="btn-base btn-secondary !min-h-[34px] !px-3 text-xs max-w-full !whitespace-normal"
        onClick={() => void openModal()}
        disabled={busy}
        title={t('sticker.modalTitle')}
      >
        <Icon name="share" size={14} />
        <span>{busy ? t('results.summaryImageBusy') : t('account.stickerShare')}</span>
      </button>
      {error && <span className="mt-1 max-w-56 text-left sm:text-right text-[11px] text-[var(--bad)]">{error}</span>}
      <StickerShareModal
        open={open}
        onClose={() => setOpen(false)}
        report={report}
        reportId={reportId}
        passportUrl={passportUrl}
        canActivatePassport={Boolean(onActivatePassport)}
        onActivatePassport={onActivatePassport}
      />
    </span>
  );
}
