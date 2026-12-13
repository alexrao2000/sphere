import { saleInput } from './transaction-rpc.ts';
import type { TransactionDraft } from './transaction-draft.ts';

type ReviewedSale = ReturnType<typeof saleInput.parse>;

export function approvalDecision(message: string): 'approve' | 'cancel' | null {
  if (/^(?:yes(?:,? please)?|approve|confirm(?:ed)?|go ahead|do it)[.!]?$/i.test(message)) return 'approve';
  if (/^(?:no(?:,? thanks)?|cancel|don['’]t)[.!]?$/i.test(message)) return 'cancel';
  return null;
}

export function parseReviewedDraft(draft: TransactionDraft | null | undefined, id: string): ReviewedSale | undefined {
  const result = saleInput.safeParse({ ...draft, country: draft?.country || '', id });
  if (result.success) return result.data;
}

export function matchesReviewedDraft(current: ReviewedSale | undefined, review: ReviewedSale) {
  return current !== undefined && (Object.keys(review) as (keyof ReviewedSale)[])
    .every(key => review[key] === current[key]);
}
