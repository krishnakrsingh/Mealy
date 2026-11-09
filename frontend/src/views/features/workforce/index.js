/**
 * Workforce screens.
 *
 * The screens are exported from here so the router (App.jsx) can mount them
 * with a single import. Every screen follows the same contract: a loading
 * state, an empty state, an error state and a success feedback.
 */

export { default as EmployeesPage } from "./EmployeesPage";
export { default as EmployeeDetailPage } from "./EmployeeDetailPage";
export { default as DepartmentsPage } from "./DepartmentsPage";
export { default as AttendancePage } from "./AttendancePage";
export { default as RosterPage } from "./RosterPage";
export { default as HolidaysPage } from "./HolidaysPage";
export { default as LeavePage } from "./LeavePage";
export { default as LeaveTypesPage } from "./LeaveTypesPage";
export { default as PayProfilesPage } from "./PayProfilesPage";
export { default as PayrollRunsPage } from "./PayrollRunsPage";
export { default as PayrollRunDetailPage } from "./PayrollRunDetailPage";
export { default as LabourCostPage } from "./LabourCostPage";
export { default as TipDistributionPage } from "./TipDistributionPage";
export { default as CommissionsPage } from "./CommissionsPage";
export { default as ContractsPage } from "./ContractsPage";
export { default as ContractTemplatesPage } from "./ContractTemplatesPage";

export { default as api } from "./api";
export * from "./api";
