import React from 'react';
import './index.css';   // first, so a page's own styles can build on it
import { BrowserRouter as Router, Routes, Route, Link, Navigate } from 'react-router-dom';
import SiteNav from './components/SiteNav';
import AssistantDock from './components/assistant/AssistantDock';
import BackendBanner from './components/BackendBanner';
import ToastProvider from './context/ToastProvider';
import AuthProvider from './context/AuthProvider';
import PipelineProvider from './context/PipelineProvider';
import AssistantProvider from './context/AssistantProvider';
import Dashboard from './pages/Dashboard';
import JobListings from './pages/JobListings';
import JobDetails from './pages/JobDetails';
import Tracker from './pages/Tracker';
import Analytics from './pages/Analytics';
import Settings from './pages/Settings';
import ResumeManager from './pages/ResumeManager';
import Applications from './pages/Applications';
import Profile from './pages/Profile';
import Assistant from './pages/Assistant';

const NotFound = () => (
  <div className="card empty-state">
    <p><strong>Page not found.</strong></p>
    <p><Link to="/">Back to the dashboard</Link></p>
  </div>
);

function App() {
  return (
    <Router>
      <ToastProvider>
        <AuthProvider>
        <PipelineProvider>
        <AssistantProvider>
          <div className="app-shell">
            <SiteNav />
            <main className="main-content" id="main">
              <BackendBanner />
              <Routes>
                <Route path="/" element={<Dashboard />} />
                <Route path="/assistant" element={<Assistant />} />
                <Route path="/jobs" element={<JobListings />} />
                <Route path="/jobs/:id" element={<JobDetails />} />
                <Route path="/tracker" element={<Tracker />} />
                <Route path="/applications" element={<Applications />} />
                <Route path="/analytics" element={<Analytics />} />
                <Route path="/resumes" element={<ResumeManager />} />
                <Route path="/settings" element={<Settings />} />
                <Route path="/profile" element={<Profile />} />
                <Route path="/signin" element={<Navigate to="/" replace />} />
                <Route path="/register" element={<Navigate to="/" replace />} />
                <Route path="*" element={<NotFound />} />
              </Routes>
            </main>
            <AssistantDock />
          </div>
        </AssistantProvider>
        </PipelineProvider>
        </AuthProvider>
      </ToastProvider>
    </Router>
  );
}

export default App;
