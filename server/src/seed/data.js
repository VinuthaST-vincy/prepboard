// Demo data for development. Every account here is fake and shares one well-known password, which is
// why the seed script refuses to run in production (see safety.js).
const YEAR = new Date().getFullYear();

export const SEED_PASSWORD = 'Passw0rd123';

const domain = 'rvce.edu.in';
export const seedEmail = (key) => `seed.${key}@${domain}`;

export const USERS = [
  { key: 'asha', name: 'Asha Rao', batch: 2026 },
  { key: 'ravi', name: 'Ravi Kumar', batch: 2026 },
  { key: 'neha', name: 'Neha Iyer', batch: 2027 },
  { key: 'karthik', name: 'Karthik S', batch: 2027 },
  { key: 'meera', name: 'Meera Nair', batch: 2027 },
  { key: 'mod', name: 'Demo Moderator', batch: 2026, role: 'moderator' },
];

export const POSTS = [
  {
    key: 'tcs-ninja', by: 'asha',
    input: {
      company: 'TCS', role: 'Ninja', ctcLpa: 3.36, drive: 'on_campus', outcome: 'selected', year: YEAR - 1, difficulty: 'easy',
      summary: 'Three stages: an aptitude and coding test, a technical interview and an HR round. Fundamentals matter more than tricks.',
      overallTips: 'Revise basic C and SQL, and be ready to explain your final-year project in plain words.',
      rounds: [
        { type: 'aptitude', durationMin: 60, description: 'Numerical, verbal and reasoning sections with strict sectional timing.', tips: 'Do not spend more than a minute on one question.' },
        { type: 'technical', title: 'Technical interview', difficulty: 'easy', durationMin: 30, questions: [
          { text: 'Explain the difference between a primary key and a unique key.', topics: ['dbms', 'sql'] },
          { text: 'What is the difference between an array and a linked list?', topics: ['dsa', 'linked list'] },
        ] },
        { type: 'hr', durationMin: 15, description: 'Why TCS, are you open to relocation, and where do you see yourself in five years.' },
      ],
    },
  },
  {
    key: 'infosys-sp', by: 'ravi',
    input: {
      company: 'Infosys', role: 'Specialist Programmer', ctcLpa: 9.5, drive: 'off_campus', outcome: 'rejected', year: YEAR - 1, difficulty: 'hard',
      summary: 'The coding round was tough: three problems in 90 minutes, and I solved two. The interview that followed never happened.',
      rounds: [
        { type: 'coding', title: 'Coding test', difficulty: 'hard', durationMin: 90, questions: [
          { text: 'Find the longest substring without repeating characters.', topics: ['dsa', 'strings'] },
          { text: 'Count the number of islands in a binary grid.', topics: ['dsa', 'graphs'] },
          { text: 'Design a data structure that supports insert, delete and get-random in O(1).', topics: ['dsa', 'hashing'] },
        ], tips: 'Practise sliding window and BFS/DFS until they are automatic.' },
      ],
    },
  },
  {
    key: 'wipro-turbo', by: 'neha', anonymous: true,
    input: {
      company: 'Wipro', role: 'Turbo', ctcLpa: 6.5, drive: 'pool_campus', outcome: 'selected', year: YEAR - 1, difficulty: 'medium', isAnonymous: true,
      summary: 'Online assessment, a technical interview focused on my projects, then a short HR conversation about location preferences.',
      rounds: [
        { type: 'online_assessment', durationMin: 120, description: 'Aptitude, a written communication task and two coding questions.' },
        { type: 'technical', durationMin: 40, questions: [
          { text: 'Walk me through the architecture of your project.', topics: ['projects'] },
          { text: 'What happens when you type a URL into the browser?', topics: ['networks', 'web'] },
        ] },
        { type: 'hr', description: 'Asked about notice period, location flexibility and strengths and weaknesses.' },
      ],
    },
  },
  {
    key: 'accenture-asde', by: 'karthik',
    input: {
      company: 'Accenture', role: 'Associate Software Engineer', ctcLpa: 4.5, drive: 'on_campus', outcome: 'selected', year: YEAR, difficulty: 'medium',
      summary: 'Cognitive and technical assessment, a communication assessment and then a single combined interview.',
      rounds: [
        { type: 'online_assessment', title: 'Cognitive and technical assessment', durationMin: 90, description: 'Abstract reasoning, pseudocode and basic networking questions.' },
        { type: 'technical', durationMin: 25, questions: [
          { text: 'What are the four pillars of object-oriented programming? Give a real example of each.', topics: ['oop'] },
          { text: 'What is normalisation and when would you denormalise?', topics: ['dbms'] },
        ] },
      ],
    },
  },
  {
    key: 'cognizant-genc', by: 'meera',
    input: {
      company: 'Cognizant', role: 'GenC Next', ctcLpa: 4, drive: 'on_campus', outcome: 'waitlisted', year: YEAR, difficulty: 'medium',
      summary: 'Strong performance in the written test but the interview was brief, and I am still on the waitlist.',
      rounds: [
        { type: 'aptitude', durationMin: 45, description: 'Quantitative and logical reasoning, plus a short English section.' },
        { type: 'technical', durationMin: 20, questions: [{ text: 'Write a query to find the second highest salary from an Employee table.', topics: ['sql'] }] },
      ],
    },
  },
  {
    key: 'tcs-digital', by: 'ravi',
    input: {
      company: 'TCS Digital', role: 'Digital', ctcLpa: 7, drive: 'on_campus', outcome: 'not_disclosed', year: YEAR, difficulty: 'hard',
      summary: 'A harder advanced coding section on top of the usual TCS pattern, with a deep technical interview afterwards.',
      rounds: [
        { type: 'coding', title: 'Advanced coding', difficulty: 'hard', durationMin: 90, questions: [{ text: 'Given a stream of numbers, maintain the running median.', topics: ['dsa', 'heap'] }] },
        { type: 'technical', durationMin: 45, questions: [{ text: 'Explain deadlock and the conditions required for it to occur.', topics: ['os'] }] },
      ],
    },
  },
];

// `round` is the index of the round the question is about; replies come from `replies`.
export const COMMENTS = [
  { post: 'tcs-ninja', by: 'ravi', round: 1, body: 'Did they ask you to write code on paper or only theory in the interview?', replies: [
    { by: 'asha', body: 'Only theory for me, but the interviewer did ask me to trace a small C snippet by hand.' },
    { by: 'neha', body: 'Same here: no live coding, just output-prediction questions.' },
  ] },
  { post: 'tcs-ninja', by: 'karthik', round: 0, body: 'Is there negative marking in the aptitude section?', replies: [
    { by: 'asha', body: 'No negative marking in my drive, but the sectional cut-offs are strict.' },
  ] },
  { post: 'infosys-sp', by: 'meera', round: 0, body: 'Which language did you use for the coding test?', replies: [{ by: 'ravi', body: 'C++. Java and Python were allowed as well.' }] },
  { post: 'wipro-turbo', by: 'karthik', round: 1, body: 'How deep did they go into your project?', replies: [] },
  { post: 'accenture-asde', by: 'neha', body: 'Were pseudocode questions weighted more than networking in the assessment?', replies: [] },
];

// Who found which post helpful.
export const HELPFUL = [
  ['ravi', 'tcs-ninja'], ['neha', 'tcs-ninja'], ['karthik', 'tcs-ninja'], ['meera', 'tcs-ninja'],
  ['asha', 'infosys-sp'], ['karthik', 'infosys-sp'], ['asha', 'wipro-turbo'], ['meera', 'accenture-asde'],
];
