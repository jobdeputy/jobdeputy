/**
 * What each country's pay figures do and do not say, shown wherever its pay is. Approved for
 * display by the maintainer on 2026-12-11, exactly as written (a test pins each one): a change to
 * the words needs the maintainer's approval again. Apart from the packs, which hold every place
 * name, so the web app can load the notes alone (`@jobdeputy/catalog/pay-notes`, #1020).
 */
export const PAY_NOTES = {
  US: 'Pay is shown as the employer posted it, in US dollars, and is not checked or converted. Several states and cities require a pay range in a job posting; whether a posting meets them is for the employer.',
  GB: 'Pay is shown as the employer posted it, in pounds before tax, and is not checked or converted. A day rate is for a contract, not a salary.',
  IN: 'Pay is shown as the employer posted it, in rupees, and is not checked or converted. A figure given as CTC or LPA is the cost to the company for a year, which is more than the take-home pay.',
} as const;

const BY_CURRENCY: Readonly<Record<string, string | undefined>> = {
  USD: PAY_NOTES.US,
  GBP: PAY_NOTES.GB,
  INR: PAY_NOTES.IN,
};

/**
 * The note to show with pay in this currency: each note names its own ("in pounds"), so the
 * currency picks it, not the job's place. None for a currency no country pack has.
 */
export const payNote = (currency: string): string | undefined => BY_CURRENCY[currency];
