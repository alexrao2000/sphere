import type { Currency } from '../shared/money.ts';

const territory = (name: string, currency: Currency, typicalAmount: number, weeklyDeals: number, reps: Array<[string, string?]>) => ({
  name, currency, typicalAmount, weeklyDeals, expansionShare: 0.35,
  reps: reps.map(([name, country = 'United States']) => ({ name, country })),
});
export const regions = [
  territory('West', 'USD', 15000, 3, [['John Smith'], ['Sarah Chen'], ['Lucía Mendoza', 'Mexico']]),
  territory('East', 'USD', 7500, 4, [['John Doe'], ['Malik Price']]),
  territory('Central', 'CAD', 9000, 2, [['Nia Patel', 'Canada'], ['David Brooks']]),
  territory('International', 'EUR', 12500, 3, [
    ['Ananya Mehta', 'India'], ['Lena Hoffmann', 'Germany'], ['Olivia Clarke', 'United Kingdom'],
  ]),
];
export const scenario = {
  regions,
  customers: regions.flatMap(({ name, reps }) => {
    const countries = [...new Set(reps.map(rep => rep.country))];
    return ['Beacon', 'Foundry', 'Signal', 'Stack', 'Cedar', 'Pavilion'].map((company, index) => ({
      name: `${company} ${name}`, region: name, country: countries[index % countries.length],
      segment: ['Enterprise', 'Growth', 'SMB'][index % 3],
    }));
  }),
  weeklyMultipliers: [0.8, 0.7, 1.1, 0.9, 1, 1.2, 1.1, 1.3, 0.8, 1.4, 1.5, 0.9],
};
