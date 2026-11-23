import { project } from '../../../shared/finance.js';

const cashFlow = [
  ['Apr', 24, 39], ['May', 28, 47], ['Jun', 25, 44],
  ['Jul', 17, 52], ['Aug', 20, 42], ['Sep', 18, 48],
];
const [latestMonth, latestIncome, latestExpenses] = cashFlow.at(-1);
const sample = { cash: 24_000_000, income: latestIncome * 100_000, expense: latestExpenses * 100_000 };
const sampleForecast = project(sample.cash, sample, new Date());

export { cashFlow, latestMonth, sample, sampleForecast };
