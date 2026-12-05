import { Download } from 'lucide-react';
import type { Model, Roster } from './domain/model';
import { rosterCsv } from './domain/rosterCsv';
import type { ValidationResult } from './domain/scheduler';

interface ExportProps {
  model: Model;
  roster: Roster;
  validation: ValidationResult;
}

export function RosterExport({ model, roster, validation }: ExportProps) {
  function download() {
    const file = new Blob([rosterCsv(model, roster, validation)], { type: 'text/csv;charset=utf-8' });
    const link = document.createElement('a');
    const url = URL.createObjectURL(file);
    link.href = url;
    link.download = `shiftline-${roster.month}-${roster.status}.csv`;
    document.body.append(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  return <button type="button" className="button button-subtle" onClick={download}>
    <Download size={16} aria-hidden="true" /> Export CSV
  </button>;
}
