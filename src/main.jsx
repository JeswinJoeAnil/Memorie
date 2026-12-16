import React from 'react';
import { createRoot } from 'react-dom/client';
import { MotionConfig } from 'framer-motion';
import App from './App.jsx';
import './styles.css';
import ErrorBoundary from './components/ErrorBoundary.jsx';

// Download typography in parallel without blocking first paint on a third party.
const fonts = document.getElementById('memorie-fonts');
if (fonts) fonts.media = 'all';

createRoot(document.getElementById('root')).render(
  <ErrorBoundary>
    <MotionConfig reducedMotion="user"><App /></MotionConfig>
  </ErrorBoundary>
);
