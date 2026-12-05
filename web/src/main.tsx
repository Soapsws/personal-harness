import React from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './terminal.tsx';
import 'dockview-react/dist/styles/dockview.css';
import '@xyflow/react/dist/style.css';
import 'uplot/dist/uPlot.min.css';
import './style.css';
import './terminal-theme.css';

createRoot(document.getElementById('root')!).render(<React.StrictMode><App/></React.StrictMode>);
