import { initTRPC, TRPCError } from '@trpc/server';
import { createHTTPHandler } from '@trpc/server/adapters/standalone';
import { z } from 'zod';
import { marketByName } from '../shared/markets.ts';
import type { Transaction } from '../shared/money.ts';
import { RequestError } from './request-error.ts';
import { currencies, customerName, parseCents, rates, regions, type TransactionObservation } from './sales.ts';

const customerError = 'Enter a customer name of 1–80 characters.';
const amountError = 'Enter an amount from 0.01 to 10,000,000 with up to two decimal places.';
const currencyError = 'Choose a supported currency.';
const regionError = 'Choose a region.';
const countryError = 'Choose a supported country.';

export const saleInput = z.object({
  id: z.uuidv4({ error: 'A valid transaction ID is required.' }),
  customer: z.string({ error: customerError }).transform(customerName).pipe(z.string({ error: customerError })),
  amount: z.string({ error: amountError }).transform(parseCents).pipe(z.number({ error: amountError })),
  currency: z.string({ error: currencyError }).pipe(z.enum(currencies, { error: currencyError })),
  region: z.string({ error: regionError }).pipe(z.enum(regions, { error: regionError })),
  rep: z.string({ error: 'Choose a sales representative.' }),
  country: z.string({ error: countryError }).nullish()
    .refine(value => !value || marketByName.has(value), { error: countryError })
    .transform(value => value ?? null),
}).transform(({ amount, ...fields }) => ({ ...fields, amountCents: amount }));

type SalesCatalog = {
  reps: { name: string; homeRegion: string }[];
  customers: string[];
  currencies: typeof currencies;
  regions: typeof regions;
  rates: typeof rates;
  countries: string[];
};
type SaleResult = { transaction: Transaction; duplicate: boolean; observation?: TransactionObservation };
type Services = {
  catalog: () => SalesCatalog | Promise<SalesCatalog>;
  save: (sale: z.output<typeof saleInput>) => SaleResult | Promise<SaleResult>;
};

const t = initTRPC.context<Services>().create({
  isDev: false,
  errorFormatter({ shape, error }) {
    if (error.code === 'INTERNAL_SERVER_ERROR') {
      return { ...shape, message: 'Something went wrong. Please try again.' };
    }
    const issue = error.cause instanceof z.ZodError ? error.cause.issues[0] : undefined;
    return issue ? { ...shape, message: issue.message } : shape;
  },
});

const router = t.router({
  transactions: t.router({
    catalog: t.procedure.query(({ ctx }) => ctx.catalog()),
    create: t.procedure.input(saleInput).mutation(async ({ ctx, input }) => {
      try {
        const { transaction, duplicate, observation } = await ctx.save(input);
        return { transaction, duplicate, observation };
      } catch (error) {
        if (error instanceof RequestError && (error.status === 400 || error.status === 409)) {
          throw new TRPCError({ code: error.status === 409 ? 'CONFLICT' : 'BAD_REQUEST', message: error.message });
        }
        throw error;
      }
    }),
  }),
});

export type TransactionRouter = typeof router;

export function transactionRpc(services: Services) {
  return createHTTPHandler({
    router,
    basePath: '/api/trpc/',
    createContext: () => services,
    maxBodySize: 8192,
    allowBatching: false,
    onError({ error }) {
      if (error.code === 'INTERNAL_SERVER_ERROR') console.error(error.cause ?? error);
    },
  });
}
