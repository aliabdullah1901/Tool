import React, { useCallback, useEffect, useState } from 'react';
import { RefreshCw, ShieldCheck, AlertTriangle, XCircle, X } from 'lucide-react';
import type { DoctorCheck, SystemDoctorReport } from '../shared/types';

interface SystemDoctorModalProps {
  open: boolean;
  onClose: () => void;
}

export const SystemDoctorModal: React.FC<SystemDoctorModalProps> = ({ open, onClose }) => {
  const [report, setReport] = useState<SystemDoctorReport | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const fetchDoctor = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch('/api/system/doctor');
      if (!res.ok) {
        setError('Could not run system diagnostics.');
        return;
      }
      const data = (await res.json()) as SystemDoctorReport;
      setReport(data);
    } catch {
      setError('Failed to reach diagnostics endpoint.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (open) {
      void fetchDoctor();
    }
  }, [open, fetchDoctor]);

  if (!open) return null;

  const summaryBadge =
    report?.summary === 'ready'
      ? {
          label: 'All checks passed',
          cls: 'bg-[#3CE87A]/15 border-[#3CE87A]/40 text-[#3CE87A]',
        }
      : report?.summary === 'blocked'
        ? {
            label: 'Action required',
            cls: 'bg-[#FF3355]/15 border-[#FF3355]/45 text-[#FF5C77]',
          }
        : {
            label: 'Setup check recommended',
            cls: 'bg-amber-400/15 border-amber-400/40 text-amber-300',
          };

  const renderStatusIcon = (status: DoctorCheck['status']) => {
    if (status === 'ok') {
      return <ShieldCheck className="w-4 h-4 text-[#3CE87A] shrink-0 mt-0.5" aria-hidden="true" />;
    }
    if (status === 'fail') {
      return <XCircle className="w-4 h-4 text-[#FF5C77] shrink-0 mt-0.5" aria-hidden="true" />;
    }
    return <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" aria-hidden="true" />;
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="System Doctor Diagnostics"
      className="fixed inset-0 z-50 bg-black/80 backdrop-blur-xs flex items-center justify-center p-4"
    >
      <div className="w-full max-w-2xl bg-[#101210] border border-[#262B26] rounded-xl p-5 space-y-4 shadow-2xl max-h-[85vh] flex flex-col">
        <div className="flex items-start justify-between gap-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2.5 flex-wrap">
              <h2 className="font-display text-xl text-zinc-100 tracking-wide uppercase">
                System Doctor
              </h2>
              {report && (
                <span
                  className={`px-2 py-0.5 rounded border text-[11px] font-mono-tabular font-medium ${summaryBadge.cls}`}
                >
                  {summaryBadge.label}
                </span>
              )}
            </div>
            <p className="text-xs text-zinc-400">
              Preflight verification for Python runtime, FFmpeg encoders, yt-dlp, speech-to-text, and AI scoring keys.
            </p>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => void fetchDoctor()}
              disabled={loading}
              aria-label="Refresh system diagnostics"
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs rounded-md border border-[#262B26] bg-[#161916] text-zinc-200 hover:border-[#B8FF00] hover:text-[#B8FF00] disabled:opacity-50 transition-colors"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
              <span>Refresh</span>
            </button>
            <button
              type="button"
              aria-label="Close System Doctor"
              onClick={onClose}
              className="p-1.5 rounded-md border border-[#262B26] text-zinc-400 hover:text-white hover:bg-[#191D19]"
            >
              <X className="w-4 h-4" aria-hidden="true" />
            </button>
          </div>
        </div>

        {error && (
          <div
            role="alert"
            className="px-3 py-2 rounded-md border border-[#FF3355]/40 bg-[#FF3355]/10 text-xs text-rose-200"
          >
            {error}
          </div>
        )}

        <div className="overflow-y-auto space-y-2 pr-1 flex-1">
          {loading && !report ? (
            <div className="py-10 text-center text-xs text-zinc-400 font-mono-tabular">
              Running system diagnostics...
            </div>
          ) : (
            (report?.checks || []).map((check) => (
              <div
                key={check.id}
                className="rounded-md border border-[#1E221E] bg-[#0B0D0B] p-3 flex items-start gap-3"
              >
                {renderStatusIcon(check.status)}
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-zinc-100">{check.label}</span>
                    <span
                      className={`text-[10px] font-mono-tabular uppercase px-1.5 py-0.5 rounded border ${
                        check.status === 'ok'
                          ? 'bg-[#3CE87A]/10 border-[#3CE87A]/30 text-[#3CE87A]'
                          : check.status === 'fail'
                            ? 'bg-[#FF3355]/10 border-[#FF3355]/35 text-[#FF5C77]'
                            : 'bg-amber-400/10 border-amber-400/30 text-amber-300'
                      }`}
                    >
                      {check.status}
                    </span>
                  </div>
                  <p className="text-xs text-zinc-300 font-mono-tabular break-words">
                    {check.detail}
                  </p>
                  {check.fixHint && check.status !== 'ok' && (
                    <p className="text-[11px] text-amber-300/90 pt-0.5">
                      Fix: {check.fixHint}
                    </p>
                  )}
                </div>
              </div>
            ))
          )}
        </div>

        <div className="flex items-center justify-between pt-1 border-t border-[#1E221E] text-[11px] text-zinc-500">
          <span className="font-mono-tabular">
            {report?.checkedAt ? `Checked ${new Date(report.checkedAt).toLocaleTimeString()}` : ''}
          </span>
          <button
            type="button"
            onClick={onClose}
            className="px-3.5 py-1.5 text-xs font-semibold rounded-md bg-[#181C18] border border-[#282D28] text-zinc-200 hover:border-[#B8FF00] hover:text-white transition-colors"
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
};
