import React from 'react';
import { Link } from 'react-router-dom';
import { Check, CircleCheck, CircleX, Mic, Pencil, ShieldCheck, TriangleAlert, X } from 'lucide-react';
import { useAssistant } from '../../context/contexts';
import AssistantMark from './AssistantMark';
import { ScoreBadge } from '../Badges';
import { ErrorState, Spinner } from '../Feedback';
import RichText from './RichText';

// What the assistant is doing, in plain words, for each tool it calls.
const TOOL_LABELS = {
  search_jobs: 'Searching your jobs',
  get_job_details: 'Reading the job details',
  explain_score: 'Checking the score breakdown',
  get_pipeline_stats: 'Looking at your job search stats',
  list_applications: 'Checking your applications',
  tailor_resume: 'Tailoring your resume',
  approve_job: 'Approving the job',
  skip_job: 'Skipping the job',
  find_new_jobs: 'Starting a new job search',
};

const stepDetail = (args = {}) => {
  if (args.job_id) return `job #${args.job_id}`;
  const bits = [args.query, args.location, args.min_score != null ? `score ≥ ${args.min_score}` : null].filter(Boolean);
  return bits.join(', ');
};

const STEP_ICON = {
  running: <Spinner size={13} label="Working" />,
  done: <CircleCheck size={15} className="text-success" aria-hidden="true" />,
  failed: <TriangleAlert size={15} className="text-warning" aria-hidden="true" />,
  declined: <CircleX size={15} className="muted" aria-hidden="true" />,
};

const ToolStep = ({ step }) => {
  const detail = stepDetail(step.args);
  return (
    <div className={`tool-step tool-step-${step.status}`} title={step.error || JSON.stringify(step.args || {})}>
      {STEP_ICON[step.status] || STEP_ICON.running}
      <span>{TOOL_LABELS[step.name] || step.name}{detail ? ` (${detail})` : ''}{step.status === 'declined' ? ' - cancelled' : ''}</span>
    </div>
  );
};

// Jobs returned by a search, shown as small links under the answer.
const JobResults = ({ jobs }) => (
  <ul className="chat-jobs">
    {jobs.slice(0, 5).map((job) => (
      <li key={job.id}>
        <ScoreBadge score={job.score} size="sm" />
        <div className="min0">
          <Link to={`/jobs/${job.id}`} className="chat-job-title">#{job.id} {job.title}</Link>
          <div className="small muted chat-job-meta">{[job.company, job.location].filter(Boolean).join(', ')}</div>
        </div>
      </li>
    ))}
  </ul>
);

const ANSWER_LABEL = {
  approved: { text: 'Approved', className: 'badge-success' },
  cancelled: { text: 'Cancelled', className: 'badge-neutral' },
  superseded: { text: 'Cancelled (you sent a new message)', className: 'badge-neutral' },
};

// Nothing that changes your data happens until you press Approve here.
const ApprovalCard = ({ approval, onAnswer, busy }) => (
  <div className="approval-card" role="group" aria-label="Action waiting for your approval">
    <div className="approval-head"><ShieldCheck size={16} aria-hidden="true" /> Needs your approval</div>
    {approval.actions.map((action) => (
      <div key={action.id} className="approval-action">
        <div><strong>{action.title}</strong>{action.summary && <span className="muted"> - {action.summary}</span>}</div>
        {action.steps?.length > 0 && <ul>{action.steps.map((s, i) => <li key={i}>{s}</li>)}</ul>}
      </div>
    ))}
    {approval.answer ? (
      <span className={`badge ${ANSWER_LABEL[approval.answer]?.className || 'badge-neutral'}`}>
        {ANSWER_LABEL[approval.answer]?.text || approval.answer}
      </span>
    ) : (
      <div className="btn-group">
        <button type="button" className="btn btn-primary btn-sm" onClick={() => onAnswer(true)} disabled={busy}>
          <Check size={14} /> Approve
        </button>
        <button type="button" className="btn btn-outline btn-sm" onClick={() => onAnswer(false)} disabled={busy}>
          <X size={14} /> Cancel
        </button>
      </div>
    )}
  </div>
);

const TypingDots = () => (
  <span className="typing-dots" role="status" aria-label="The assistant is thinking"><i /><i /><i /></span>
);

const ChatMessage = ({ message, onAnswer, busy }) => {
  const { editMessage } = useAssistant();
  if (message.role === 'user') {
    return (
      <div className="msg msg-user">
        <div className="bubble">
          {message.voice && <Mic size={13} className="bubble-voice" aria-label="Spoken" />}{message.text}
        </div>
        {message.voice && (
          <button type="button" className="icon-btn fix-words" onClick={() => editMessage(message.text)} disabled={busy} aria-label="Correct what I said" title="Heard it wrong? Correct it"><Pencil size={15} /></button>
        )}
      </div>
    );
  }
  const { text, steps = [], jobs, approval, streaming, error } = message;
  const waiting = streaming && !text && !approval;
  return (
    <div className="msg msg-assistant">
      <div className="msg-avatar" aria-hidden="true"><AssistantMark size={28} /></div>
      <div className="msg-body">
        {steps.length > 0 && <div className="tool-steps">{steps.map((s) => <ToolStep key={s.id} step={s} />)}</div>}
        {(text || waiting) && <div className="bubble">{text ? <RichText text={text} /> : <TypingDots />}</div>}
        {jobs?.length > 0 && !streaming && <JobResults jobs={jobs} />}
        {approval && <ApprovalCard approval={approval} onAnswer={onAnswer} busy={busy} />}
        {error && <ErrorState compact title="The assistant could not answer" message={error} />}
      </div>
    </div>
  );
};

export default ChatMessage;
