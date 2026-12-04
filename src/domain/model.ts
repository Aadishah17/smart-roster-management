export interface Named { id: string; name: string }
export interface Pod extends Named { leadId: string }
export interface Employee extends Named {
  podId: string;
  role: string;
  capacity: number;
  hardOff: number[];
  preferredOff: number[];
  worksHolidays: boolean;
  maxWeekDays: number;
}

export const calendarLabels = {
  daily: 'Every day',
  'except-holidays': 'Off on public holidays',
  'except-sundays-holidays': 'Off on Sundays and public holidays',
} as const;

export const weekdayLabels = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;

export interface CoverageRule {
  id: string;
  brandId: string;
  processId: string;
  calendar: keyof typeof calendarLabels;
  minimum: number;
  weekdayMinimum: Partial<Record<number, number>>;
  dateMinimum: Record<string, number>;
  cost: number;
  exclusive: boolean;
}

export interface Allocation { id: string; employeeId: string; ruleId: string; kind: 'primary' | 'backup' }
export interface EmployeeEvent {
  id: string;
  employeeId: string;
  date: string;
  kind: 'leave' | 'comp-off' | 'unavailable';
  note: string;
}
export interface Holiday extends Named { date: string }

export interface Model {
  employees: Employee[];
  pods: Pod[];
  brands: Named[];
  processes: Named[];
  rules: CoverageRule[];
  allocations: Allocation[];
  events: EmployeeEvent[];
  holidays: Holiday[];
}

export interface Assignment { date: string; ruleId: string; employeeId: string; manual?: boolean }
export interface Roster {
  month: string;
  status: 'draft' | 'published';
  assignments: Assignment[];
  manualEdits?: { date: string; ruleId: string }[];
}

export function isMonth(month: string) {
  return /^\d{4}-(0[1-9]|1[0-2])$/.test(month) && month >= '1900-01' && month <= '2199-12';
}

export function weekday(date: string) {
  return new Date(`${date}T00:00:00Z`).getUTCDay();
}

export function monthDates(month: string) {
  if (!isMonth(month)) return [];
  const [year, monthNumber] = month.split('-').map(Number);
  const count = new Date(Date.UTC(year, monthNumber, 0)).getUTCDate();
  return Array.from({ length: count }, (_, index) => `${month}-${String(index + 1).padStart(2, '0')}`);
}

export function monthLabel(month: string) {
  return new Intl.DateTimeFormat('en-IN', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${month}-01T00:00Z`));
}
