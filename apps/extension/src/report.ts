import type { CreateReportInput } from '@jobdeputy/shared/reports';
import type { Api } from './api.ts';
import type { Trace } from './trace.ts';

/** #164: a report as the popup sends it: exactly what it showed the person. */
export type ReportBody = Pick<CreateReportInput, 'description' | 'path' | 'requestIds'> & {
  appVersion: string;
  userAgent: string;
};

/**
 * How a report went. `unsure`: no answer came, and it may have been sent. `daily`: the day's limit
 * is reached. `invalid`: refused as it is.
 */
export type ReportOutcome = 'sent' | 'signed-out' | 'unsure' | 'daily' | 'invalid' | 'failed';

/** `POST /me/reports`, with the person's own token (decision 0020), in the service worker. */
export async function sendReport(api: Api, trace: Trace, body: ReportBody): Promise<ReportOutcome> {
  const result = await api.answer('/me/reports', body, 'POST');
  if (!result.ok) return result.reason === 'offline' ? 'unsure' : result.reason;
  const { status, body: answer } = result.body;
  if (status >= 200 && status < 300) {
    await trace.clear();
    return 'sent';
  }
  if ((answer as { code?: unknown } | null)?.code === 'reports_daily') return 'daily';
  return status === 400 ? 'invalid' : 'failed';
}
