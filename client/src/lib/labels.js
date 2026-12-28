// Display names for the server's fixed lists. The server stays the authority on what is valid;
// these only turn its codes into words people read.
export const OUTCOMES = [
  ['selected', 'Selected'],
  ['rejected', 'Not selected'],
  ['waitlisted', 'Waitlisted'],
  ['not_disclosed', 'Prefer not to say'],
];
export const DIFFICULTIES = [['easy', 'Easy'], ['medium', 'Medium'], ['hard', 'Hard']];
export const DRIVES = [['on_campus', 'On campus'], ['off_campus', 'Off campus'], ['pool_campus', 'Pool campus']];
export const ROUND_TYPES = [
  ['online_assessment', 'Online assessment'],
  ['aptitude', 'Aptitude'],
  ['coding', 'Coding'],
  ['technical', 'Technical interview'],
  ['managerial', 'Managerial'],
  ['hr', 'HR'],
  ['group_discussion', 'Group discussion'],
  ['case_study', 'Case study'],
  ['other', 'Other'],
];
export const SORTS = [
  ['', 'Default'],
  ['latest', 'Newest first'],
  ['oldest', 'Oldest first'],
  ['helpful', 'Most helpful'],
  ['relevance', 'Best match (with search)'],
];

const lookup = (list) => Object.fromEntries(list);
const OUTCOME_BY = lookup(OUTCOMES);
const DIFFICULTY_BY = lookup(DIFFICULTIES);
const DRIVE_BY = lookup(DRIVES);
const ROUND_BY = lookup(ROUND_TYPES);

// An unknown code (a newer server) is shown as it is rather than hiding the post.
export const outcomeLabel = (v) => OUTCOME_BY[v] ?? v;
export const difficultyLabel = (v) => DIFFICULTY_BY[v] ?? v;
export const driveLabel = (v) => DRIVE_BY[v] ?? v;
export const roundTypeLabel = (v) => ROUND_BY[v] ?? v;

export const formatDate = (iso) => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
};
