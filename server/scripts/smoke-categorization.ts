/**
 * Live categorization smoke check with made-up merchants (no database needed).
 *
 *   npm run categorization:smoke              # first pass only
 *   npm run categorization:smoke -- --web     # also runs the web pass when the model asks
 *
 * Needs OPENAI_API_KEY. Uses OPENAI_CATEGORIZATION_MODEL / _REASONING_EFFORT (defaults:
 * gpt-6-luna, low). Sends only the synthetic merchants below, never real transactions.
 * Usage telemetry writes are skipped because no database is configured.
 */
if (!process.env.OPENAI_API_KEY) {
  console.error('OPENAI_API_KEY is required.');
  process.exit(1);
}
process.env.DATABASE_URL ||= 'postgres://smoke:smoke@127.0.0.1:1/smoke_unused';
process.env.SESSION_SECRET ||= 'categorization-smoke-session-secret-placeholder';
process.env.APP_ENCRYPTION_KEY ||= 'categorization-smoke-placeholder';

const { default: OpenAI } = await import('openai');
const { requestCategorySuggestion } = await import('../services/categorization.js');
const { getEnv } = await import('../config/env.js');
const { closeDb } = await import('../db/client.js');

const names = [
  'Advertising & Marketing', 'Car & Truck', 'Cloud', 'Commissions & Fees', 'Contract Labor',
  'Equipment', 'Insurance', 'Legal & Professional', 'Meals', 'Office Expense', 'Rent Or Lease',
  'Software', 'Supplies', 'Travel', 'Utilities',
];
const categories = names.map((name, index) => ({
  id: `00000000-0000-4000-8000-${String(index + 1).padStart(12, '0')}`,
  businessId: null,
  name,
  taxCode: null,
}));

// Synthetic merchants: plausible descriptors, no real account data.
const cases: Array<{ merchant: string; amountCents: number; plaid: string[]; expect: string | null }> = [
  { merchant: 'SQ *HARBORVIEW BISTRO', amountCents: -4818, plaid: ['FOOD_AND_DRINK'], expect: 'Meals' },
  { merchant: 'DELTA AIR 0062341234567', amountCents: -38940, plaid: [], expect: 'Travel' },
  { merchant: 'SHELL OIL 57444', amountCents: -6120, plaid: [], expect: 'Car & Truck' },
  { merchant: 'JETBRAINS S.R.O.', amountCents: -2490, plaid: [], expect: 'Software' },
  { merchant: 'VISTAPRINT.COM', amountCents: -8899, plaid: [], expect: 'Advertising & Marketing' },
  { merchant: 'STATE FARM INSURANCE', amountCents: -21400, plaid: [], expect: 'Insurance' },
  { merchant: 'REGUS MGMT GROUP', amountCents: -95000, plaid: [], expect: 'Rent Or Lease' },
  { merchant: 'HOME DEPOT #4410', amountCents: -13277, plaid: [], expect: 'Supplies' },
  { merchant: 'MARRIOTT PHOENIX DT', amountCents: -24133, plaid: [], expect: 'Travel' },
  { merchant: 'ZQX*7781 TSTMRCH', amountCents: -1999, plaid: [], expect: null },
];

const env = getEnv();
const useWeb = process.argv.includes('--web');
const client = new OpenAI({ apiKey: env.OPENAI_API_KEY });
console.log(`Model ${env.OPENAI_CATEGORIZATION_MODEL}, effort ${env.OPENAI_CATEGORIZATION_REASONING_EFFORT}${useWeb ? ', web pass on' : ''}\n`);

let agree = 0;
let failures = 0;
for (const item of cases) {
  const input = { businessId: 'smoke', merchant: item.merchant, amountCents: item.amountCents, plaidCategory: item.plaid };
  const started = Date.now();
  try {
    let suggestion = await requestCategorySuggestion(client as never, input, categories, [], false);
    let pass = 'base';
    if (useWeb && suggestion.needsWebSearch) {
      suggestion = await requestCategorySuggestion(client as never, input, categories, [], true);
      pass = 'web';
    }
    const got = categories.find((category) => category.id === suggestion.categoryId)?.name ?? null;
    const ok = item.expect === null ? (got === null || suggestion.confidence < 0.6) : got === item.expect;
    if (ok) agree += 1;
    console.log(`${ok ? 'OK  ' : 'DIFF'} ${item.merchant.padEnd(26)} -> ${String(got).padEnd(24)} conf ${suggestion.confidence.toFixed(2)} web? ${suggestion.needsWebSearch} [${pass}, ${Date.now() - started} ms]`);
  } catch (error) {
    failures += 1;
    console.log(`FAIL ${item.merchant.padEnd(26)} ${(error as Error).message}`);
  }
}
console.log(`\n${agree}/${cases.length} matched the expected category, ${failures} request errors.`);
await closeDb().catch(() => {});
process.exit(failures ? 1 : 0);
