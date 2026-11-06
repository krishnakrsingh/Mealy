/**
 * API layer of the accounting feature area.
 *
 * Reads go through SWR, writes go through the shared ApiClient.
 */

import useSWR from "swr";
import ApiClient from "../../../helpers/ApiClient";

const fetcher = (url) => ApiClient.get(url).then((res) => res.data);

/**
 * Build a query string, skipping empty values.
 * @param {object} params
 * @returns {string}
 */
export function toQuery(params = {}) {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === null || value === "") continue;
    search.append(key, String(value));
  }
  const query = search.toString();
  return query ? `?${query}` : "";
}

/* -------------------------------------------------------------------------- */
/* Chart of accounts                                                            */
/* -------------------------------------------------------------------------- */

export function useAccounts(params = {}) {
  const url = `/accounting/accounts${toQuery(params)}`;
  const { data, error, isLoading, mutate } = useSWR(url, fetcher);
  return { data: data?.data || [], error, isLoading, mutate, url };
}

export function useAccountTree() {
  const url = "/accounting/accounts/tree";
  const { data, error, isLoading, mutate } = useSWR(url, fetcher);
  return { data: data?.data || [], error, isLoading, mutate, url };
}

export const createAccount = (payload) => ApiClient.post("/accounting/accounts", payload);
export const updateAccount = (id, payload) => ApiClient.patch(`/accounting/accounts/${id}`, payload);
export const deleteAccount = (id) => ApiClient.delete(`/accounting/accounts/${id}`);
export const seedAccounts = () => ApiClient.post("/accounting/accounts/seed");

/* -------------------------------------------------------------------------- */
/* Journal entries                                                              */
/* -------------------------------------------------------------------------- */

export function useJournalEntries(params = {}) {
  const url = `/accounting/journal-entries${toQuery(params)}`;
  const { data, error, isLoading, mutate } = useSWR(url, fetcher);
  return { data: data?.data || [], error, isLoading, mutate, url };
}

export function useJournalEntry(id) {
  const url = id ? `/accounting/journal-entries/${id}` : null;
  const { data, error, isLoading, mutate } = useSWR(url, fetcher);
  return { data: data?.data || null, error, isLoading, mutate, url };
}

export const createJournalEntry = (payload) => ApiClient.post("/accounting/journal-entries", payload);
export const updateJournalEntry = (id, payload) => ApiClient.patch(`/accounting/journal-entries/${id}`, payload);
export const submitJournalEntry = (id) => ApiClient.post(`/accounting/journal-entries/${id}/submit`);
export const postJournalEntry = (id) => ApiClient.post(`/accounting/journal-entries/${id}/post`);
export const cancelJournalEntry = (id, payload) => ApiClient.post(`/accounting/journal-entries/${id}/cancel`, payload);
export const reverseJournalEntry = (id, payload) => ApiClient.post(`/accounting/journal-entries/${id}/reverse`, payload);

/* -------------------------------------------------------------------------- */
/* Statements                                                                   */
/* -------------------------------------------------------------------------- */

export function useTrialBalance(params = {}) {
  const url = `/accounting/reports/trial-balance${toQuery(params)}`;
  const { data, error, isLoading, mutate } = useSWR(url, fetcher);
  return { data: data?.data || null, error, isLoading, mutate, url };
}

export function useProfitLoss(params = {}) {
  const url = `/accounting/reports/profit-loss${toQuery(params)}`;
  const { data, error, isLoading, mutate } = useSWR(url, fetcher);
  return { data: data?.data || null, error, isLoading, mutate, url };
}

export function useBalanceSheet(params = {}) {
  const url = `/accounting/reports/balance-sheet${toQuery(params)}`;
  const { data, error, isLoading, mutate } = useSWR(url, fetcher);
  return { data: data?.data || null, error, isLoading, mutate, url };
}

export function useCashFlow(params = {}) {
  const url = `/accounting/reports/cash-flow${toQuery(params)}`;
  const { data, error, isLoading, mutate } = useSWR(url, fetcher);
  return { data: data?.data || null, error, isLoading, mutate, url };
}

export function useDayBook(params = {}) {
  const url = `/accounting/reports/day-book${toQuery(params)}`;
  const { data, error, isLoading, mutate } = useSWR(url, fetcher);
  return { data: data?.data || [], error, isLoading, mutate, url };
}

export function useGeneralLedger(params = {}) {
  const url = `/accounting/reports/general-ledger${toQuery(params)}`;
  const { data, error, isLoading, mutate } = useSWR(url, fetcher);
  return { data: data?.data || null, error, isLoading, mutate, url };
}

export function useAgedReceivables(params = {}) {
  const url = `/accounting/reports/aged-receivables${toQuery(params)}`;
  const { data, error, isLoading, mutate } = useSWR(url, fetcher);
  return { data: data?.data || null, error, isLoading, mutate, url };
}

export function useAgedPayables(params = {}) {
  const url = `/accounting/reports/aged-payables${toQuery(params)}`;
  const { data, error, isLoading, mutate } = useSWR(url, fetcher);
  return { data: data?.data || null, error, isLoading, mutate, url };
}

