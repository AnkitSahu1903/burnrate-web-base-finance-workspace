import { nonOperatingCategories } from './finance.js';

export const categories = [
  { name: 'Payroll', color: '#7657d5', icon: 'users' },
  { name: 'Infrastructure', color: '#6097e8', icon: 'server' },
  { name: 'Marketing', color: '#e9ac60', icon: 'megaphone' },
  { name: 'Software', color: '#39a991', icon: 'layers' },
  { name: 'Operations', color: '#d886b5', icon: 'building' },
  { name: 'Travel', color: '#4a8293', icon: 'plane' },
  { name: 'Bank fees', color: '#6279a7', icon: 'box' },
  { name: 'Taxes', color: '#b16a52', icon: 'box' },
  { name: 'Refunds', color: '#9c72b6', icon: 'box' },
  { name: 'Other', color: '#9a97ae', icon: 'box' },
];

export const operatingIncomeCategories = ['Sales', 'Services', 'Refunds', 'Other income'];
export const incomeCategories = [...operatingIncomeCategories, ...nonOperatingCategories];
export const expenseCategories = [...categories.map(({ name }) => name), ...nonOperatingCategories];
export const currencies = ['USD', 'INR', 'EUR', 'GBP', 'CAD', 'AUD'];
export const roles = { admin: 'Admin', finance: 'Finance team', viewer: 'Viewer' };
