import { useState } from 'react';
import { explainConflict } from './domain/conflictAssistant';
import type { Named } from './domain/model';
import type { RosterConflict } from './domain/scheduler';
import './conflictAssistant.css';

function ConflictQuestions({ issue, employees }: { issue: RosterConflict; employees: readonly Named[] }) {
  const [input, setInput] = useState('');
  const [question, setQuestion] = useState<string>();
  const answer = explainConflict(issue, employees, question);
  return <div className="conflict-questions">
    <form onSubmit={event => { event.preventDefault(); setQuestion(input.trim() || undefined); }}>
      <label className="roster-form-field">Ask about this conflict
        <input type="text" value={input} maxLength={200} placeholder="Which backups are available?"
          onChange={event => setInput(event.target.value)} />
      </label>
      <button type="submit" className="roster-action">Ask</button>
    </form>
    <div aria-live="polite" aria-atomic="true">
      <p>{answer.summary}</p>
      {answer.evidence.length > 0 && <ul>{answer.evidence.map((fact, index) => <li key={index}>{fact}</li>)}</ul>}
    </div>
    <small>A local language classifier matches your question to evidence from the roster validator.</small>
  </div>;
}

export function ConflictAssistant(props: { issue: RosterConflict; employees: readonly Named[] }) {
  const [open, setOpen] = useState(false);
  return <details onToggle={event => setOpen(event.currentTarget.open)}>
    <summary>Ask the conflict assistant</summary>
    {open && <ConflictQuestions {...props} />}
  </details>;
}
