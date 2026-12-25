#!/usr/bin/env node
// Builds data/sample_books.json: a SYNTHETIC company's books in a shape modelled on the
// public Codat Accounting API schemas (ProfitAndLossReport, BalanceSheet, ReportLine, Invoice).
// Every total is computed here from its line items, so the sample is internally consistent.
'use strict';
const fs = require('fs');
const path = require('path');

const r2 = (x) => Math.round(x * 100) / 100;
const line = (accountId, name, value) => ({ accountId, name, value, items: [] });
const section = (name, items) => ({ name, value: r2(items.reduce((s, i) => s + i.value, 0)), items });

function pl(fromDate, toDate, v) {
  const income = section('Income', [line('4000', 'Sales - Wholesale', v.wholesale), line('4010', 'Sales - Online', v.online)]);
  const costOfSales = section('Cost of Sales', [
    line('5000', 'Materials', v.materials), line('5010', 'Direct Labour', v.labour), line('5020', 'Freight & Carriage', v.freight)]);
  const grossProfit = r2(income.value - costOfSales.value);
  const expenses = section('Expenses', [
    line('6000', 'Salaries - Admin', v.salaries), line('6100', 'Rent & Rates', v.rent), line('6200', 'Marketing', v.marketing),
    line('6300', 'Software & IT', v.software), line('6400', 'Utilities', v.utilities), line('6500', 'Depreciation', v.depreciation),
    line('6600', 'Professional Fees', v.professional)]);
  const netOperatingProfit = r2(grossProfit - expenses.value);
  const otherIncome = section('Other Income', [line('7000', 'Interest Received', v.interestIn)]);
  const otherExpenses = section('Other Expenses', [line('8000', 'Interest Paid', v.interestOut), line('8500', 'Corporation Tax', v.tax)]);
  const netOtherIncome = r2(otherIncome.value - otherExpenses.value);
  const netProfit = r2(netOperatingProfit + netOtherIncome);
  return { fromDate, toDate, income, costOfSales, grossProfit, expenses, netOperatingProfit, otherIncome, otherExpenses, netOtherIncome, netProfit };
}

function bs(date, v) {
  const current = section('Current Assets', [line('1200', 'Cash at Bank', v.cash), line('1100', 'Trade Debtors', v.debtors), line('1001', 'Stock', v.stock)]);
  const fixed = section('Fixed Assets', [line('0030', 'Plant & Machinery', v.plant), line('0050', 'Motor Vehicles', v.vehicles)]);
  const assets = { name: 'Assets', value: r2(current.value + fixed.value), items: [current, fixed] };
  const curLiab = section('Current Liabilities', [line('2100', 'Trade Creditors', v.creditors), line('2200', 'VAT Liability', v.vat), line('2300', 'Corporation Tax', v.ctax)]);
  const ltLiab = section('Long Term Liabilities', [line('2400', 'Bank Loan', v.loan)]);
  const liabilities = { name: 'Liabilities', value: r2(curLiab.value + ltLiab.value), items: [curLiab, ltLiab] };
  const netAssets = r2(assets.value - liabilities.value);
  const equity = section('Equity', [line('3000', 'Share Capital', v.shareCapital), line('3200', 'Retained Earnings', r2(netAssets - v.shareCapital))]);
  return { date, assets, liabilities, netAssets, equity };
}

function inv(id, invoiceNumber, customerId, companyName, issueDate, dueDate, subTotal, taxRate, paid, status, currency, paidOnDate) {
  const totalTaxAmount = r2(subTotal * taxRate);
  const totalAmount = r2(subTotal + totalTaxAmount);
  const o = { id, invoiceNumber, customerRef: { id: customerId, companyName }, issueDate, dueDate };
  if (paidOnDate) o.paidOnDate = paidOnDate;
  Object.assign(o, { currency, subTotal, totalTaxAmount, totalAmount, amountDue: r2(totalAmount - paid), status });
  return o;
}

const books = {
  _notice: 'SYNTHETIC SAMPLE DATA. Fictional company and figures, made up for this demo. Not real customer data. Shape modelled on the public Codat Accounting API schemas.',
  company: { id: 'synthetic-0001', name: 'Larkfield Ceramics Ltd (SYNTHETIC)' },
  asOf: '2026-01-15',
  profitAndLoss: {
    reportBasis: 'Accrual',
    currency: 'GBP',
    reports: [
      pl('2025-01-01T00:00:00', '2025-12-31T00:00:00', { wholesale: 1642380, online: 571915, materials: 612440, labour: 318760, freight: 74205,
        salaries: 402150, rent: 96000, marketing: 58730, software: 31486, utilities: 44912, depreciation: 62300, professional: 27640,
        interestIn: 3214, interestOut: 38950, tax: 104180 }),
      pl('2024-01-01T00:00:00', '2024-12-31T00:00:00', { wholesale: 1398210, online: 437655, materials: 541980, labour: 290115, freight: 69840,
        salaries: 371400, rent: 96000, marketing: 41260, software: 27918, utilities: 51377, depreciation: 58900, professional: 22415,
        interestIn: 1876, interestOut: 41320, tax: 55410 }),
    ],
  },
  balanceSheet: {
    currency: 'GBP',
    reports: [
      bs('2025-12-31T00:00:00', { cash: 286540, debtors: 318725, stock: 204360, plant: 412800, vehicles: 63250, creditors: 176430, vat: 48215, ctax: 104180, loan: 418750, shareCapital: 10000 }),
      bs('2024-12-31T00:00:00', { cash: 154920, debtors: 276410, stock: 188945, plant: 438100, vehicles: 71600, creditors: 162880, vat: 41507, ctax: 55410, loan: 487500, shareCapital: 10000 }),
    ],
  },
  invoices: {
    results: [
      inv('inv-1029', 'INV-1029', 'cust-02', 'Copperleaf Hotels Ltd', '2025-09-02', '2025-10-02', 22587, 0.2, 27104.4, 'Paid', 'GBP', '2025-10-20'),
      inv('inv-1041', 'INV-1041', 'cust-01', 'Brightwater Interiors Ltd', '2025-10-06', '2025-11-05', 40800, 0.2, 0, 'Submitted', 'GBP'),
      inv('inv-1047', 'INV-1047', 'cust-02', 'Copperleaf Hotels Ltd', '2025-11-12', '2025-12-12', 19513, 0.2, 10000, 'PartiallyPaid', 'GBP'),
      inv('inv-1052', 'INV-1052', 'cust-03', 'Meridian Home Stores plc', '2025-12-01', '2025-12-31', 51060, 0.2, 0, 'Submitted', 'GBP'),
      inv('inv-1058', 'INV-1058', 'cust-04', 'Atelier Lumen SARL', '2025-12-10', '2026-01-09', 18450, 0, 0, 'Submitted', 'EUR'),
      inv('inv-1063', 'INV-1063', 'cust-01', 'Brightwater Interiors Ltd', '2026-01-05', '2026-02-04', 29900, 0.2, 0, 'Submitted', 'GBP'),
    ],
  },
};

const out = path.join(__dirname, '..', 'data', 'sample_books.json');
fs.writeFileSync(out, JSON.stringify(books, null, 2) + '\n');
console.log('wrote', out);