export function useExpenseReport(params = {}) {
  const url = `/accounting/reports/expenses${toQuery(params)}`;
  const { data, error, isLoading, mutate } = useSWR(url, fetcher);
  return { data: data?.data || null, error, isLoading, mutate, url };
}

export function useBudgetVsActual(params = {}) {
  const url = `/accounting/reports/budget-vs-actual${toQuery(params)}`;
  const { data, error, isLoading, mutate } = useSWR(url, fetcher);
  return { data: data?.data || null, error, isLoading, mutate, url };
}

export function useCashSettlementAudit(params = {}) {
  const url = `/accounting/reports/cash-settlement-audit${toQuery(params)}`;
  const { data, error, isLoading, mutate } = useSWR(url, fetcher);
  return { data: data?.data || null, error, isLoading, mutate, url };
}

/* -------------------------------------------------------------------------- */
/* Audit                                                                        */
/* -------------------------------------------------------------------------- */

export function useAccountingAudit(params = {}) {
  const url = `/accounting/audit${toQuery(params)}`;
  const { data, error, isLoading, mutate } = useSWR(url, fetcher);
  return { data: data?.data || null, error, isLoading, mutate, url };
}

export function useAuditFindings(params = {}) {
  const url = `/accounting/audit/findings${toQuery(params)}`;
  const { data, error, isLoading, mutate } = useSWR(url, fetcher);
  return { data: data?.data || [], error, isLoading, mutate, url };
}

/* -------------------------------------------------------------------------- */
/* Payment entries                                                              */
/* -------------------------------------------------------------------------- */

export function usePaymentEntries(params = {}) {
  const url = `/accounting/payment-entries${toQuery(params)}`;
  const { data, error, isLoading, mutate } = useSWR(url, fetcher);
  return { data: data?.data || [], error, isLoading, mutate, url };
}

export function useUnallocatedPayments() {
  const url = "/accounting/payment-entries/unallocated";
  const { data, error, isLoading, mutate } = useSWR(url, fetcher);
  return { data: data?.data || [], error, isLoading, mutate, url };
}

export const createPaymentEntry = (payload) => ApiClient.post("/accounting/payment-entries", payload);
export const allocatePayment = (id, payload) => ApiClient.post(`/accounting/payment-entries/${id}/allocations`, payload);
export const removeAllocation = (id, allocationId) =>
  ApiClient.delete(`/accounting/payment-entries/${id}/allocations/${allocationId}`);

/* -------------------------------------------------------------------------- */
/* Bank                                                                         */
/* -------------------------------------------------------------------------- */

export function useBankAccounts() {
  const url = "/accounting/bank-accounts";
  const { data, error, isLoading, mutate } = useSWR(url, fetcher);
  return { data: data?.data || [], error, isLoading, mutate, url };
}

export function useBankTransactions(bankAccountId, params = {}) {
  const url = bankAccountId ? `/accounting/bank-accounts/${bankAccountId}/transactions${toQuery(params)}` : null;
  const { data, error, isLoading, mutate } = useSWR(url, fetcher);
  return { data: data?.data || [], error, isLoading, mutate, url };
}

export function useReconciliationSuggestions(bankAccountId) {
  const url = bankAccountId ? `/accounting/bank-accounts/${bankAccountId}/suggestions` : null;
  const { data, error, isLoading, mutate } = useSWR(url, fetcher);
  return { data: data?.data || [], error, isLoading, mutate, url };
}

export const createBankAccount = (payload) => ApiClient.post("/accounting/bank-accounts", payload);
export const importStatement = (bankAccountId, payload) =>
  ApiClient.post(`/accounting/bank-accounts/${bankAccountId}/import`, payload);
export const reconcileTransaction = (id, payload) =>
  ApiClient.post(`/accounting/bank-transactions/${id}/reconcile`, payload);
export const unreconcileTransaction = (id) => ApiClient.post(`/accounting/bank-transactions/${id}/unreconcile`);

/* -------------------------------------------------------------------------- */
/* Budgets                                                                      */
/* -------------------------------------------------------------------------- */

export function useBudgets(params = {}) {
  const url = `/accounting/budgets${toQuery(params)}`;
  const { data, error, isLoading, mutate } = useSWR(url, fetcher);
  return { data: data?.data || [], error, isLoading, mutate, url };
}

export const createBudget = (payload) => ApiClient.post("/accounting/budgets", payload);
export const deleteBudget = (id) => ApiClient.delete(`/accounting/budgets/${id}`);
export const checkBudget = (payload) => ApiClient.post("/accounting/budgets/check", payload);

/* -------------------------------------------------------------------------- */
/* Fiscal years and periods                                                     */
/* -------------------------------------------------------------------------- */

export function useFiscalYears() {
  const url = "/accounting/fiscal-years";
  const { data, error, isLoading, mutate } = useSWR(url, fetcher);
  return { data: data?.data || [], error, isLoading, mutate, url };
}

