export const categories = [
  { name: 'Payroll', color: '#7657d5', icon: 'users' },
  { name: 'Infrastructure', color: '#6097e8', icon: 'server' },
  { name: 'Marketing', color: '#e9ac60', icon: 'megaphone' },
  { name: 'Software', color: '#39a991', icon: 'layers' },
  { name: 'Operations', color: '#d886b5', icon: 'building' },
  { name: 'Travel', color: '#4a8293', icon: 'plane' },
  { name: 'Other', color: '#9a97ae', icon: 'box' },
];
import { fundingCategory } from './finance.js';

export const operatingIncomeCategories = ['Sales', 'Services', 'Other income'];
export const incomeCategories = [...operatingIncomeCategories, fundingCategory];
export const expenseCategories = [...categories.map(({ name }) => name), fundingCategory];
export const currencies = ['USD', 'INR', 'EUR', 'GBP', 'CAD', 'AUD'];
export const roles = { admin: 'Admin', finance: 'Finance team', viewer: 'Viewer' };
