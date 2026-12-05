import type { Named } from './model';
import type { RosterConflict } from './scheduler';

type Intent = 'cause' | 'people' | 'repair' | 'coverage';

// Labeled examples for a small, local nearest-neighbor intent classifier.
// The model selects evidence; it never predicts whether an assignment is valid.
const examples: Record<Intent, string[]> = {
  cause: [
    'why is this shift uncovered', 'why does the gap remain', 'explain the conflict',
    'what caused this issue', 'why is nobody eligible', 'what is blocking coverage',
    'which constraints failed', 'why is this impossible', 'what prevents full staffing',
    'what are the reasons for the shortage', 'explain the root cause',
  ],
  people: [
    'who could cover the shift', 'which backups are available', 'show backup candidates',
    'who can substitute', 'which employees are eligible to help', 'list replacement staff',
    'who else can step in', 'can another person fill in', 'is a reserve available',
    'why is the backup unavailable', 'who is on leave',
  ],
  repair: [
    'how can I fix this', 'what should I do next', 'what adjustment would help',
    'how do I resolve this issue', 'can I repair the roster', 'suggest a solution',
    'how can we address the conflict', 'what action should a manager take',
    'how do we unblock publication', 'how do I correct this assignment',
  ],
  coverage: [
    'how many positions are missing', 'how many employees are needed',
    'what is the headcount', 'show staffing numbers', 'how short are we',
    'what is the required minimum', 'how many people are actually assigned',
    'what is the coverage target', 'how many seats remain open',
  ],
};

const stopwords = new Set('a an the for this that is are do does did to and can i we it on in of would be me our us'.split(' '));
function terms(text: string) {
  return [...new Set((text.toLowerCase().match(/[a-z]+/g) ?? [])
    .filter(word => !stopwords.has(word))
    .map(word => word.length > 4 ? word.replace(/s$/, '') : word))];
}

const documents = (Object.keys(examples) as Intent[]).flatMap(intent =>
  examples[intent].map(sentence => ({ intent, words: terms(sentence) })));
const frequencies = new Map<string, number>();
for (const { words } of documents) {
  for (const word of words) frequencies.set(word, (frequencies.get(word) ?? 0) + 1);
}
function weightSquared(word: string) {
  const idf = 1 + Math.log((documents.length + 1) / ((frequencies.get(word) ?? 0) + 1));
  return idf * idf;
}
const prototypes = documents.map(document => ({
  ...document, norm: Math.sqrt(document.words.reduce((sum, word) => sum + weightSquared(word), 0)),
}));

export function questionIntent(question: string): Intent | undefined {
  const words = terms(question);
  const queryNorm = Math.sqrt(words.reduce((sum, word) => sum + weightSquared(word), 0));
  if (!queryNorm) return undefined;
  const scores = prototypes.map(example => {
    const common = example.words.filter(word => words.includes(word));
    const similarity = common.reduce((sum, word) => sum + weightSquared(word), 0) / (queryNorm * example.norm);
    return { intent: example.intent, similarity };
  }).sort((left, right) => right.similarity - left.similarity);
  const nearest = scores[0];
  return nearest.similarity >= 0.34 ? nearest.intent : undefined;
}

export interface Answer { summary: string; evidence: string[] }

export function explainConflict(issue: RosterConflict, employees: readonly Named[], question?: string): Answer {
  const names = new Map(employees.map(person => [person.id, person.name]));
  const gap = Math.max(0, issue.required - issue.actual);
  const candidates = issue.options.filter(person => person.available);
  const evidence = issue.options.map(option =>
    `${names.get(option.employeeId) ?? option.employeeId} (${option.kind}): ${option.reason}`);
  const intent = question === undefined ? 'cause' : questionIntent(question);

  if (intent === 'coverage') return {
    summary: `On ${issue.date}, ${issue.actual} of ${issue.required} required positions have a valid assignment.`,
    evidence: [gap === 1 ? 'One position remains open.' : `${gap} positions remain open.`],
  };
  if (intent === 'repair') return { summary: issue.action, evidence: [issue.message] };
  if (intent === 'people') {
    if (issue.kind !== 'shortage') return {
      summary: issue.message,
      evidence: issue.employeeIds.map(id => `Affected employee: ${names.get(id) ?? id}.`),
    };
    const availableByKind = (['backup', 'primary'] as const).map(kind => {
      const people = candidates.filter(person => person.kind === kind).map(person => names.get(person.employeeId) ?? person.employeeId);
      return `Available ${kind} staff: ${people.join(', ') || 'none'}.`;
    });
    return {
      summary: candidates.length ? availableByKind.join(' ')
        : 'The validator found no eligible person who can take an additional position under the current assignments.',
      evidence,
    };
  }
  if (intent === 'cause') {
    if (issue.kind !== 'shortage') return { summary: issue.message, evidence: [issue.action] };
    return {
      summary: issue.message,
      evidence: [
        issue.level === 'proven'
          ? 'Even freeing other assignments would leave too few eligible people who can work this process on this date.'
          : 'The current plan leaves a gap. The availability check has not established that every possible plan would leave it open.',
        ...evidence,
      ],
    };
  }
  return { summary: 'Try asking about the cause, staffing numbers, available backups, or how to repair this conflict.', evidence: [] };
}