export function usePeriods(params = {}) {
  const url = `/accounting/periods${toQuery(params)}`;
  const { data, error, isLoading, mutate } = useSWR(url, fetcher);
  return { data: data?.data || [], error, isLoading, mutate, url };
}

export function useOpeningBalances(fiscalYearId) {
  const url = fiscalYearId ? `/accounting/opening-balances${toQuery({ fiscal_year_id: fiscalYearId })}` : null;
  const { data, error, isLoading, mutate } = useSWR(url, fetcher);
  return { data: data?.data || [], error, isLoading, mutate, url };
}

export const createFiscalYear = (payload) => ApiClient.post("/accounting/fiscal-years", payload);
export const closeFiscalYear = (id) => ApiClient.post(`/accounting/fiscal-years/${id}/close`);
export const createPeriod = (payload) => ApiClient.post("/accounting/periods", payload);
export const lockPeriod = (id) => ApiClient.post(`/accounting/periods/${id}/lock`);
export const unlockPeriod = (id) => ApiClient.post(`/accounting/periods/${id}/unlock`);
export const closePeriod = (id) => ApiClient.post(`/accounting/periods/${id}/close`);
export const submitPeriodClose = (id, payload) => ApiClient.post(`/accounting/periods/${id}/submit-close`, payload);
export const saveOpeningBalance = (payload) => ApiClient.post("/accounting/opening-balances", payload);

/* -------------------------------------------------------------------------- */
/* Recurring journals                                                           */
/* -------------------------------------------------------------------------- */

export function useRecurringTemplates(params = {}) {
  const url = `/accounting/recurring-templates${toQuery(params)}`;
  const { data, error, isLoading, mutate } = useSWR(url, fetcher);
  return { data: data?.data || [], error, isLoading, mutate, url };
}

export const createRecurringTemplate = (payload) => ApiClient.post("/accounting/recurring-templates", payload);
export const updateRecurringTemplate = (id, payload) =>
  ApiClient.patch(`/accounting/recurring-templates/${id}`, payload);
export const deleteRecurringTemplate = (id) => ApiClient.delete(`/accounting/recurring-templates/${id}`);
export const generateRecurringTemplates = (payload) =>
  ApiClient.post("/accounting/recurring-templates/generate", payload);

/* -------------------------------------------------------------------------- */
/* Posting engine                                                               */
/* -------------------------------------------------------------------------- */

export function usePostingRules(params = {}) {
  const url = `/accounting/posting-rules${toQuery(params)}`;
  const { data, error, isLoading, mutate } = useSWR(url, fetcher);
  return { data: data?.data || [], error, isLoading, mutate, url };
}

export function useAccountMapping() {
  const url = "/accounting/account-mapping";
  const { data, error, isLoading, mutate } = useSWR(url, fetcher);
  return { data: data?.data || [], error, isLoading, mutate, url };
}

export const savePostingRule = (payload) => ApiClient.post("/accounting/posting-rules", payload);
export const deletePostingRule = (id) => ApiClient.delete(`/accounting/posting-rules/${id}`);
export const saveAccountMapping = (payload) => ApiClient.post("/accounting/account-mapping", payload);
export const deleteAccountMapping = (id) => ApiClient.delete(`/accounting/account-mapping/${id}`);

/* -------------------------------------------------------------------------- */
/* Customer credit                                                               */
/* -------------------------------------------------------------------------- */

export function useCustomerCredit(phone) {
  const url = phone ? `/accounting/customer-credit/${encodeURIComponent(phone)}` : null;
  const { data, error, isLoading, mutate } = useSWR(url, fetcher);
  return { data: data?.data || null, error, isLoading, mutate, url };
}

export const createCreditTransaction = (payload) => ApiClient.post("/accounting/customer-credit", payload);
export const setCreditLimit = (phone, payload) =>
  ApiClient.post(`/accounting/customer-credit/${encodeURIComponent(phone)}/limit`, payload);

/* -------------------------------------------------------------------------- */
/* Snapshot                                                                     */
/* -------------------------------------------------------------------------- */

export function useAccountingSnapshot(params = {}) {
  const url = `/accounting/snapshot${toQuery(params)}`;
  const { data, error, isLoading, mutate } = useSWR(url, fetcher);
  return { data: data?.data || null, error, isLoading, mutate, url };
}

/* -------------------------------------------------------------------------- */
/* Expenses (the dedicated expense area)                                        */
/* -------------------------------------------------------------------------- */

export function useExpenses(params = {}) {
  const url = `/expenses${toQuery(params)}`;
  const { data, error, isLoading, mutate } = useSWR(url, fetcher);
  return { data: data?.data || [], error, isLoading, mutate, url };
}

export function useExpenseSummary(params = {}) {
  const url = `/expenses/summary/monthly${toQuery(params)}`;
  const { data, error, isLoading, mutate } = useSWR(url, fetcher);
  return { data: data?.data || null, error, isLoading, mutate, url };
}

export const createExpense = (payload) => ApiClient.post("/expenses", payload);
export const updateExpense = (id, payload) => ApiClient.patch(`/expenses/${id}`, payload);
export const deleteExpense = (id) => ApiClient.delete(`/expenses/${id}`);
