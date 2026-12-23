import {
  BarChart3, Briefcase, CircleUser, FileText, House, Inbox, KanbanSquare, Settings, Sparkles, Workflow,
} from 'lucide-react';

// Main pages.
export const PRIMARY_LINKS = [
  { to: '/', label: 'Home', icon: House, end: true },
  { to: '/jobs', label: 'Jobs', icon: Briefcase },
  { to: '/tracker', label: 'Tracker', icon: KanbanSquare },
  { to: '/analytics', label: 'Insights', icon: BarChart3 },
  { to: '/assistant', label: 'Assistant', icon: Sparkles },
];
// The other pages.
export const MORE_LINKS = [
  { to: '/applications', label: 'Applications', icon: Inbox, hint: 'Prepared and sent applications' },
  { to: '/resumes', label: 'Resumes', icon: FileText, hint: 'Upload and pick the active resume' },
  { to: '/settings', label: 'Settings', icon: Settings, hint: 'Search, scoring and sources' },
  { to: '/profile', label: 'Profile', icon: CircleUser, hint: 'Account and Telegram' },
  { to: '/workflow.html', label: 'Workflow map', icon: Workflow, hint: 'How the system works', external: true },
];

const [home, jobs, tracker, insights, assistant] = PRIMARY_LINKS;
const [applications, ...setup] = MORE_LINKS;
export const MAIN_LINKS = [home, jobs, tracker, applications, insights, assistant];   // the words in the top line
export const SETUP_LINKS = setup;                                                      // behind "Setup"
export const TAB_LINKS = [home, jobs, tracker, insights];                              // the phone tab bar
