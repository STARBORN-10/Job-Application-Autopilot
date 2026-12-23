import { createContext, useContext, useEffect } from 'react';

export const ToastContext = createContext({ notify: () => {} });
export const PipelineContext = createContext(null);
export const AuthContext = createContext(null);
export const AssistantContext = createContext(null);
export const AssistantScreenContext = createContext({ setScreenJob: () => {} });

// notify({ type: 'success' | 'error' | 'info', title, message, timeout })
export const useToast = () => useContext(ToastContext);

// Live state of the job search run, shared by every page (see PipelineProvider).
export const usePipeline = () => useContext(PipelineContext);

// The signed-in account and sign-in functions (see AuthProvider). `user` is null when accounts are off on the server.
export const useAuth = () => useContext(AuthContext);

// The assistant's conversation, voice and panel state (see AssistantProvider).
export const useAssistant = () => useContext(AssistantContext);

// Tells the assistant which job is on screen, so "skip this job" knows which one you mean.
export const useScreenJob = (job) => {
  const { setScreenJob } = useContext(AssistantScreenContext);
  const { id, title, company } = job || {};
  useEffect(() => {
    if (!id) return undefined;
    setScreenJob({ id, title, company });
    return () => setScreenJob(null);
  }, [id, title, company, setScreenJob]);
};
